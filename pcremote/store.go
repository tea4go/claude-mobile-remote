package pcremote

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/tea4go/claude-mobile-remote/hostinfo"
)

const pairingKeySize = 32

// DefaultPairingKeyPath locates the per-PC pairing secret beside the stable PC
// identity. The secret is the only persistent state used to verify paired
// phones; the service keeps no device list.
func DefaultPairingKeyPath() (string, error) {
	dir, err := hostinfo.ConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "pc-remote", "pairing-key"), nil
}

// loadOrCreatePairingKey reads the pairing secret, creating it once on first
// use. Concurrent CLI and desktop launches publish it atomically so both load
// the same key. A host that still passes its retired device store as the key
// path is upgraded in place: those grants cannot be verified without a device
// list, so the file is replaced with the new secret.
func loadOrCreatePairingKey(path string) ([]byte, error) {
	data, err := os.ReadFile(path)
	switch {
	case err == nil:
		if key, ok := decodePairingKey(data); ok {
			return key, nil
		}
		if !isLegacyGrantFile(data) {
			return nil, errors.New("invalid pairing key file")
		}
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
	case !errors.Is(err, os.ErrNotExist):
		return nil, err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	raw := make([]byte, pairingKeySize)
	if _, err := rand.Read(raw); err != nil {
		return nil, err
	}
	file, err := os.CreateTemp(dir, ".pairing-key-*")
	if err != nil {
		return nil, err
	}
	defer os.Remove(file.Name())
	if _, err := file.WriteString(base64.RawURLEncoding.EncodeToString(raw) + "\n"); err != nil {
		_ = file.Close()
		return nil, err
	}
	if err := file.Close(); err != nil {
		return nil, err
	}
	if err := os.Link(file.Name(), path); err != nil {
		if errors.Is(err, os.ErrExist) {
			data, readErr := os.ReadFile(path)
			if readErr != nil {
				return nil, readErr
			}
			if key, ok := decodePairingKey(data); ok {
				return key, nil
			}
		}
		return nil, err
	}
	return raw, nil
}

func decodePairingKey(data []byte) ([]byte, bool) {
	key, err := base64.RawURLEncoding.DecodeString(strings.TrimSpace(string(data)))
	return key, err == nil && len(key) == pairingKeySize
}

func isLegacyGrantFile(data []byte) bool {
	var legacy struct {
		PCID    string         `json:"pcId"`
		Devices map[string]any `json:"devices"`
	}
	return json.Unmarshal(data, &legacy) == nil && legacy.PCID != "" && legacy.Devices != nil
}

// removeLegacyDeviceStore drops the retired per-device grant file next to the
// pairing key. Grants are no longer written, and old random tokens cannot be
// verified without the list, so the file has no further use.
func removeLegacyDeviceStore(keyPath string) {
	legacy := filepath.Join(filepath.Dir(keyPath), "devices.json")
	if filepath.Clean(legacy) == filepath.Clean(keyPath) {
		return
	}
	_ = os.Remove(legacy)
}
