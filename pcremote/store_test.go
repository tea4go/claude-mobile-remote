package pcremote

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDefaultPairingKeyPathStaysWithPCIdentity(t *testing.T) {
	path, err := DefaultPairingKeyPath()
	if err != nil {
		t.Fatal(err)
	}
	if want := "claude-mobile-remote/pc-remote/pairing-key"; !strings.HasSuffix(filepath.ToSlash(path), want) {
		t.Fatalf("pairing key path %q does not end with %q", path, want)
	}
}

func TestPairingKeyIsCreatedOnceAndReused(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pc-remote", "pairing-key")
	first, err := loadOrCreatePairingKey(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != pairingKeySize {
		t.Fatalf("pairing key length = %d", len(first))
	}
	second, err := loadOrCreatePairingKey(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(first) != string(second) {
		t.Fatal("pairing key changed between loads")
	}
	if info, err := os.Stat(path); err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("pairing key file mode: %v %v", info, err)
	}
}

func TestPairingKeyReplacesLegacyDeviceStoreAtKeyPath(t *testing.T) {
	// Older hosts may still pass their device store path to NewService.
	path := filepath.Join(t.TempDir(), "devices.json")
	if err := os.WriteFile(path, []byte(`{"pcId":"pc","devices":{"device":"hash"}}`), 0600); err != nil {
		t.Fatal(err)
	}
	key, err := loadOrCreatePairingKey(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(key) != pairingKeySize {
		t.Fatalf("pairing key length = %d", len(key))
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	loaded, ok := decodePairingKey(data)
	if !ok || string(loaded) != string(key) {
		t.Fatal("legacy device store was not replaced with the pairing key")
	}
	again, err := loadOrCreatePairingKey(path)
	if err != nil || string(again) != string(key) {
		t.Fatalf("pairing key not reused: %v", err)
	}
}

func TestPairingKeyRejectsInvalidFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pairing-key")
	if err := os.WriteFile(path, []byte("short\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadOrCreatePairingKey(path); err == nil {
		t.Fatal("invalid pairing key accepted")
	}
}
