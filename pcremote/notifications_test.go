package pcremote

import (
	"context"
	"github.com/tea4go/claude-mobile-remote/push"
	"path/filepath"
	"testing"
	"time"
)

type noticeSink chan push.Notification

func (n noticeSink) Send(ctx context.Context, v push.Notification) error {
	select {
	case n <- v:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
func TestOfflinePCNotice(t *testing.T) {
	path := filepath.Join(t.TempDir(), "key")
	sink := make(noticeSink, 4)
	start := func() *Service {
		s, err := NewService("pc", path)
		if err != nil {
			t.Fatal(err)
		}
		s.startNotices(path, sink)
		return s
	}
	s := start()
	code, _, err := s.IssuePairCode()
	if err != nil {
		t.Fatal(err)
	}
	r, err := s.authenticate(nil, request{PCID: "pc", Type: "pair", Code: code})
	if err != nil {
		t.Fatal(err)
	}
	delete(s.connections, nil)
	s.Close()
	s = start()
	defer s.Close()
	s.NotifyPC("invalid")
	s.NotifyPC("approval")
	select {
	case got := <-sink:
		if got.Kind != "approval" || got.Topic != push.Topic("pc:"+r["deviceId"], r["token"]) || got.SessionID != "" {
			t.Fatal("wrong offline route")
		}
	case <-time.After(time.Second):
		t.Fatal("no offline notification")
	}
}
