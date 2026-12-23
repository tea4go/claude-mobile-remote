package pcremote

import (
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/tea4go/claude-mobile-remote/protocol"
)

func TestPCPairingSurvivesRestartWithStatelessToken(t *testing.T) {
	dir := t.TempDir()
	keyPath := filepath.Join(dir, "pairing-key")
	// The retired device store is not read and is removed once the key exists.
	if err := os.WriteFile(filepath.Join(dir, "devices.json"), []byte(`{"pcId":"pc","devices":{"legacy":"hash"}}`), 0600); err != nil {
		t.Fatal(err)
	}
	start := func() (*Service, string) {
		s, e := NewService("pc", keyPath)
		if e != nil {
			t.Fatal(e)
		}
		s.pcName = "test-workstation"
		h := httptest.NewServer(s)
		t.Cleanup(h.Close)
		t.Cleanup(s.Close)
		return s, "ws" + strings.TrimPrefix(h.URL, "http")
	}
	dial := func(url string) *websocket.Conn {
		c, _, e := websocket.DefaultDialer.Dial(url, nil)
		if e != nil {
			t.Fatal(e)
		}
		t.Cleanup(func() { c.Close() })
		return c
	}
	type reply struct {
		Error string
		Data  map[string]any
	}
	send := func(c *websocket.Conn, r request) reply {
		r.Version = 1
		r.RequestID = "req"
		r.PCID = "pc"
		if e := c.WriteJSON(r); e != nil {
			t.Fatal(e)
		}
		c.SetReadDeadline(time.Now().Add(3 * time.Second))
		var v reply
		if e := c.ReadJSON(&v); e != nil {
			t.Fatal(e)
		}
		return v
	}
	s, url := start()
	if _, err := os.Stat(filepath.Join(dir, "devices.json")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("legacy device store was not removed")
	}
	identity := send(dial(url), request{Type: "identify"})
	if identity.Error != "" || len(identity.Data) != 1 || identity.Data["pcId"] != "pc" || s.ConnectionCount() != 0 {
		t.Fatal("unexpected anonymous identity response")
	}
	if send(dial(url), request{Type: "catalog"}).Error == "" {
		t.Fatal("anonymous catalog accepted")
	}
	pair := func() (string, string) {
		code, _, e := s.IssuePairCode()
		if e != nil {
			t.Fatal(e)
		}
		r := request{Type: "pair", Code: code}
		v := send(dial(url), r)
		if v.Error != "" {
			t.Fatal(v.Error)
		}
		if v.Data["pcOS"] != runtime.GOOS {
			t.Fatal("missing host OS")
		}
		if v.Data["pcName"] != "test-workstation" {
			t.Fatal("pair response missing hostname")
		}
		if send(dial(url), r).Error == "" {
			t.Fatal("pair code reused")
		}
		return v.Data["deviceId"].(string), v.Data["token"].(string)
	}
	a, tokenA := pair()
	if active := s.ActiveConnections(); active != 1 {
		t.Fatalf("active connections after pairing = %d", active)
	}
	if got := send(dial(url), request{Type: "auth", DeviceID: a, Token: tokenA}); got.Error != "" {
		t.Fatal(got.Error)
	}
	if got := send(dial(url), request{Type: "auth", DeviceID: a, Token: "wrong"}); got.Error == "" {
		t.Fatal("wrong token accepted")
	}
	b, tokenB := pair()
	s.Close()
	s, url = start()
	// The key file is the only persisted state; both tokens remain valid.
	if response := send(dial(url), request{Type: "auth", DeviceID: a, Token: tokenA}); response.Error != "" || response.Data["pcName"] != "test-workstation" {
		t.Fatal("restart lost a paired token")
	}
	if response := send(dial(url), request{Type: "auth", DeviceID: b, Token: tokenB}); response.Error != "" {
		t.Fatal(response.Error)
	}
	if response := send(dial(url), request{Type: "auth", DeviceID: a, Token: tokenB}); response.Error == "" {
		t.Fatal("token accepted for another device id")
	}
}

func TestManualPairingAfterQR(t *testing.T) {
	s, err := NewService("desktop", filepath.Join(t.TempDir(), "pairing-key"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	c := &websocket.Conn{}
	qr, _, err := s.IssuePairCode()
	if err != nil {
		t.Fatal(err)
	}
	pair := func(code string) error {
		_, err := s.authenticate(c, request{PCID: "desktop", Type: "pair", Code: code})
		return err
	}
	defer func() { delete(s.connections, c) }()
	if err := pair(qr); err != nil {
		t.Fatal(err)
	}
	qr, _, err = s.IssuePairCode()
	if err != nil {
		t.Fatal(err)
	}
	var shown string
	s.SetManualCodePresenter(func(code string, _ time.Time) { shown = code })
	server := httptest.NewServer(s)
	defer server.Close()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	if err := ws.WriteJSON(request{Version: 1, RequestID: "prompt", Type: "request_pair_code"}); err != nil {
		t.Fatal(err)
	}
	var reply struct{ Data map[string]string }
	if err := ws.ReadJSON(&reply); err != nil {
		t.Fatal(err)
	}
	if len(reply.Data) != 1 || reply.Data["pcId"] != "desktop" {
		t.Fatal("unexpected prompt response")
	}
	s.mu.Lock()
	code := shown
	s.mu.Unlock()
	if len(code) != 6 || pair(code) != nil || pair(code) == nil || pair(qr) != nil {
		t.Fatal("expected independent one-use codes")
	}
}

func TestPCWebSocketOrigin(t *testing.T) {
	service, err := NewService("pc", filepath.Join(t.TempDir(), "pairing-key"))
	if err != nil {
		t.Fatal(err)
	}
	defer service.Close()
	server := httptest.NewServer(service)
	defer server.Close()
	for _, origin := range []string{"capacitor://localhost", "http://localhost", server.URL, "http://127.0.0.1", "http://127.0.0.2", "http://localhost.example", "null"} {
		t.Run(origin, func(t *testing.T) {
			conn, response, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), http.Header{"Origin": {origin}})
			if origin == "http://127.0.0.2" || origin == "http://localhost.example" || origin == "null" {
				if err == nil {
					conn.Close()
					t.Fatal("unexpected upgrade")
				}
				if response == nil || response.StatusCode != http.StatusForbidden {
					t.Fatalf("expected forbidden upgrade: %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			conn.Close()
		})
	}
}

type multiplexTestHost struct {
	testCreator
	streams map[string]chan protocol.Event
}

func (h multiplexTestHost) OwnsLiveSession(dir, id string) bool {
	return dir == "dir" && h.streams[id] != nil
}

func (h multiplexTestHost) SubscribeSession(_ context.Context, _, id string) (protocol.Snapshot, <-chan protocol.Event, error) {
	snapshot := protocol.Snapshot{SessionID: id}
	if id == "a" {
		snapshot.Turn = protocol.TurnSnapshot{Historical: true, Status: protocol.TurnCompleted, RequestID: "transcript", Message: "already in history"}
	}
	return snapshot, h.streams[id], nil
}

func (h multiplexTestHost) SubmitSessionText(_ context.Context, _, id, _ string) (string, error) {
	return "turn-" + id, nil
}

type testActionSession struct {
	snapshot protocol.Snapshot
}

func (s *testActionSession) Snapshot(context.Context) (protocol.Snapshot, error) {
	return s.snapshot, nil
}

func (s *testActionSession) ResolveAction(_ context.Context, _ string, _ protocol.ActionDecision, answers []protocol.QuestionAnswer) error {
	if len(answers) != 1 || answers[0].QuestionID != "scope" || len(answers[0].Values) != 1 || answers[0].Values[0] != "chosen" {
		return protocol.ErrInvalidAnswer
	}
	s.snapshot.Turn.PendingAction = nil
	return nil
}

func (s *testActionSession) ToolDetail(turn, tool string) (protocol.ToolDetail, bool) {
	return protocol.ToolDetail{Output: "complete"}, turn == "turn-a" && tool == "read"
}

func (s *testActionSession) SetPermissionMode(_ context.Context, mode protocol.PermissionMode) error {
	if mode != protocol.PermissionModePlan {
		return protocol.ErrInvalidInput
	}
	return nil
}

func (s *testActionSession) Submit(_ context.Context, input protocol.Input) (string, error) {
	if input.SessionID != "a" || input.Source != protocol.InputMobile ||
		input.Display == nil || input.Display.Text != "read this" || len(input.Display.StagedPaths) != 1 {
		return "", protocol.ErrInvalidInput
	}
	path := input.Display.StagedPaths[0]
	defer os.RemoveAll(filepath.Dir(path))
	if content, err := os.ReadFile(path); err != nil || string(content) != strings.Repeat("a", 150<<10) {
		return "", protocol.ErrInvalidInput
	}
	return "attachment-turn", nil
}

func (s *testActionSession) CancelTurn(_ context.Context, requestID string) error {
	if requestID != "turn-a" {
		return protocol.ErrTurnNotCancellable
	}
	return nil
}

func (s *testActionSession) CancelQueued(_ context.Context, id string) error {
	if id != "queued-cancel" {
		return protocol.ErrInvalidInput
	}
	return nil
}
func (s *testActionSession) SteerQueued(_ context.Context, id string) error {
	if id != "queued-steer" {
		return protocol.ErrInvalidInput
	}
	return nil
}

type actionTestHost struct {
	changes *CatalogChanges
	multiplexTestHost
	action *testActionSession
}

func (h actionTestHost) CatalogChanges() *CatalogChanges { return h.changes }

func (h actionTestHost) RenameSession(dir, id, title string) error {
	if dir != "dir" || id != "a" || title != "new title" {
		return protocol.ErrSessionMismatch
	}
	return nil
}
func (h actionTestHost) DeleteSession(dir, id string) error {
	if dir != "dir" || id != "b" {
		return protocol.ErrSessionMismatch
	}
	return nil
}

func (h actionTestHost) ActionSession(dir, id string) (ActionSession, error) {
	if dir != "dir" || id != "a" {
		return nil, protocol.ErrSessionUnavailable
	}
	return h.action, nil
}

func (h actionTestHost) ClaudeModelServices(_ context.Context, dir, id, selected string) (ModelServices, error) {
	return ModelServices{Services: []ModelService{{ID: "test", Name: "Service"}}, SelectedID: selected}, nil
}

func TestPCMultiplexesSessions(t *testing.T) {
	live := multiplexTestHost{streams: map[string]chan protocol.Event{
		"a": make(chan protocol.Event, 1),
		"b": make(chan protocol.Event, 1),
	}}
	host := actionTestHost{changes: &CatalogChanges{}, multiplexTestHost: live, action: &testActionSession{snapshot: protocol.Snapshot{
		SessionID: "a",
		Turn: protocol.TurnSnapshot{PendingAction: &protocol.PendingAction{
			ActionID: "question", Kind: protocol.ActionAskUserQuestion,
			Questions: []protocol.Question{{QuestionID: "scope", InputType: protocol.QuestionText}},
		}},
	}}}
	s, err := NewServiceWithCreator("pc", filepath.Join(t.TempDir(), "pairing-key"), host)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	server := httptest.NewServer(s)
	defer server.Close()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	read := func() map[string]any {
		t.Helper()
		var frame map[string]any
		if err := conn.ReadJSON(&frame); err != nil {
			t.Fatal(err)
		}
		if frame["error"] != nil {
			t.Fatal(frame)
		}
		return frame
	}
	send := func(req request) map[string]any {
		t.Helper()
		req.Version, req.RequestID, req.PCID = 1, "req", "pc"
		if err := conn.WriteJSON(req); err != nil {
			t.Fatal(err)
		}
		return read()
	}
	code, _, err := s.IssuePairCode()
	if err != nil {
		t.Fatal(err)
	}
	send(request{Type: "pair", Code: code, WatchCatalog: true})
	selected := send(request{Type: "select_model_service", Directory: "dir", SessionID: "a", ServiceID: "test"})
	if selected["data"].(map[string]any)["selectedId"] != "test" {
		t.Fatal("selection lost")
	}
	host.changes.Notify()
	if frame := read(); frame["type"] != "catalog_changed" || len(frame) != 2 {
		t.Fatalf("unexpected notification %v", frame)
	}
	answer := request{Type: "resolve_action", Directory: "dir", SessionID: "a", ActionID: "question",
		Answers: []protocol.QuestionAnswer{{QuestionID: "scope", Values: []string{"chosen"}}}}
	bad := answer
	bad.SessionID = "b"
	for _, invalid := range []request{bad, {Type: "select_model_service", Directory: "other", SessionID: "a", ServiceID: "test"}, {Type: "select_model_service", Directory: "dir", SessionID: "a"}, {Type: "resolve_action", Directory: "dir", SessionID: "a", ActionID: "expired", Decision: protocol.DecisionDeny}} {
		invalid.Version, invalid.RequestID = 1, "reject"
		if err := conn.WriteJSON(invalid); err != nil {
			t.Fatal(err)
		}
		var frame map[string]any
		expected := "action_rejected"
		if invalid.Directory == "other" {
			expected = "session_unavailable"
		} else if invalid.Type == "select_model_service" {
			expected = "invalid_service"
		}
		if err := conn.ReadJSON(&frame); err != nil || frame["error"] != expected {
			t.Fatalf("expected action rejection, got %v (%v)", frame, err)
		}
	}
	send(request{Type: "rename_session", Directory: "dir", SessionID: "a", Text: "new title"})
	send(request{Type: "delete_session", Directory: "dir", SessionID: "b"})
	send(answer)

	cancel := request{Type: "cancel_turn", Directory: "dir", SessionID: "a", TurnRequestID: "turn-a"}
	if reply := send(request{Type: "tool_detail_get", Directory: "dir", SessionID: "a", TurnRequestID: "turn-a", ToolUseID: "read"}); reply["data"].(map[string]any)["output"] != "complete" {
		t.Fatal(reply)
	}
	send(cancel)
	send(request{Type: "cancel_queued", Directory: "dir", SessionID: "a", TurnRequestID: "queued-cancel"})
	send(request{Type: "steer_queued", Directory: "dir", SessionID: "a", TurnRequestID: "queued-steer"})
	for _, invalid := range []request{
		{Type: "cancel_turn", Directory: "dir", SessionID: "b", TurnRequestID: "turn-a"},
		{Type: "cancel_turn", Directory: "dir", SessionID: "a", TurnRequestID: "old-turn"},
	} {
		invalid.Version, invalid.RequestID = 1, "reject"
		if err := conn.WriteJSON(invalid); err != nil {
			t.Fatal(err)
		}
		var frame map[string]any
		if err := conn.ReadJSON(&frame); err != nil || frame["error"] != "cancel_rejected" {
			t.Fatalf("expected cancel rejection, got %v (%v)", frame, err)
		}
	}

	send(request{Type: "set_permission_mode", Directory: "dir", SessionID: "a", PermissionMode: protocol.PermissionModePlan})
	upload := request{Type: "send_attachments", Directory: "dir", SessionID: "a", Text: "read this",
		Attachments: []protocol.Attachment{{Name: "notes.txt", MediaType: "text/plain",
			Data: base64.StdEncoding.EncodeToString([]byte(strings.Repeat("a", 150<<10)))}}}
	if reply := send(upload); reply["data"].(map[string]any)["turnRequestId"] != "attachment-turn" {
		t.Fatal(reply)
	}
	upload.Version, upload.RequestID = 1, "reject"
	upload.Attachments[0].Name = "../notes.txt"
	if err := conn.WriteJSON(upload); err != nil {
		t.Fatal(err)
	}
	var rejected map[string]any
	if err := conn.ReadJSON(&rejected); err != nil || rejected["error"] != "input_rejected" {
		t.Fatalf("expected invalid filename rejection, got %v (%v)", rejected, err)
	}

	for _, id := range []string{"a", "b"} {
		frame := send(request{Type: "subscribe", Directory: "dir", SessionID: id})
		turn := frame["data"].(map[string]any)["turn"].(map[string]any)
		if id == "a" && (turn["requestId"] != "" || turn["status"] != "idle") {
			t.Fatalf("PC snapshot leaked the transcript projection: %v", turn)
		}
	}
	for _, id := range []string{"a", "b"} {
		host.streams[id] <- protocol.Event{SessionID: id}
		if frame := read(); frame["sessionId"] != id {
			t.Fatal(frame)
		}
	}
	send(request{Type: "unsubscribe", SessionID: "a"})
	host.streams["a"] <- protocol.Event{SessionID: "a"}
	host.streams["b"] <- protocol.Event{SessionID: "b"}
	if frame := read(); frame["sessionId"] != "b" {
		t.Fatal(frame)
	}
	reply := send(request{Type: "send_text", Directory: "dir", SessionID: "a", Text: "hi"})
	if reply["data"].(map[string]any)["turnRequestId"] != "turn-a" {
		t.Fatal(reply)
	}
}

func TestPCPingAndKeepalive(t *testing.T) {
	svc, err := NewService("pc-ping", filepath.Join(t.TempDir(), "key"))
	if err != nil {
		t.Fatal(err)
	}
	svc.pingInterval = 40 * time.Millisecond
	svc.pongWait = 200 * time.Millisecond
	code, _, err := svc.IssuePairCode()
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(svc)
	defer srv.Close()

	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http")+"/pc", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	pingCh := make(chan struct{}, 2)
	conn.SetPingHandler(func(appData string) error {
		select {
		case pingCh <- struct{}{}:
		default:
		}
		return conn.WriteControl(websocket.PongMessage, []byte(appData), time.Now().Add(time.Second))
	})

	if err := conn.WriteJSON(map[string]any{"version": 1, "requestId": "pair", "type": "pair", "pcId": "pc-ping", "code": code}); err != nil {
		t.Fatal(err)
	}
	var paired map[string]any
	if err := conn.ReadJSON(&paired); err != nil || paired["error"] != nil {
		t.Fatalf("pair failed: %v (%v)", paired, err)
	}
	if err := conn.WriteJSON(map[string]any{"version": 1, "requestId": "ping-1", "type": "ping"}); err != nil {
		t.Fatal(err)
	}
	var pong map[string]any
	if err := conn.ReadJSON(&pong); err != nil {
		t.Fatal(err)
	}
	data, _ := pong["data"].(map[string]any)
	if pong["requestId"] != "ping-1" || data["pong"] != true {
		t.Fatalf("unexpected ping reply: %v", pong)
	}
	// Trigger a second read after ping interval so gorilla/websocket invokes SetPingHandler.
	time.Sleep(60 * time.Millisecond)
	if err := conn.WriteJSON(map[string]any{"version": 1, "requestId": "ping-2", "type": "ping"}); err != nil {
		t.Fatal(err)
	}
	var pong2 map[string]any
	if err := conn.ReadJSON(&pong2); err != nil {
		t.Fatal(err)
	}
	select {
	case <-pingCh:
	default:
		t.Fatal("expected server WebSocket Ping frame")
	}
}

func TestApplicationHeartbeatExpiresDespiteTransportPong(t *testing.T) {
	svc, err := NewService("pc-lease", filepath.Join(t.TempDir(), "key"))
	if err != nil {
		t.Fatal(err)
	}
	svc.pingInterval = 20 * time.Millisecond
	svc.pongWait = 150 * time.Millisecond
	code, _, err := svc.IssuePairCode()
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(svc)
	defer srv.Close()
	c, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http")+"/pc", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if err := c.WriteJSON(map[string]any{"version": 1, "requestId": "pair", "type": "pair", "pcId": "pc-lease", "code": code, "applicationHeartbeat": true}); err != nil {
		t.Fatal(err)
	}
	var reply map[string]any
	if err := c.ReadJSON(&reply); err != nil || reply["error"] != nil {
		t.Fatalf("pair: %v %v", reply, err)
	}
	if len(svc.OnlineConnections()) != 1 {
		t.Fatal("expected online device")
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			if _, _, err := c.ReadMessage(); err != nil {
				return
			}
		}
	}()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("application heartbeat did not expire")
	}
	if len(svc.OnlineConnections()) != 0 {
		t.Fatal("stale device remains online")
	}
}
