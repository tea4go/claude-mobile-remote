package pcremote

import (
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestListenerPairingEndpoint(t *testing.T) {
	listener, err := Listen("127.0.0.1:0", "127.0.0.1", "pc", filepath.Join(t.TempDir(), "pairing-key"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	invitation, err := listener.Pairing()
	if err != nil {
		t.Fatal(err)
	}
	if invitation.PCID != "pc" || invitation.Code == "" {
		t.Fatal("invalid invitation")
	}
	endpoint := "http" + strings.TrimPrefix(invitation.WSURL, "ws")
	response, err := http.Get(endpoint)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("status %d", response.StatusCode)
	}
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := listener.Pairing(); err == nil {
		t.Fatal("closed listener issued pairing")
	}
}

func TestCurrentPairingReusesAndRenewsInvitation(t *testing.T) {
	listener, err := Listen("127.0.0.1:0", "127.0.0.1", "pc", filepath.Join(t.TempDir(), "pairing-key"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })

	current := func() Invitation {
		t.Helper()
		value, err := listener.CurrentPairing()
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	first := current()
	if reopened := current(); reopened != first {
		t.Fatal("reopening changed a usable invitation")
	}

	conn, _, err := websocket.DefaultDialer.Dial(first.WSURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := conn.WriteJSON(request{Type: "pair", Version: 1, PCID: first.PCID, Code: first.Code, RequestID: "pair"}); err != nil {
		t.Fatal(err)
	}
	conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	var result struct{ Error string }
	if err := conn.ReadJSON(&result); err != nil || result.Error != "" {
		t.Fatalf("pair failed: %v %s", err, result.Error)
	}

	second := current()
	if !second.ExpiresAt.After(first.ExpiresAt) || listener.ActiveConnections() != 1 {
		t.Fatal("consumed invitation was not replaced")
	}
	listener.mu.Lock()
	listener.expires = time.Now().Add(-time.Second)
	listener.mu.Unlock()
	if replaced := current(); !replaced.ExpiresAt.After(time.Now()) {
		t.Fatal("expired invitation was not replaced")
	}
}
