package pcremote

import (
	"context"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

type browsingTestCreator struct{ testCreator }

func (browsingTestCreator) AllowDirectoryBrowsing() bool { return true }

func TestPCBrowseAndCreateWithoutHistory(t *testing.T) {
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	child := filepath.Join(dir, "project")
	if err := os.Mkdir(child, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "file"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	calls := 0
	creator := browsingTestCreator{func(_ context.Context, path string) (string, error) {
		calls++
		if path != child {
			t.Errorf("unexpected cwd: %s", path)
		}
		return "session", nil
	}}
	for _, enabled := range []bool{false, true} {
		var host SessionCreator = creator.testCreator
		if enabled {
			host = creator
		}
		service, err := NewServiceWithCreator("pc", filepath.Join(t.TempDir(), "pairing-key"), host)
		if err != nil {
			t.Fatal(err)
		}
		server := httptest.NewServer(service)
		t.Cleanup(server.Close)
		t.Cleanup(service.Close)
		dial := func() *websocket.Conn {
			conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { conn.Close() })
			return conn
		}
		send := func(conn *websocket.Conn, id, kind, directory, code string) map[string]any {
			t.Helper()
			req := request{Version: 1, RequestID: id, Type: kind, PCID: "pc", Directory: directory, Code: code}
			if err := conn.WriteJSON(req); err != nil {
				t.Fatal(err)
			}
			conn.SetReadDeadline(time.Now().Add(3 * time.Second))
			var reply map[string]any
			if err := conn.ReadJSON(&reply); err != nil {
				t.Fatal(err)
			}
			return reply
		}
		if got := send(dial(), "anon", "browse_directory", dir, ""); got["error"] != "authorization_failed" {
			t.Fatal(got)
		}
		conn := dial()
		code, _, err := service.IssuePairCode()
		if err != nil {
			t.Fatal(err)
		}
		pair := send(conn, "pair", "pair", "", code)
		data := pair["data"].(map[string]any)
		if (data["directoryBrowsing"] == true) != enabled {
			t.Fatal("incorrect advertised capability")
		}
		if got := send(conn, "create", "create", child, ""); got["error"] != "directory_unavailable" {
			t.Fatal(got)
		}
		got := send(conn, "parent", "browse_directory", dir, "")
		if !enabled {
			if got["error"] != "directory_browsing_unavailable" {
				t.Fatal(got)
			}
			continue
		}
		listing := got["data"].(map[string]any)
		entries := listing["entries"].([]any)
		if len(entries) != 1 || entries[0].(map[string]any)["path"] != child {
			t.Fatal(listing)
		}
		if got := send(conn, "file", "browse_directory", filepath.Join(dir, "file"), ""); got["error"] != "directory_unavailable" {
			t.Fatal(got)
		}
		if got := send(conn, "child", "browse_directory", child, ""); got["error"] != nil {
			t.Fatal(got)
		}
		if got := send(conn, "create", "create", child, ""); got["error"] != nil {
			t.Fatal(got)
		}
		if err := os.Remove(child); err != nil {
			t.Fatal(err)
		}
		if got := send(conn, "new-create", "create", child, ""); got["error"] != "directory_unavailable" {
			t.Fatal(got)
		}
	}
	if calls != 1 {
		t.Fatalf("host called %d times", calls)
	}
}
