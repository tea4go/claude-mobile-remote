package main

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestRenderServiceTemplates(t *testing.T) {
	spec := pcServiceSpec{
		Executable: "/usr/local/bin/remote-cli",
		Args:       []string{"serve", "--daemon-child", "--no-qr", "--listen", "0.0.0.0:8766"},
		LogPath:    "/tmp/a & b/remote-cli.log",
		PathEnv:    "/opt/homebrew/bin:/usr/bin",
		ConfigDir:  "/tmp/cmr-cfg",
	}

	plist := renderLaunchdPlist(spec)
	for _, want := range []string{
		launchdLabel,
		"<key>KeepAlive</key>",
		"<key>SuccessfulExit</key>",
		"<key>RunAtLoad</key>",
		"<string>/usr/local/bin/remote-cli</string>",
		"<string>/tmp/a &amp; b/remote-cli.log</string>",
		"<key>PATH</key>",
		"<string>/opt/homebrew/bin:/usr/bin</string>",
		"<key>CMR_CONFIG_DIR</key>",
	} {
		if !strings.Contains(plist, want) {
			t.Fatalf("launchd plist missing %q:\n%s", want, plist)
		}
	}

	unit := renderSystemdUnit(spec)
	for _, want := range []string{
		"[Service]",
		`ExecStart="/usr/local/bin/remote-cli" "serve" "--daemon-child" "--no-qr" "--listen" "0.0.0.0:8766"`,
		`Environment="PATH=/opt/homebrew/bin:/usr/bin"`,
		`Environment="CMR_CONFIG_DIR=/tmp/cmr-cfg"`,
		"Restart=on-failure",
		"WantedBy=default.target",
	} {
		if !strings.Contains(unit, want) {
			t.Fatalf("systemd unit missing %q:\n%s", want, unit)
		}
	}

	bat := renderWindowsWrapper(spec)
	if !strings.Contains(bat, `"/usr/local/bin/remote-cli" "serve"`) || !strings.Contains(bat, "CMR_CONFIG_DIR") {
		t.Fatalf("windows wrapper unexpected:\n%s", bat)
	}
}

func TestServiceInstallAndUninstallWithMockRunner(t *testing.T) {
	serviceDir := t.TempDir()
	configDir := t.TempDir()
	t.Setenv("CMR_SERVICE_DIR", serviceDir)
	t.Setenv("CMR_CONFIG_DIR", configDir)

	var calls []string
	mockRunner := func(_ context.Context, name string, args ...string) ([]byte, error) {
		calls = append(calls, name+" "+strings.Join(args, " "))
		return nil, nil
	}

	var out, errOut bytes.Buffer
	code := runServiceInstall(context.Background(), []string{"--listen", "0.0.0.0:8766", "--advertise-host", "10.0.0.2"}, &out, &errOut, mockRunner)
	if code != 0 {
		t.Fatalf("service install failed: code=%d err=%s", code, errOut.String())
	}

	defPath, err := serviceDefinitionPath(runtime.GOOS)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(defPath); err != nil {
		t.Fatalf("expected service definition file at %s: %v", defPath, err)
	}
	if len(calls) == 0 {
		t.Fatal("expected OS service manager commands to be invoked")
	}

	// Uninstall must unload and remove the definition file.
	calls = nil
	out.Reset()
	errOut.Reset()
	code = runServiceUninstall(context.Background(), nil, &out, &errOut, mockRunner)
	if code != 0 {
		t.Fatalf("service uninstall failed: code=%d err=%s", code, errOut.String())
	}
	if _, err := os.Stat(defPath); !os.IsNotExist(err) {
		t.Fatalf("expected service file %s to be removed, stat err=%v", defPath, err)
	}
	if len(calls) == 0 {
		t.Fatal("expected OS service unload command to be invoked")
	}
}

func TestRelayExtensionPointValidationAndRejection(t *testing.T) {
	t.Setenv("CMR_CONFIG_DIR", t.TempDir())
	var out, errOut bytes.Buffer

	if code := runConfig([]string{"set", "relayUrl", "wss://relay.example.com/ws"}, &out, &errOut); code != 0 {
		t.Fatalf("config set relayUrl failed: code=%d err=%s", code, errOut.String())
	}
	errOut.Reset()
	if code := runConfig([]string{"set", "relayUrl", "https://not-a-ws.example.com"}, &out, &errOut); code == 0 {
		t.Fatal("expected non-ws relayUrl to be rejected")
	}

	cfgPath := filepath.Join(os.Getenv("CMR_CONFIG_DIR"), "pc-remote", "config.json")
	opts, err := resolvePCRunOptions(cfgPath, "", "", "", "", "", 0, false)
	if err != nil {
		t.Fatalf("resolvePCRunOptions with relayUrl failed: %v", err)
	}
	if opts.relayURL != "wss://relay.example.com/ws" {
		t.Fatalf("unexpected relayURL: %q", opts.relayURL)
	}
	_, err = openPCTransport(opts)
	if !errors.Is(err, errRelayNotImplemented) {
		t.Fatalf("expected errRelayNotImplemented, got %v", err)
	}
}
