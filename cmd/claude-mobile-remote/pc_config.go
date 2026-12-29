package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const defaultPCListenAddr = "0.0.0.0:8766"

type pcConfig struct {
	Listen         string `json:"listen,omitempty"`
	AdvertiseHost  string `json:"advertiseHost,omitempty"`
	RelayURL       string `json:"relayUrl,omitempty"`
	PermissionMode string `json:"permissionMode,omitempty"`
	Model          string `json:"model,omitempty"`
	MaxTurns       int    `json:"maxTurns,omitempty"`
}

func pcStateDir() (string, error) {
	if override := strings.TrimSpace(os.Getenv("CMR_CONFIG_DIR")); override != "" {
		return filepath.Join(override, "pc-remote"), nil
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("resolve user config directory: %w", err)
	}
	return filepath.Join(base, "claude-mobile-remote", "pc-remote"), nil
}

func defaultPCConfigPath() (string, error) {
	dir, err := pcStateDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "config.json"), nil
}

func defaultPCRuntimePath() (string, error) {
	dir, err := pcStateDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "runtime.json"), nil
}

func defaultPCLogPath() (string, error) {
	dir, err := pcStateDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "remote-cli.log"), nil
}

func loadPCConfig(path string) (pcConfig, error) {
	if path == "" {
		var err error
		path, err = defaultPCConfigPath()
		if err != nil {
			return pcConfig{}, err
		}
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return pcConfig{}, nil
	}
	if err != nil {
		return pcConfig{}, err
	}
	var cfg pcConfig
	if err := json.Unmarshal(data, &cfg); err != nil {
		return pcConfig{}, fmt.Errorf("parse config %s: %w", path, err)
	}
	if err := validatePCConfig(cfg); err != nil {
		return pcConfig{}, err
	}
	return cfg, nil
}

func savePCConfig(path string, cfg pcConfig) error {
	if err := validatePCConfig(cfg); err != nil {
		return err
	}
	if path == "" {
		var err error
		path, err = defaultPCConfigPath()
		if err != nil {
			return err
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return os.WriteFile(path, data, 0600)
}

func validatePCConfig(cfg pcConfig) error {
	if cfg.Listen != "" {
		if _, _, err := net.SplitHostPort(cfg.Listen); err != nil {
			return fmt.Errorf("invalid listen address %q: %w", cfg.Listen, err)
		}
	}
	if cfg.AdvertiseHost != "" {
		ip := net.ParseIP(cfg.AdvertiseHost)
		if ip == nil || ip.To4() == nil || ip.IsUnspecified() {
			return fmt.Errorf("invalid advertiseHost %q: must be a concrete IPv4 address", cfg.AdvertiseHost)
		}
	}
	if cfg.RelayURL != "" {
		if err := validateRelayURL(cfg.RelayURL); err != nil {
			return err
		}
	}
	if cfg.PermissionMode != "" && !validPermissionModes[cfg.PermissionMode] {
		return fmt.Errorf("invalid permissionMode %q: must be default|acceptEdits|plan|bypassPermissions", cfg.PermissionMode)
	}
	if cfg.MaxTurns < 0 {
		return errors.New("maxTurns must be non-negative")
	}
	return nil
}

func validateRelayURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "ws" && parsed.Scheme != "wss") || parsed.Host == "" || parsed.User != nil || parsed.Fragment != "" {
		return fmt.Errorf("invalid relayUrl %q: must be a ws:// or wss:// URL", raw)
	}
	return nil
}

func (c pcConfig) effectiveListen() string {
	if strings.TrimSpace(c.Listen) != "" {
		return strings.TrimSpace(c.Listen)
	}
	return defaultPCListenAddr
}

func runConfig(args []string, output, errOut io.Writer) int {
	if len(args) == 0 || args[0] == "show" {
		path, err := defaultPCConfigPath()
		if err != nil {
			fmt.Fprintln(errOut, err)
			return 1
		}
		cfg, err := loadPCConfig(path)
		if err != nil {
			fmt.Fprintln(errOut, err)
			return 1
		}
		if cfg.Listen == "" {
			cfg.Listen = defaultPCListenAddr
		}
		data, err := json.MarshalIndent(cfg, "", "  ")
		if err != nil {
			fmt.Fprintln(errOut, err)
			return 1
		}
		fmt.Fprintln(output, string(data))
		return 0
	}
	switch args[0] {
	case "path":
		path, err := defaultPCConfigPath()
		if err != nil {
			fmt.Fprintln(errOut, err)
			return 1
		}
		fmt.Fprintln(output, path)
		return 0
	case "init":
		path, err := defaultPCConfigPath()
		if err != nil {
			fmt.Fprintln(errOut, err)
			return 1
		}
		if _, err := os.Stat(path); err == nil {
			fmt.Fprintf(output, "配置文件已存在: %s\n", path)
			return 0
		}
		if err := savePCConfig(path, pcConfig{Listen: defaultPCListenAddr}); err != nil {
			fmt.Fprintln(errOut, err)
			return 1
		}
		fmt.Fprintf(output, "已创建配置文件: %s\n", path)
		return 0
	case "set":
		if len(args) != 3 {
			fmt.Fprintln(errOut, "用法: remote-cli config set <listen|advertiseHost|relayUrl|permissionMode|model|maxTurns> <value>")
			return 2
		}
		path, err := defaultPCConfigPath()
		if err != nil {
			fmt.Fprintln(errOut, err)
			return 1
		}
		cfg, err := loadPCConfig(path)
		if err != nil {
			fmt.Fprintln(errOut, err)
			return 1
		}
		key, val := args[1], strings.TrimSpace(args[2])
		switch key {
		case "listen":
			cfg.Listen = val
		case "advertiseHost", "advertise-host":
			cfg.AdvertiseHost = val
		case "relayUrl", "relay-url", "relay":
			cfg.RelayURL = val
		case "permissionMode", "permission-mode":
			cfg.PermissionMode = val
		case "model":
			cfg.Model = val
		case "maxTurns", "max-turns":
			if val == "" || val == "0" {
				cfg.MaxTurns = 0
			} else {
				n, err := strconv.Atoi(val)
				if err != nil || n < 0 {
					fmt.Fprintln(errOut, "maxTurns 必须为非负整数")
					return 2
				}
				cfg.MaxTurns = n
			}
		default:
			fmt.Fprintf(errOut, "未知配置项 %q（可选: listen, advertiseHost, relayUrl, permissionMode, model, maxTurns）\n", key)
			return 2
		}
		if err := savePCConfig(path, cfg); err != nil {
			fmt.Fprintln(errOut, err)
			return 1
		}
		fmt.Fprintf(output, "已更新 %s = %q (%s)\n", key, val, path)
		return 0
	default:
		fmt.Fprintln(errOut, "用法: remote-cli config [show|path|init|set <key> <value>]")
		return 2
	}
}
