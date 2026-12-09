package pcremote

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/tea4go/claude-mobile-remote/hostinfo"
)

// DefaultDeviceStorePath locates device grants beside the stable PC identity.
// Hosts should prefer it over an application-versioned config directory so
// rebuilding or renaming the desktop app does not orphan paired phones.
func DefaultDeviceStorePath() (string, error) {
	dir, err := hostinfo.ConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "pc-remote", "devices.json"), nil
}

// MigrateDeviceGrants unions grants for pcID from legacy stores into target.
// Existing target entries win, stores for another PC identity are ignored, and
// nothing is written unless a grant or device name was actually added.
func MigrateDeviceGrants(pcID, target string, sources ...string) error {
	merged := grantFile{PCID: pcID, Devices: map[string]string{}, DeviceNames: map[string]string{}}
	if data, err := os.ReadFile(target); err == nil {
		var existing grantFile
		if json.Unmarshal(data, &existing) != nil || existing.PCID != pcID || existing.Devices == nil {
			return nil
		}
		merged = existing
		if merged.DeviceNames == nil {
			merged.DeviceNames = map[string]string{}
		}
	}
	changed := false
	for _, source := range sources {
		if filepath.Clean(source) == filepath.Clean(target) {
			continue
		}
		data, err := os.ReadFile(source)
		if err != nil {
			continue
		}
		var legacy grantFile
		if json.Unmarshal(data, &legacy) != nil || legacy.PCID != pcID || legacy.Devices == nil {
			continue
		}
		for id, hash := range legacy.Devices {
			if _, exists := merged.Devices[id]; !exists {
				merged.Devices[id] = hash
				changed = true
			}
		}
		for id, name := range legacy.DeviceNames {
			if _, exists := merged.DeviceNames[id]; !exists {
				merged.DeviceNames[id] = name
				changed = true
			}
		}
	}
	if !changed {
		return nil
	}
	data, err := json.Marshal(merged)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
		return err
	}
	return os.WriteFile(target, data, 0600)
}
