package main

import (
	"context"
	"errors"
	"os"
	"sort"
	"sync"
	"time"

	sdk "github.com/tea4go/claude-agent-sdk-go"
	projectclaude "github.com/tea4go/claude-mobile-remote/internal/claude"
	"github.com/tea4go/claude-mobile-remote/internal/session"
	"github.com/tea4go/claude-mobile-remote/pcremote"
	"github.com/tea4go/claude-mobile-remote/protocol"
	"github.com/tea4go/claude-mobile-remote/push"
)

type pcActiveSession struct {
	SessionID string `json:"sessionId"`
	Directory string `json:"directory"`
	Status    string `json:"status"`
}

type pcSessions struct {
	notice         func(string)
	ctx            context.Context
	build          func(cliConfig) (session.Host, string, error)
	permissionMode string
	model          string
	maxTurns       int

	findTranscript func(dir, id string) (string, error)
	renameSession  func(dir, id, title string) error

	changes pcremote.CatalogChanges

	mu          sync.Mutex
	closed      bool
	starting    sync.WaitGroup
	active      map[string]*session.Controller
	directories map[string]string
	statuses    map[string]string
	resuming    map[string]chan struct{}
}

func (*pcSessions) AllowDirectoryBrowsing() bool { return true }

func (s *pcSessions) CatalogChanges() *pcremote.CatalogChanges {
	return &s.changes
}

func (s *pcSessions) OwnsLiveSession(dir, id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return !s.closed && s.active[id] != nil && s.directories[id] == dir
}

func (s *pcSessions) CatalogLiveStatuses() map[string]map[string]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || len(s.statuses) == 0 {
		return nil
	}
	result := make(map[string]map[string]string)
	for id, status := range s.statuses {
		if status != "processing" && status != "needCheck" {
			continue
		}
		dir := s.directories[id]
		if dir == "" {
			continue
		}
		if result[dir] == nil {
			result[dir] = make(map[string]string)
		}
		result[dir][id] = status
	}
	return result
}

func (s *pcSessions) ActiveSessions() []pcActiveSession {
	s.mu.Lock()
	defer s.mu.Unlock()
	items := make([]pcActiveSession, 0, len(s.active))
	for id := range s.active {
		status := s.statuses[id]
		if status == "" {
			status = "idle"
		}
		items = append(items, pcActiveSession{
			SessionID: id,
			Directory: s.directories[id],
			Status:    status,
		})
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].Directory != items[j].Directory {
			return items[i].Directory < items[j].Directory
		}
		return items[i].SessionID < items[j].SessionID
	})
	return items
}

func (s *pcSessions) lookupTranscript(dir, id string) (string, error) {
	if s.findTranscript != nil {
		return s.findTranscript(dir, id)
	}
	return sdk.FindSessionTranscript(id, sdk.WithSessionDirectory(dir), sdk.WithIncludeWorktrees(false))
}

func (s *pcSessions) renameTranscript(dir, id, title string) error {
	if s.renameSession != nil {
		return s.renameSession(dir, id, title)
	}
	return sdk.RenameSession(id, title, sdk.WithSessionDirectory(dir), sdk.WithIncludeWorktrees(false))
}

func (s *pcSessions) hostConfig(dir, resumeID string) cliConfig {
	return cliConfig{
		cwd:             dir,
		resumeSessionID: resumeID,
		permissionMode:  s.permissionMode,
		model:           s.model,
		maxTurns:        s.maxTurns,
	}
}

func (s *pcSessions) CreateSession(_ context.Context, dir string) (string, error) {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return "", errors.New("session manager closed")
	}
	s.starting.Add(1)
	s.mu.Unlock()
	defer s.starting.Done()

	host, id, err := s.build(s.hostConfig(dir, ""))
	if err != nil {
		return "", err
	}
	controller := session.NewController(&lazyHost{inner: host}, session.WithReservedSessionID(id), session.WithDisplayMetadata(dir, time.Now()))
	s.mu.Lock()
	if s.active == nil {
		s.active = make(map[string]*session.Controller)
	}
	if s.directories == nil {
		s.directories = make(map[string]string)
	}
	if s.closed || s.active[id] != nil {
		s.mu.Unlock()
		_ = host.Close()
		return "", errors.New("session unavailable")
	}
	s.active[id] = controller
	s.directories[id] = dir
	s.mu.Unlock()

	if err := controller.Start(s.ctx); err != nil {
		stopPCController(controller)
		s.mu.Lock()
		if s.active[id] == controller {
			delete(s.active, id)
			delete(s.directories, id)
		}
		s.mu.Unlock()
		return "", err
	}
	s.watchController(id, controller)
	s.changes.Notify()
	return id, nil
}

func (s *pcSessions) watchController(id string, controller *session.Controller) {
	snapshot, events, err := controller.Subscribe(s.ctx, 256)
	if err != nil {
		return
	}
	s.setLiveStatus(id, controller, snapshotLiveStatus(snapshot))
	go func() {
		for event := range events {
			if event.SessionID != id {
				continue
			}
			if s.notice != nil {
				if kind := push.Kind(event); kind != "" {
					s.notice(kind)
				}
			}
			switch event.Kind {
			case protocol.EventTurnStarted:
				s.setLiveStatus(id, controller, "processing")
			case protocol.EventActionRequired:
				s.setLiveStatus(id, controller, "needCheck")
			case protocol.EventActionResolved:
				s.setLiveStatus(id, controller, "processing")
			case protocol.EventTurnCompleted, protocol.EventTurnFailed:
				s.setLiveStatus(id, controller, "")
			case protocol.EventSessionStopped, protocol.EventSessionFailed:
				s.detachController(id, controller)
				return
			}
		}
	}()
}

func snapshotLiveStatus(snapshot protocol.Snapshot) string {
	if snapshot.Turn.PendingAction != nil {
		return "needCheck"
	}
	if snapshot.Turn.Status == protocol.TurnRunning {
		return "processing"
	}
	return ""
}

func (s *pcSessions) setLiveStatus(id string, controller *session.Controller, status string) {
	s.mu.Lock()
	if s.closed || s.active[id] != controller {
		s.mu.Unlock()
		return
	}
	if s.statuses == nil {
		s.statuses = make(map[string]string)
	}
	prev := s.statuses[id]
	if status == "" {
		delete(s.statuses, id)
	} else {
		s.statuses[id] = status
	}
	changed := prev != status
	s.mu.Unlock()
	if changed {
		s.changes.Notify()
	}
}

func (s *pcSessions) detachController(id string, controller *session.Controller) {
	s.mu.Lock()
	removed := false
	if s.active[id] == controller {
		delete(s.active, id)
		delete(s.directories, id)
		delete(s.statuses, id)
		removed = true
	}
	s.mu.Unlock()
	if removed {
		s.changes.Notify()
	}
}

func stopPCController(controller *session.Controller) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = controller.Stop(ctx)
}

func (s *pcSessions) Close() {
	s.mu.Lock()
	s.closed = true
	s.mu.Unlock()
	s.starting.Wait()
	s.mu.Lock()
	controllers := make([]*session.Controller, 0, len(s.active))
	for id, controller := range s.active {
		controllers = append(controllers, controller)
		delete(s.active, id)
		delete(s.directories, id)
		delete(s.statuses, id)
	}
	s.mu.Unlock()
	for _, controller := range controllers {
		stopPCController(controller)
	}
}

// ensureController returns the existing live controller for (dir, id), or
// resumes an existing historical session from disk via the SDK if present.
// Per-session single-flight guarantees at most one Host / SDK Client per session.
func (s *pcSessions) ensureController(ctx context.Context, dir, id string) (*session.Controller, error) {
	if dir == "" || id == "" {
		return nil, session.ErrSessionUnavailable
	}
	for {
		s.mu.Lock()
		if s.closed {
			s.mu.Unlock()
			return nil, session.ErrSessionUnavailable
		}
		if controller := s.active[id]; controller != nil {
			matched := s.directories[id] == dir
			s.mu.Unlock()
			if !matched {
				return nil, session.ErrSessionUnavailable
			}
			return controller, nil
		}
		if wait := s.resuming[id]; wait != nil {
			s.mu.Unlock()
			select {
			case <-wait:
				continue
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-s.ctx.Done():
				return nil, session.ErrSessionUnavailable
			}
		}
		if s.resuming == nil {
			s.resuming = make(map[string]chan struct{})
		}
		wait := make(chan struct{})
		s.resuming[id] = wait
		s.starting.Add(1)
		s.mu.Unlock()

		controller, err := s.resumeSession(dir, id)

		s.mu.Lock()
		delete(s.resuming, id)
		close(wait)
		s.mu.Unlock()
		s.starting.Done()
		return controller, err
	}
}

func (s *pcSessions) resumeSession(dir, id string) (*session.Controller, error) {
	transcript, err := s.lookupTranscript(dir, id)
	if err != nil || transcript == "" {
		return nil, session.ErrSessionUnavailable
	}
	host, resolvedID, err := s.build(s.hostConfig(dir, id))
	if err != nil {
		return nil, err
	}
	if resolvedID == "" {
		resolvedID = id
	}
	if resolvedID != id {
		_ = host.Close()
		return nil, session.ErrSessionUnavailable
	}
	controller := session.NewController(&lazyHost{inner: host}, session.WithReservedSessionID(id), session.WithDisplayMetadata(dir, time.Now()))
	s.mu.Lock()
	if s.active == nil {
		s.active = make(map[string]*session.Controller)
	}
	if s.directories == nil {
		s.directories = make(map[string]string)
	}
	if s.closed || s.active[id] != nil {
		s.mu.Unlock()
		_ = host.Close()
		return nil, session.ErrSessionUnavailable
	}
	s.active[id] = controller
	s.directories[id] = dir
	s.mu.Unlock()

	if err := controller.Start(s.ctx); err != nil {
		stopPCController(controller)
		s.mu.Lock()
		if s.active[id] == controller {
			delete(s.active, id)
			delete(s.directories, id)
		}
		s.mu.Unlock()
		return nil, err
	}
	s.watchController(id, controller)
	return controller, nil
}

func (s *pcSessions) SubscribeSession(ctx context.Context, dir, id string) (protocol.Snapshot, <-chan protocol.Event, error) {
	controller, err := s.ensureController(ctx, dir, id)
	if err != nil {
		return protocol.Snapshot{}, nil, err
	}
	return controller.Subscribe(ctx, 128)
}

func (s *pcSessions) SubmitSessionText(ctx context.Context, dir, id, text string) (string, error) {
	controller, err := s.ensureController(ctx, dir, id)
	if err != nil {
		return "", err
	}
	return controller.Submit(ctx, session.Input{SessionID: id, Source: session.InputMobile, Text: text})
}

func (s *pcSessions) ActionSession(dir, id string) (pcremote.ActionSession, error) {
	return s.ensureController(s.ctx, dir, id)
}

func (s *pcSessions) RenameSession(dir, id, title string) error {
	if err := s.renameTranscript(dir, id, title); err != nil {
		return err
	}
	s.changes.Notify()
	return nil
}

func (s *pcSessions) DeleteSession(dir, id string) error {
	s.mu.Lock()
	var controller *session.Controller
	if existing := s.active[id]; existing != nil {
		if s.directories[id] != dir {
			s.mu.Unlock()
			return session.ErrSessionUnavailable
		}
		controller = existing
		delete(s.active, id)
		delete(s.directories, id)
		delete(s.statuses, id)
	}
	s.mu.Unlock()

	if controller != nil {
		stopPCController(controller)
	}

	transcript, err := s.lookupTranscript(dir, id)
	if err == nil && transcript != "" {
		if removeErr := os.Remove(transcript); removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
			return removeErr
		}
	} else if controller == nil {
		return session.ErrSessionUnavailable
	}
	s.changes.Notify()
	return nil
}

// lazyHost defers the expensive SDK Connect (spawning `claude --resume` or a
// new Claude CLI process) until the first RunTurn. This keeps SubscribeSession
// and CreateSession well under mobile's 2.5s network budget and avoids spawning
// idle Claude processes when the user merely browses historical sessions.
type lazyHost struct {
	inner     session.Host
	mu        sync.Mutex
	connected bool
	closed    bool
}

func (h *lazyHost) Connect(_ context.Context) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return session.ErrSessionUnavailable
	}
	return nil
}

func (h *lazyHost) RunTurn(ctx context.Context, prompt string, emit func(projectclaude.Event)) error {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return session.ErrSessionUnavailable
	}
	needConnect := !h.connected
	h.mu.Unlock()

	if needConnect {
		if err := h.inner.Connect(ctx); err != nil {
			return err
		}
		h.mu.Lock()
		h.connected = true
		h.mu.Unlock()
	}
	return h.inner.RunTurn(ctx, prompt, emit)
}

func (h *lazyHost) Actions() <-chan *projectclaude.ActionRequest {
	return h.inner.Actions()
}

func (h *lazyHost) Interrupt(ctx context.Context) error {
	h.mu.Lock()
	connected := h.connected
	h.mu.Unlock()
	if !connected {
		return nil
	}
	return h.inner.Interrupt(ctx)
}

func (h *lazyHost) SetPermissionMode(ctx context.Context, mode protocol.PermissionMode) error {
	if target, ok := h.inner.(session.PermissionModeHost); ok {
		return target.SetPermissionMode(ctx, mode)
	}
	return protocol.ErrInvalidPermissionMode
}

func (h *lazyHost) Close() error {
	h.mu.Lock()
	h.closed = true
	h.mu.Unlock()
	return h.inner.Close()
}
