package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/tea4go/claude-mobile-remote/internal/claude"
	"github.com/tea4go/claude-mobile-remote/internal/session"
	"github.com/tea4go/claude-mobile-remote/pcremote"
	"github.com/tea4go/claude-mobile-remote/protocol"
)

func TestPCSessionsResumeHistoricalSession(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	dir := t.TempDir()
	sampleFake, err := claude.NewFakeHost(claude.FakeScenarioText)
	if err != nil {
		t.Fatal(err)
	}
	histID := sampleFake.SessionID()
	transcriptPath := filepath.Join(dir, histID+".jsonl")
	if err := os.WriteFile(transcriptPath, []byte("{}\n"), 0600); err != nil {
		t.Fatal(err)
	}

	var buildCalls atomic.Int32
	s := &pcSessions{
		ctx:    ctx,
		active: make(map[string]*session.Controller),
		findTranscript: func(gotDir, gotID string) (string, error) {
			if gotDir == dir && gotID == histID {
				return transcriptPath, nil
			}
			return "", os.ErrNotExist
		},
		build: func(config cliConfig) (session.Host, string, error) {
			buildCalls.Add(1)
			if config.cwd != dir || config.resumeSessionID != histID {
				t.Errorf("unexpected build config: cwd=%q resume=%q", config.cwd, config.resumeSessionID)
			}
			fake, err := claude.NewFakeHost(claude.FakeScenarioText)
			if err != nil {
				return nil, "", err
			}
			return fake, histID, nil
		},
	}
	defer s.Close()

	// Concurrent SubscribeSession calls must share a single Host (single-flight).
	var wg sync.WaitGroup
	errs := make(chan error, 4)
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			snap, _, err := s.SubscribeSession(ctx, dir, histID)
			if err != nil {
				errs <- err
				return
			}
			if snap.SessionID != histID {
				errs <- context.DeadlineExceeded
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent subscribe failed: %v", err)
		}
	}
	if got := buildCalls.Load(); got != 1 {
		t.Fatalf("expected exactly 1 host build for concurrent resumes, got %d", got)
	}
	if !s.OwnsLiveSession(dir, histID) {
		t.Fatal("expected OwnsLiveSession to be true after resume")
	}
	if s.OwnsLiveSession(dir+"/other", histID) {
		t.Fatal("expected OwnsLiveSession to be false for wrong directory")
	}

	// Verify SubmitSessionText works on resumed historical session.
	snap, events, err := s.SubscribeSession(ctx, dir, histID)
	if err != nil {
		t.Fatal(err)
	}
	reqID, err := s.SubmitSessionText(ctx, dir, histID, "continue chat")
	if err != nil {
		t.Fatal(err)
	}
	for {
		select {
		case <-ctx.Done():
			t.Fatal("timed out waiting for text delta on resumed session")
		case event := <-events:
			if event.Kind == protocol.EventTextDelta {
				if event.SessionID != histID || event.RequestID != reqID || event.Seq <= snap.Seq {
					t.Fatalf("unexpected event: %+v", event)
				}
				return
			}
		}
	}
}

func TestPCSessionsRenameAndDelete(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	dir := t.TempDir()
	const histID = "22222222-2222-4222-8222-222222222222"
	transcriptPath := filepath.Join(dir, histID+".jsonl")
	if err := os.WriteFile(transcriptPath, []byte("{}\n"), 0600); err != nil {
		t.Fatal(err)
	}

	var renamedTitle string
	s := &pcSessions{
		ctx:    ctx,
		active: make(map[string]*session.Controller),
		findTranscript: func(gotDir, gotID string) (string, error) {
			if gotDir == dir && gotID == histID {
				return transcriptPath, nil
			}
			return "", os.ErrNotExist
		},
		renameSession: func(gotDir, gotID, title string) error {
			if gotDir != dir || gotID != histID {
				t.Fatalf("unexpected rename target: %s %s", gotDir, gotID)
			}
			renamedTitle = title
			return nil
		},
		build: func(config cliConfig) (session.Host, string, error) {
			fake, err := claude.NewFakeHost(claude.FakeScenarioText)
			return fake, histID, err
		},
	}
	defer s.Close()

	if err := s.RenameSession(dir, histID, "新标题"); err != nil {
		t.Fatalf("RenameSession failed: %v", err)
	}
	if renamedTitle != "新标题" {
		t.Fatalf("expected renamed title %q, got %q", "新标题", renamedTitle)
	}

	// Resume then delete: must stop active controller and remove transcript.
	if _, _, err := s.SubscribeSession(ctx, dir, histID); err != nil {
		t.Fatal(err)
	}
	if !s.OwnsLiveSession(dir, histID) {
		t.Fatal("expected session to be active before delete")
	}
	if err := s.DeleteSession(dir, histID); err != nil {
		t.Fatalf("DeleteSession failed: %v", err)
	}
	if s.OwnsLiveSession(dir, histID) {
		t.Fatal("expected session to be removed after delete")
	}
	if _, err := os.Stat(transcriptPath); !os.IsNotExist(err) {
		t.Fatalf("expected transcript file to be removed, stat err=%v", err)
	}
}

func TestPCWebSocketResumeHistoricalSession(t *testing.T) {
	cfg := t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", cfg)
	cwd, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	sampleFake, err := claude.NewFakeHost(claude.FakeScenarioText)
	if err != nil {
		t.Fatal(err)
	}
	histID := sampleFake.SessionID()
	project := filepath.Join(cfg, "projects", strings.NewReplacer("/", "-", "_", "-", ".", "-").Replace(cwd))
	if err := os.MkdirAll(project, 0700); err != nil {
		t.Fatal(err)
	}
	fixture := `{"type":"user","uuid":"u1","cwd":` + strconvQuote(cwd) + `,"message":{"role":"user","content":"past hello"}}` + "\n"
	if err := os.WriteFile(filepath.Join(project, histID+".jsonl"), []byte(fixture), 0600); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	sessions := &pcSessions{
		ctx:    ctx,
		active: make(map[string]*session.Controller),
		build: func(c cliConfig) (session.Host, string, error) {
			fake, err := claude.NewFakeHost(claude.FakeScenarioText)
			if err != nil {
				return nil, "", err
			}
			id := c.resumeSessionID
			if id == "" {
				id = fake.SessionID()
			}
			return fake, id, nil
		},
	}
	defer sessions.Close()

	listener, err := pcremote.ListenWithCreator("127.0.0.1:0", "127.0.0.1", "test-pc", filepath.Join(cfg, "pairing-key"), sessions)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	invite, err := listener.Pairing()
	if err != nil {
		t.Fatal(err)
	}

	conn, _, err := websocket.DefaultDialer.Dial(invite.WSURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	_ = conn.SetReadDeadline(deadline)
	_ = conn.SetWriteDeadline(deadline)

	send := func(id, kind string, fields map[string]any) {
		req := map[string]any{"version": 1, "requestId": id, "type": kind, "pcId": invite.PCID}
		for k, v := range fields {
			req[k] = v
		}
		if err := conn.WriteJSON(req); err != nil {
			t.Fatal(err)
		}
	}
	type wsResp struct {
		RequestID string
		Error     string
		Type      string
		Data      json.RawMessage
	}
	read := func() wsResp {
		var r wsResp
		if err := conn.ReadJSON(&r); err != nil {
			t.Fatal(err)
		}
		if r.Error != "" {
			t.Fatalf("request %s failed with error: %s", r.RequestID, r.Error)
		}
		return r
	}

	send("pair", "pair", map[string]any{"code": invite.Code})
	read()
	send("cat", "catalog", nil)
	read()

	// Subscribe to the pre-existing historical session (must NOT return session_read_only!).
	send("sub", "subscribe", map[string]any{"directory": cwd, "sessionId": histID})
	subResp := read()
	var snap protocol.Snapshot
	if err := json.Unmarshal(subResp.Data, &snap); err != nil || snap.SessionID != histID {
		t.Fatalf("unexpected snapshot: %s", string(subResp.Data))
	}

	// Send text to the historical session and expect a live delta.
	send("txt", "send_text", map[string]any{"directory": cwd, "sessionId": histID, "text": "hello again"})
	gotReceipt, gotDelta := false, false
	for !gotReceipt || !gotDelta {
		r := read()
		if r.RequestID == "txt" {
			gotReceipt = true
		} else if r.Type == "event" {
			var ev protocol.Event
			if err := json.Unmarshal(r.Data, &ev); err == nil && ev.Kind == protocol.EventTextDelta && ev.SessionID == histID {
				gotDelta = true
			}
		}
	}
}

func strconvQuote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func TestPCConfigCLI(t *testing.T) {
	t.Setenv("CMR_CONFIG_DIR", t.TempDir())
	var out, errOut bytes.Buffer

	if code := runConfig([]string{"init"}, &out, &errOut); code != 0 {
		t.Fatalf("config init failed: code=%d err=%s", code, errOut.String())
	}
	out.Reset()
	if code := runConfig([]string{"set", "listen", "0.0.0.0:9900"}, &out, &errOut); code != 0 {
		t.Fatalf("config set listen failed: code=%d err=%s", code, errOut.String())
	}
	out.Reset()
	if code := runConfig([]string{"set", "advertiseHost", "10.1.2.3"}, &out, &errOut); code != 0 {
		t.Fatalf("config set advertiseHost failed: code=%d err=%s", code, errOut.String())
	}
	out.Reset()
	if code := runConfig([]string{"show"}, &out, &errOut); code != 0 {
		t.Fatalf("config show failed: code=%d err=%s", code, errOut.String())
	}
	var cfg pcConfig
	if err := json.Unmarshal(out.Bytes(), &cfg); err != nil {
		t.Fatalf("invalid config json: %v (%s)", err, out.String())
	}
	if cfg.Listen != "0.0.0.0:9900" || cfg.AdvertiseHost != "10.1.2.3" {
		t.Fatalf("unexpected config: %+v", cfg)
	}

	// Invalid listen address must fail.
	errOut.Reset()
	if code := runConfig([]string{"set", "listen", "not-a-host-port"}, &out, &errOut); code == 0 {
		t.Fatal("expected invalid listen address to fail")
	}
}

func TestPCControlServerStatusPairStop(t *testing.T) {
	cfgDir := t.TempDir()
	t.Setenv("CMR_CONFIG_DIR", cfgDir)

	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	svc, err := pcremote.NewService("0123456789abcdef0123456789abcdef", filepath.Join(cfgDir, "pairing-key"))
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()

	stopped := make(chan struct{}, 1)
	endpoint := "ws://" + ln.Addr().String() + "/pc"
	ctrl, err := startPCControlServer("0123456789abcdef0123456789abcdef", ln.Addr().String(), endpoint, "", svc, nil, func() {
		select {
		case stopped <- struct{}{}:
		default:
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer ctrl.Close()

	// Unauthorized request must be rejected.
	resp, err := http.Get("http://" + ctrl.state.ControlAddr + "/status")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", resp.StatusCode)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	// status --json
	var out, errOut bytes.Buffer
	if code := runStatus(ctx, []string{"--json"}, &out, &errOut); code != 0 {
		t.Fatalf("runStatus failed: %d %s", code, errOut.String())
	}
	var st pcStatusResponse
	if err := json.Unmarshal(out.Bytes(), &st); err != nil || !st.Running || st.Endpoint != endpoint {
		t.Fatalf("unexpected status response: %s", out.String())
	}

	// pair --json
	out.Reset()
	if code := runPair(ctx, []string{"--json"}, &out, &errOut); code != 0 {
		t.Fatalf("runPair failed: %d %s", code, errOut.String())
	}
	var inv pcremote.Invitation
	if err := json.Unmarshal(out.Bytes(), &inv); err != nil || inv.WSURL != endpoint || len(inv.Code) != 8 {
		t.Fatalf("unexpected pair invitation: %s", out.String())
	}

	// Control /stop triggers onStop callback.
	if err := controlRequest(ctx, ctrl.state, http.MethodPost, "/stop", nil); err != nil {
		t.Fatalf("control stop failed: %v", err)
	}
	select {
	case <-stopped:
	case <-time.After(2 * time.Second):
		t.Fatal("onStop callback was not invoked")
	}
}

func TestRunHelpVersionAndSessions(t *testing.T) {
	cfg := t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", cfg)
	t.Setenv("CMR_CONFIG_DIR", cfg)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var out, errOut bytes.Buffer

	if code := runManagedMain(ctx, []string{"help"}, strings.NewReader(""), &out, &errOut); code != 0 {
		t.Fatalf("help failed: %d", code)
	}
	if !strings.Contains(out.String(), "serve") || !strings.Contains(out.String(), "doctor") {
		t.Fatalf("help output missing subcommands: %s", out.String())
	}

	out.Reset()
	if code := runManagedMain(ctx, []string{"version"}, strings.NewReader(""), &out, &errOut); code != 0 || strings.TrimSpace(out.String()) == "" {
		t.Fatalf("version failed: code=%d out=%q", code, out.String())
	}

	out.Reset()
	if code := runManagedMain(ctx, []string{"sessions", "--json"}, strings.NewReader(""), &out, &errOut); code != 0 {
		t.Fatalf("sessions failed: code=%d err=%s", code, errOut.String())
	}
}
