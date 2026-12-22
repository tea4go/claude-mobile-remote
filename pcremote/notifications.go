package pcremote

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/tea4go/claude-mobile-remote/push"
	"log"
	"os"
	"time"
)

type pcNotices struct {
	routes map[string]time.Time
	path   string
	queue  chan push.Notification
	cancel context.CancelFunc
}

// EnableNotifications uses the host's private HTTPS configuration.
func (s *Service) EnableNotifications(keyPath string) {
	sender, err := push.LoadHostDefault()
	if err != nil {
		log.Print("PC notification configuration unavailable")
		return
	}
	if sender != nil {
		s.startNotices(keyPath, sender)
	}
}
func (s *Service) startNotices(path string, sender push.Sender) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.notices != nil {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	fingerprint := sha256.Sum256(s.key)
	n := &pcNotices{path: fmt.Sprintf("%s.%x.topics", path, fingerprint[:8]), queue: make(chan push.Notification, 128), cancel: cancel}
	if data, e := os.ReadFile(n.path); e == nil {
		_ = json.Unmarshal(data, &n.routes)
	}
	if n.routes == nil {
		n.routes = map[string]time.Time{}
	}
	s.notices = n
	for _, id := range s.connections {
		if id != "" {
			s.rememberTopic(id)
		}
	}
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case event := <-n.queue:
				if ctx.Err() != nil {
					return
				}
				if time.Now().Before(event.ExpiresAt) {
					if err := sender.Send(ctx, event); err != nil && ctx.Err() == nil {
						log.Print("PC notification delivery failed: ", err)
					}
				}
			}
		}
	}()
}

// Called under the service lock. Only opaque topics survive a restart.
func (s *Service) rememberTopic(id string) {
	n := s.notices
	if n == nil {
		return
	}
	topic := push.Topic("pc:"+id, s.tokenFor(id))
	now := time.Now()
	if n.routes[topic].After(now.Add(29 * 24 * time.Hour)) {
		return
	}
	for k, t := range n.routes {
		if !t.After(now) {
			delete(n.routes, k)
		}
	}
	n.routes[topic] = now.Add(30 * 24 * time.Hour)
	data, _ := json.Marshal(n.routes)
	if err := os.WriteFile(n.path, data, 0600); err != nil {
		log.Print("PC notification cache write failed")
	}
}
func (s *Service) NotifyPC(kind string) {
	switch kind {
	case "approval", "question", "completed", "failed", "stopped":
	default:
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.notices == nil {
		return
	}
	now := time.Now()
	for topic, t := range s.notices.routes {
		if !t.After(now) {
			continue
		}
		expiry := now.Add(push.EventTTL)
		if t.Before(expiry) {
			expiry = t
		}
		select {
		case s.notices.queue <- push.Notification{Kind: kind, Topic: topic, ExpiresAt: expiry}:
		default:
			log.Print("PC notification queue full")
			return
		}
	}
}
