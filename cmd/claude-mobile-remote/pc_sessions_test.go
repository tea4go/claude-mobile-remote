package main

import (
	"context"
	"testing"
	"time"

	"github.com/tea4go/claude-mobile-remote/internal/claude"
	"github.com/tea4go/claude-mobile-remote/internal/session"
)

func TestPCSessionsOwnController(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	dir := t.TempDir()
	s := &pcSessions{ctx: ctx, active: make(map[string]*session.Controller), build: func(config cliConfig) (session.Host, string, error) {
		if config.cwd != dir {
			t.Fatal("host got wrong directory")
		}
		config.fakeHostScenario = claude.FakeScenarioText
		return buildHost(config)
	}}
	defer s.Close()
	id, err := s.CreateSession(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	controller := s.active[id]
	if controller == nil || controller.ReservedSessionID() != id {
		t.Fatal("controller missing")
	}
	if _, err := s.CreateSession(ctx, dir); err == nil {
		t.Fatal("accepted a second host for the same session")
	}
	if _, _, err := s.SubscribeSession(ctx, dir+"/wrong", id); err == nil {
		t.Fatal("subscribed to wrong directory")
	}
	snapshot, events, err := s.SubscribeSession(ctx, dir, id)
	if err != nil || snapshot.SessionID != id {
		t.Fatal("snapshot unavailable")
	}
	requestID, err := s.SubmitSessionText(ctx, dir, id, "hello")
	if err != nil {
		t.Fatal(err)
	}
	for {
		select {
		case <-ctx.Done():
			t.Fatal("no text delta")
		case event, ok := <-events:
			if !ok {
				t.Fatal("subscription closed")
			}
			if event.Kind == session.EventTextDelta {
				if event.SessionID != id || event.RequestID != requestID || event.Seq <= snapshot.Seq {
					t.Fatal("event routing mismatch")
				}
				return
			}
		}
	}
}
