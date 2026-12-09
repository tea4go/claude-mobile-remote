package pcremote

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDefaultDeviceStorePathStaysWithPCIdentity(t *testing.T) {
	path, err := DefaultDeviceStorePath()
	if err != nil {
		t.Fatal(err)
	}
	if want := "claude-mobile-remote/pc-remote/devices.json"; !strings.HasSuffix(filepath.ToSlash(path), want) {
		t.Fatalf("device store path %q does not end with %q", path, want)
	}
}

func writeGrantFile(t *testing.T, path, pcID string, devices map[string]string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(grantFile{PCID: pcID, Devices: devices})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
}

func readGrantFile(t *testing.T, path string) grantFile {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var file grantFile
	if err := json.Unmarshal(data, &file); err != nil {
		t.Fatal(err)
	}
	return file
}

func TestMigrateDeviceGrantsUnionsLegacyStores(t *testing.T) {
	stable, legacy := t.TempDir(), t.TempDir()
	target := filepath.Join(stable, "pc-remote", "devices.json")
	writeGrantFile(t, target, "pc", map[string]string{"existing": "hash-1"})
	writeGrantFile(t, filepath.Join(legacy, "pc-remote", "devices.json"), "pc",
		map[string]string{"existing": "stale", "phone": "hash-2"})
	foreign := filepath.Join(legacy, "foreign.json")
	writeGrantFile(t, foreign, "other", map[string]string{"foreign": "hash-3"})

	if err := MigrateDeviceGrants("pc", target, filepath.Join(legacy, "pc-remote", "devices.json"), foreign); err != nil {
		t.Fatal(err)
	}
	merged := readGrantFile(t, target)
	if merged.Devices["existing"] != "hash-1" {
		t.Fatalf("existing grant changed: %v", merged.Devices)
	}
	if merged.Devices["phone"] != "hash-2" {
		t.Fatalf("legacy grant not imported: %v", merged.Devices)
	}
	if _, ok := merged.Devices["foreign"]; ok {
		t.Fatalf("grant from another PC identity imported: %v", merged.Devices)
	}
}

func TestMigrateDeviceGrantsLeavesOtherIdentityStoreUntouched(t *testing.T) {
	stable := t.TempDir()
	target := filepath.Join(stable, "pc-remote", "devices.json")
	writeGrantFile(t, target, "other", map[string]string{"keep": "hash"})
	if err := MigrateDeviceGrants("pc", target, target); err != nil {
		t.Fatal(err)
	}
	if got := readGrantFile(t, target); got.PCID != "other" || got.Devices["keep"] != "hash" {
		t.Fatalf("store for another identity was modified: %+v", got)
	}
}
