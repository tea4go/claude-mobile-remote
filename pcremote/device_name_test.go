package pcremote

import (
	"encoding/json"
	"path/filepath"
	"testing"
)

func TestDeviceNameRequestField(t *testing.T) {
	var req request
	if err := json.Unmarshal([]byte(`{"type":"pair","deviceName":"测试手机"}`), &req); err != nil || req.DeviceName != "测试手机" {
		t.Fatalf("request = %#v, error = %v", req, err)
	}
}

func TestDeviceNamesPersistAndUpdateOnAuthenticatedReconnect(t *testing.T) {
	path := filepath.Join(t.TempDir(), "devices.json")
	s, err := NewService("pc", path)
	if err != nil {
		t.Fatal(err)
	}
	code, _, err := s.IssuePairCode()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.authenticate(nil, request{Type: "pair", PCID: "pc", Code: "wrong"}); err == nil || s.PairCount() != 0 {
		t.Fatal("failed pairing must not increment count")
	}
	grant, err := s.authenticate(nil, request{Type: "pair", PCID: "pc", Code: code, DeviceName: "  手机  "})
	if err != nil {
		t.Fatal(err)
	}
	if s.PairCount() != 1 {
		t.Fatal("successful pairing must increment count")
	}
	id, token := grant["deviceId"], grant["token"]
	loaded, err := NewService("pc", path)
	if err != nil {
		t.Fatal(err)
	}
	if got := loaded.Devices(); len(got) != 1 || got[0].ID != id || got[0].Name != "手机" {
		t.Fatalf("persisted devices: %#v", got)
	}
	if _, err = loaded.authenticate(nil, request{Type: "auth", PCID: "pc", DeviceID: id, Token: "wrong", DeviceName: "forged"}); err == nil {
		t.Fatal("invalid token accepted")
	}
	if _, err = loaded.authenticate(nil, request{Type: "auth", PCID: "pc", DeviceID: id, Token: token, DeviceName: "新手机"}); err != nil {
		t.Fatal(err)
	}
	if loaded.PairCount() != 0 {
		t.Fatal("reconnecting must not count as pairing")
	}
	if got := loaded.Devices()[0].Name; got != "新手机" {
		t.Fatalf("updated name = %q", got)
	}
	delete(loaded.connections, nil) // authenticate was exercised without a socket
	if err = loaded.Revoke(id); err != nil {
		t.Fatal(err)
	}
	loaded, err = NewService("pc", path)
	if err != nil || len(loaded.Devices()) != 0 {
		t.Fatalf("revoke: %v, %#v", err, loaded.Devices())
	}
}
