package pcremote

import (
	"path/filepath"
	"testing"
)

func TestConnectionCountIncludesSuccessfulReconnects(t *testing.T) {
	s, err := NewService("pc", filepath.Join(t.TempDir(), "devices.json"))
	if err != nil {
		t.Fatal(err)
	}
	code, _, err := s.IssuePairCode()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.authenticate(nil, request{Type: "pair", PCID: "pc", Code: "wrong"}); err == nil || s.ConnectionCount() != 0 {
		t.Fatal("failed pairing counted")
	}
	credentials, err := s.authenticate(nil, request{Type: "pair", PCID: "pc", Code: code})
	if err != nil || s.ConnectionCount() != 1 {
		t.Fatalf("pairing: %v, count %d", err, s.ConnectionCount())
	}
	auth := request{Type: "auth", PCID: "pc", DeviceID: credentials["deviceId"], Token: "wrong"}
	if _, err := s.authenticate(nil, auth); err == nil || s.ConnectionCount() != 1 {
		t.Fatal("failed authentication counted")
	}
	auth.Token = credentials["token"]
	if _, err := s.authenticate(nil, auth); err != nil || s.ConnectionCount() != 2 {
		t.Fatalf("reconnect: %v, count %d", err, s.ConnectionCount())
	}
}
