package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/tea4go/claude-mobile-remote/internal/claude"
	"github.com/tea4go/claude-mobile-remote/internal/session"
	"github.com/tea4go/claude-mobile-remote/pcremote"
	"github.com/tea4go/claude-mobile-remote/protocol"
)

func TestPCWebSocketConversation(t *testing.T) {
	testPCWebSocketConversation(t, false)
}

func TestPCWebSocketLiveClaude(t *testing.T) {
	if os.Getenv("CLAUDE_MOBILE_REMOTE_LIVE") != "1" {
		t.Skip("live Claude disabled")
	}
	testPCWebSocketConversation(t, true)
}

func testPCWebSocketConversation(t *testing.T, live bool) {
	t.Helper()
	originalConfig, hasConfig := os.LookupEnv("CLAUDE_CONFIG_DIR")
	cfg := t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", cfg)
	cwd, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	project := filepath.Join(cfg, "projects", strings.NewReplacer("/", "-", "_", "-", ".", "-").Replace(cwd))
	if err = os.MkdirAll(project, 0700); err != nil {
		t.Fatal(err)
	}
	fixture := fmt.Sprintf("{\"type\":\"user\",\"uuid\":\"a\",\"cwd\":%q,\"message\":{\"role\":\"user\",\"content\":\"fixture\"}}\n", cwd)
	if err = os.WriteFile(filepath.Join(project, "00000000-0000-0000-0000-000000000001.jsonl"), []byte(fixture), 0600); err != nil {
		t.Fatal(err)
	}

	timeout := 8 * time.Second
	if live {
		timeout = 90 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	sessions := &pcSessions{ctx: ctx, active: make(map[string]*session.Controller), build: func(cfg cliConfig) (session.Host, string, error) {
		if !live {
			cfg.fakeHostScenario = claude.FakeScenarioText
		}
		return buildHost(cfg)
	}}
	defer sessions.Close()
	defer cancel()
	listener, err := pcremote.ListenWithCreator("127.0.0.1:0", "127.0.0.1", "test-pc", filepath.Join(cfg, "devices.json"), sessions)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	invite, err := listener.Pairing()
	if err != nil {
		t.Fatal(err)
	}
	dial := func() *websocket.Conn {
		conn, _, err := websocket.DefaultDialer.Dial(invite.WSURL, nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		deadline, _ := ctx.Deadline()
		conn.SetReadDeadline(deadline)
		conn.SetWriteDeadline(deadline)
		return conn
	}
	type response struct {
		RequestID string
		Error     string
		Type      string
		Data      json.RawMessage
	}
	read := func(conn *websocket.Conn) response {
		var reply response
		if err := conn.ReadJSON(&reply); err != nil {
			t.Fatal(err)
		}
		if reply.Error != "" {
			t.Fatalf("request %s rejected: %s", reply.RequestID, reply.Error)
		}
		return reply
	}
	send := func(conn *websocket.Conn, id, kind string, fields map[string]any) {
		req := map[string]any{"version": 1, "requestId": id, "type": kind, "pcId": invite.PCID}
		for key, value := range fields {
			req[key] = value
		}
		if err := conn.WriteJSON(req); err != nil {
			t.Fatal(err)
		}
	}
	conn := dial()
	send(conn, "pair", "pair", map[string]any{"code": invite.Code})
	var credentials struct{ DeviceID, Token string }
	if err := json.Unmarshal(read(conn).Data, &credentials); err != nil {
		t.Fatal(err)
	}
	send(conn, "catalog", "catalog", nil)
	read(conn)
	if live {
		var err error
		if hasConfig {
			err = os.Setenv("CLAUDE_CONFIG_DIR", originalConfig)
		} else {
			err = os.Unsetenv("CLAUDE_CONFIG_DIR")
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	send(conn, "create", "create", map[string]any{"directory": cwd})
	var created struct{ SessionID string }
	if err := json.Unmarshal(read(conn).Data, &created); err != nil || created.SessionID == "" {
		t.Fatal("missing created session")
	}
	target := map[string]any{"directory": cwd, "sessionId": created.SessionID}
	send(conn, "sub", "subscribe", target)
	var snapshot protocol.Snapshot
	if err := json.Unmarshal(read(conn).Data, &snapshot); err != nil || snapshot.SessionID != created.SessionID {
		t.Fatal("missing snapshot")
	}
	target["text"] = "Reply only with OK. Do not use tools."
	send(conn, "text", "send_text", target)
	var turn string
	var delta protocol.Event
	for turn == "" || delta.Kind == "" {
		reply := read(conn)
		switch {
		case reply.RequestID == "text":
			var accepted struct{ TurnRequestID string }
			if err := json.Unmarshal(reply.Data, &accepted); err != nil || accepted.TurnRequestID == "" {
				t.Fatal("missing turn receipt")
			}
			turn = accepted.TurnRequestID
		case reply.Type == "event":
			var event protocol.Event
			if err := json.Unmarshal(reply.Data, &event); err != nil {
				t.Fatal(err)
			}
			if event.SessionID != created.SessionID || event.Seq <= snapshot.Seq {
				t.Fatal("unexpected event identity or sequence")
			}
			if event.Kind == protocol.EventTextDelta {
				delta = event
			}
		}
	}
	if turn != delta.RequestID {
		t.Fatal("text and reply belong to different turns")
	}
	conn.Close()
	conn = dial()
	send(conn, "auth", "auth", map[string]any{"deviceId": credentials.DeviceID, "token": credentials.Token})
	read(conn)
	send(conn, "status", "create_status", map[string]any{"createRequestId": "create"})
	var recovered struct{ SessionID string }
	if err := json.Unmarshal(read(conn).Data, &recovered); err != nil || recovered.SessionID != created.SessionID {
		t.Fatal("creation receipt lost after reconnect")
	}
}
