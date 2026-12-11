package pcremote

import (
	"context"
	"slices"
	"sort"

	"github.com/tea4go/claude-mobile-remote/internal/transport"
	"github.com/tea4go/claude-mobile-remote/protocol"
)

// LiveHost routes live operations through the host's existing session queue.
type LiveHost interface {
	SubscribeSession(context.Context, string, string) (protocol.Snapshot, <-chan protocol.Event, error)
	SubmitSessionText(context.Context, string, string, string) (string, error)
}

func (s *Service) maySubscribe(device string, req request, catalog Catalog) bool {
	if req.SessionID == "" || req.Directory == "" {
		return false
	}
	if catalog.locations[req.SessionID] == req.Directory {
		return true
	}
	if owner, ok := s.creator.(LiveOwnership); ok && owner.OwnsLiveSession(req.Directory, req.SessionID) {
		return true
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for key, result := range s.creations {
		if key.device == device && result.Error == "" && result.SessionID == req.SessionID && result.Directory == req.Directory {
			return true
		}
	}
	return false
}

// LiveOwnership lets a host authorize a still-owned session after a service restart.
type LiveOwnership interface {
	OwnsLiveSession(directory, sessionID string) bool
}

// ActionSession is the existing host's approval and question interface.
type ActionSession interface {
	Snapshot(context.Context) (protocol.Snapshot, error)
	ResolveAction(context.Context, string, protocol.ActionDecision, []protocol.QuestionAnswer) error
}

// ActionHost locates an existing host without starting a new Claude runtime.
// Its result may additionally implement PermissionSession, AttachmentSession and CancellableSession.
type ActionHost interface {
	ActionSession(directory, sessionID string) (ActionSession, error)
}

func (s *Service) resolveAction(ctx context.Context, req request) error {
	resolver, ok := s.creator.(ActionHost)
	if !ok {
		return protocol.ErrSessionUnavailable
	}
	host, err := resolver.ActionSession(req.Directory, req.SessionID)
	if err != nil {
		return err
	}
	snapshot, err := host.Snapshot(ctx)
	if err != nil {
		return err
	}
	if snapshot.SessionID != req.SessionID {
		return protocol.ErrSessionMismatch
	}
	if snapshot.Turn.PendingAction == nil {
		return protocol.ErrActionNotPending
	}
	config := protocol.DefaultServiceConfig()
	config.AskUserTextEnabled = true // Accept text only when offered by this host's pending question.
	command := transport.CommandPayload{Kind: transport.CommandResolveAction, ActionID: req.ActionID, Decision: req.Decision, Answers: req.Answers}
	if err := transport.ValidateActionResolution(*snapshot.Turn.PendingAction, config, command); err != nil {
		return err
	}
	return host.ResolveAction(ctx, req.ActionID, req.Decision, req.Answers)
}

// PermissionSession applies a mode through the existing host.
type PermissionSession interface {
	SetPermissionMode(context.Context, protocol.PermissionMode) error
}

// AttachmentSession submits staged inputs to the same queue as text.
type AttachmentSession interface {
	Submit(context.Context, protocol.Input) (string, error)
}

func (s *Service) setPermissionMode(ctx context.Context, req request) error {
	if !req.PermissionMode.IsKnown() {
		return protocol.ErrInvalidInput
	}
	resolver, ok := s.creator.(ActionHost)
	if !ok {
		return protocol.ErrSessionUnavailable
	}
	host, err := resolver.ActionSession(req.Directory, req.SessionID)
	if err != nil {
		return err
	}
	target, ok := host.(PermissionSession)
	if !ok {
		return protocol.ErrSessionUnavailable
	}
	return target.SetPermissionMode(ctx, req.PermissionMode)
}

func (s *Service) sendAttachments(ctx context.Context, req request) (string, error) {
	resolver, ok := s.creator.(ActionHost)
	if !ok {
		return "", protocol.ErrSessionUnavailable
	}
	host, err := resolver.ActionSession(req.Directory, req.SessionID)
	if err != nil {
		return "", err
	}
	target, ok := host.(AttachmentSession)
	if !ok {
		return "", protocol.ErrSessionUnavailable
	}
	input, _, cleanup, err := transport.PrepareAttachmentInput(req.SessionID, req.Text, req.Attachments, true)
	if err != nil {
		return "", err
	}
	id, err := target.Submit(ctx, input)
	if err != nil {
		cleanup()
	}
	return id, err
}

// CancellableSession cancels the identified turn through its existing host.
type CancellableSession interface {
	CancelTurn(context.Context, string) error
}

func (s *Service) cancelTurn(ctx context.Context, req request) error {
	if req.TurnRequestID == "" {
		return protocol.ErrInvalidInput
	}
	resolver, ok := s.creator.(ActionHost)
	if !ok {
		return protocol.ErrSessionUnavailable
	}
	host, err := resolver.ActionSession(req.Directory, req.SessionID)
	if err != nil {
		return err
	}
	switch req.Type {
	case "cancel_queued":
		if target, ok := host.(interface {
			CancelQueued(context.Context, string) error
		}); ok {
			return target.CancelQueued(ctx, req.TurnRequestID)
		}
		return protocol.ErrSessionUnavailable
	case "steer_queued":
		if target, ok := host.(interface {
			SteerQueued(context.Context, string) error
		}); ok {
			return target.SteerQueued(ctx, req.TurnRequestID)
		}
		return protocol.ErrSessionUnavailable
	}
	target, ok := host.(CancellableSession)
	if !ok {
		return protocol.ErrSessionUnavailable
	}
	return target.CancelTurn(ctx, req.TurnRequestID)
}

// CatalogStatusHost reports statuses from existing runtimes in one read.
type CatalogStatusHost interface {
	CatalogLiveStatuses() map[string]map[string]string // directory, then session ID
}

func (s *Service) applyCatalogLiveStatuses(catalog *Catalog) {
	host, ok := s.creator.(CatalogStatusHost)
	if !ok {
		return
	}
	statuses := host.CatalogLiveStatuses()
	// A newly started desktop session can be active before the SDK indexes its transcript.
	for path, sessions := range statuses {
		index := slices.IndexFunc(catalog.Directories, func(d Directory) bool { return d.Path == path })
		for id, status := range sessions {
			if status != "processing" && status != "needCheck" {
				continue
			}
			if index >= 0 {
				rows := catalog.Directories[index].Sessions
				if row := slices.IndexFunc(rows, func(item Summary) bool { return item.SessionID == id }); row >= 0 {
					rows[row].Status = status
					continue
				}
			}
			owner, ok := s.creator.(LiveOwnership)
			if !ok || !owner.OwnsLiveSession(path, id) {
				continue
			}
			if index < 0 {
				catalog.Directories = append(catalog.Directories, Directory{Path: path})
				index = len(catalog.Directories) - 1
			}
			catalog.Directories[index].Sessions = append(catalog.Directories[index].Sessions, Summary{SessionID: id, Title: "新会话", Status: status})
		}
	}
	sort.SliceStable(catalog.Directories, func(i, j int) bool { return catalog.Directories[i].Path < catalog.Directories[j].Path })
}

func (s *Service) notifyInputAccepted(req request) {
	if host, ok := s.creator.(interface {
		InputAccepted(directory, sessionID string)
	}); ok {
		host.InputAccepted(req.Directory, req.SessionID)
	}
}
