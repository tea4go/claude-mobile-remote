package main

import (
	"context"
	"errors"
	"github.com/tea4go/claude-mobile-remote/push"
	"sync"
	"time"

	"github.com/tea4go/claude-mobile-remote/internal/session"
	"github.com/tea4go/claude-mobile-remote/pcremote"
	"github.com/tea4go/claude-mobile-remote/protocol"
)

type pcSessions struct {
	notice      func(string)
	ctx         context.Context
	build       func(cliConfig) (session.Host, string, error)
	mu          sync.Mutex
	closed      bool
	starting    sync.WaitGroup
	active      map[string]*session.Controller
	directories map[string]string
}

func (*pcSessions) AllowDirectoryBrowsing() bool { return true }

func (s *pcSessions) CreateSession(_ context.Context, dir string) (string, error) {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return "", errors.New("session manager closed")
	}
	s.starting.Add(1)
	s.mu.Unlock()
	defer s.starting.Done()

	host, id, err := s.build(cliConfig{cwd: dir})
	if err != nil {
		return "", err
	}
	controller := session.NewController(host, session.WithReservedSessionID(id))
	s.mu.Lock()
	if s.closed || s.active[id] != nil {
		s.mu.Unlock()
		_ = host.Close()
		return "", errors.New("session unavailable")
	}
	s.active[id] = controller
	s.mu.Unlock()

	if err := controller.Start(s.ctx); err != nil {
		stopPCController(controller)
		s.mu.Lock()
		delete(s.active, id)
		s.mu.Unlock()
		return "", err
	}
	s.mu.Lock()
	if s.directories == nil {
		s.directories = make(map[string]string)
	}
	if s.notice != nil {
		if _, events, err := controller.Subscribe(s.ctx, 256); err == nil {
			go func() {
				for event := range events {
					if event.SessionID == id {
						if kind := push.Kind(event); kind != "" {
							s.notice(kind)
						}
					}
				}
			}()
		}
	}
	s.directories[id] = dir
	s.mu.Unlock()
	return id, nil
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
	for _, controller := range s.active {
		stopPCController(controller)
	}
}

func (s *pcSessions) controller(dir, id string) (*session.Controller, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.directories[id] != dir || s.active[id] == nil {
		return nil, session.ErrSessionUnavailable
	}
	return s.active[id], nil
}

func (s *pcSessions) SubscribeSession(ctx context.Context, dir, id string) (protocol.Snapshot, <-chan protocol.Event, error) {
	controller, err := s.controller(dir, id)
	if err != nil {
		return protocol.Snapshot{}, nil, err
	}
	return controller.Subscribe(ctx, 128)
}

func (s *pcSessions) SubmitSessionText(ctx context.Context, dir, id, text string) (string, error) {
	controller, err := s.controller(dir, id)
	if err != nil {
		return "", err
	}
	return controller.Submit(ctx, session.Input{SessionID: id, Source: session.InputMobile, Text: text})
}

func (s *pcSessions) ActionSession(dir, id string) (pcremote.ActionSession, error) {
	return s.controller(dir, id)
}
