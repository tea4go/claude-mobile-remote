package main

import (
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
)

const (
	launchdLabel    = "com.claude-mobile-remote.daemon"
	systemdUnitName = "claude-mobile-remote.service"
	windowsTaskName = "ClaudeMobileRemote"
)

type pcServiceSpec struct {
	Executable string
	Args       []string
	LogPath    string
	PathEnv    string
	ConfigDir  string
}

type serviceCommandRunner func(ctx context.Context, name string, args ...string) ([]byte, error)

func defaultServiceRunner(ctx context.Context, name string, args ...string) ([]byte, error) {
	return exec.CommandContext(ctx, name, args...).CombinedOutput()
}

func runService(ctx context.Context, args []string, output, errOut io.Writer) int {
	if len(args) == 0 || args[0] == "status" {
		return runServiceStatus(ctx, output, errOut)
	}
	switch args[0] {
	case "install":
		return runServiceInstall(ctx, args[1:], output, errOut, defaultServiceRunner)
	case "uninstall":
		return runServiceUninstall(ctx, args[1:], output, errOut, defaultServiceRunner)
	case "help", "-h", "--help":
		printServiceHelp(output)
		return 0
	default:
		fmt.Fprintf(errOut, "未知 service 子命令 %q\n", args[0])
		printServiceHelp(errOut)
		return 2
	}
}

func printServiceHelp(w io.Writer) {
	fmt.Fprint(w, `用法: remote-cli service <install|uninstall|status> [flags]

子命令:
  install     注册为系统级开机自启后台服务（macOS launchd / Linux systemd --user / Windows 计划任务）
  uninstall   卸载并停止系统级后台服务
  status      查看系统服务注册状态与实时运行状态

示例:
  remote-cli service install
  remote-cli service install --listen 0.0.0.0:8766 --advertise-host 10.0.0.2
  remote-cli service status
  remote-cli service uninstall
`)
}

func serviceDefinitionPath(goos string) (string, error) {
	if override := strings.TrimSpace(os.Getenv("CMR_SERVICE_DIR")); override != "" {
		switch goos {
		case "darwin":
			return filepath.Join(override, launchdLabel+".plist"), nil
		case "linux":
			return filepath.Join(override, systemdUnitName), nil
		default:
			return filepath.Join(override, windowsTaskName+".cmd"), nil
		}
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	switch goos {
	case "darwin":
		return filepath.Join(home, "Library", "LaunchAgents", launchdLabel+".plist"), nil
	case "linux":
		return filepath.Join(home, ".config", "systemd", "user", systemdUnitName), nil
	case "windows":
		dir, err := pcStateDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(dir, windowsTaskName+".cmd"), nil
	default:
		return "", fmt.Errorf("当前操作系统 %s 暂不支持系统服务注册", goos)
	}
}

func runServiceInstall(ctx context.Context, args []string, output, errOut io.Writer, runner serviceCommandRunner) int {
	flags := flag.NewFlagSet("remote-cli service install", flag.ContinueOnError)
	flags.SetOutput(errOut)
	listen := flags.String("listen", "", "WebSocket 监听地址")
	host := flags.String("advertise-host", "", "手机可达的本机 LAN 或 VPN IPv4 地址")
	relayURL := flags.String("relay", "", "预留：Relay 公网转发地址 (ws:// 或 wss://)")
	configPath := flags.String("config", "", "配置文件路径")
	permissionMode := flags.String("permission-mode", "", "默认 Claude 权限模式")
	model := flags.String("model", "", "默认 Claude 模型")
	maxTurns := flags.Int("max-turns", 0, "默认单次连接最大 Turn 数")
	apply := flags.Bool("apply", true, "写入服务定义后立即加载并启动")
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	if flags.NArg() != 0 {
		fmt.Fprintln(errOut, "service install 不接受位置参数")
		return 2
	}

	opts, err := resolvePCRunOptions(*configPath, *listen, *host, *relayURL, *permissionMode, *model, *maxTurns, isFlagSet(flags, "max-turns"))
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 2
	}
	if opts.relayURL != "" {
		fmt.Fprintln(errOut, errRelayNotImplemented)
		return 1
	}

	exe, err := os.Executable()
	if err != nil {
		fmt.Fprintf(errOut, "无法定位当前可执行文件: %v\n", err)
		return 1
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	logPath, err := defaultPCLogPath()
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	if err := os.MkdirAll(filepath.Dir(logPath), 0700); err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}

	childArgs := []string{"serve", "--daemon-child", "--no-qr"}
	if *configPath != "" {
		childArgs = append(childArgs, "--config", *configPath)
	}
	if *listen != "" {
		childArgs = append(childArgs, "--listen", *listen)
	}
	if *host != "" {
		childArgs = append(childArgs, "--advertise-host", *host)
	}
	if *permissionMode != "" {
		childArgs = append(childArgs, "--permission-mode", *permissionMode)
	}
	if *model != "" {
		childArgs = append(childArgs, "--model", *model)
	}
	if isFlagSet(flags, "max-turns") {
		childArgs = append(childArgs, "--max-turns", strconv.Itoa(*maxTurns))
	}

	spec := pcServiceSpec{
		Executable: exe,
		Args:       childArgs,
		LogPath:    logPath,
		PathEnv:    os.Getenv("PATH"),
		ConfigDir:  strings.TrimSpace(os.Getenv("CMR_CONFIG_DIR")),
	}
	defPath, err := serviceDefinitionPath(runtime.GOOS)
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	if err := os.MkdirAll(filepath.Dir(defPath), 0755); err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}

	var content string
	switch runtime.GOOS {
	case "darwin":
		content = renderLaunchdPlist(spec)
	case "linux":
		content = renderSystemdUnit(spec)
	case "windows":
		content = renderWindowsWrapper(spec)
	default:
		fmt.Fprintf(errOut, "不支持的操作系统: %s\n", runtime.GOOS)
		return 1
	}
	if err := os.WriteFile(defPath, []byte(content), 0644); err != nil {
		fmt.Fprintf(errOut, "写入服务定义失败: %v\n", err)
		return 1
	}
	fmt.Fprintf(output, "已写入系统服务定义: %s\n", defPath)

	if !*apply {
		return 0
	}
	if err := applyOSService(ctx, runtime.GOOS, defPath, runner); err != nil {
		fmt.Fprintf(errOut, "加载系统服务失败: %v\n", err)
		return 1
	}
	fmt.Fprintln(output, "系统服务已注册并启动，开机将自动运行。执行 `remote-cli pair` 获取配对二维码。")
	return 0
}

func runServiceUninstall(ctx context.Context, args []string, output, errOut io.Writer, runner serviceCommandRunner) int {
	flags := flag.NewFlagSet("remote-cli service uninstall", flag.ContinueOnError)
	flags.SetOutput(errOut)
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	defPath, err := serviceDefinitionPath(runtime.GOOS)
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	_ = unloadOSService(ctx, runtime.GOOS, defPath, runner)
	if err := os.Remove(defPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		fmt.Fprintf(errOut, "移除服务定义失败: %v\n", err)
		return 1
	}
	fmt.Fprintf(output, "已卸载系统服务并清理 %s\n", defPath)
	return 0
}

func runServiceStatus(ctx context.Context, output, errOut io.Writer) int {
	defPath, err := serviceDefinitionPath(runtime.GOOS)
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	if _, err := os.Stat(defPath); err == nil {
		fmt.Fprintf(output, "系统服务: 已注册 (%s)\n", defPath)
	} else {
		fmt.Fprintf(output, "系统服务: 未注册（可执行 `remote-cli service install` 注册开机自启）\n")
	}
	return runStatus(ctx, nil, output, errOut)
}

func applyOSService(ctx context.Context, goos, defPath string, runner serviceCommandRunner) error {
	switch goos {
	case "darwin":
		domain := fmt.Sprintf("gui/%d", os.Getuid())
		_, _ = runner(ctx, "launchctl", "bootout", domain, defPath)
		if out, err := runner(ctx, "launchctl", "bootstrap", domain, defPath); err != nil {
			return fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
		}
		_, _ = runner(ctx, "launchctl", "kickstart", "-k", domain+"/"+launchdLabel)
		return nil
	case "linux":
		if out, err := runner(ctx, "systemctl", "--user", "daemon-reload"); err != nil {
			return fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
		}
		if out, err := runner(ctx, "systemctl", "--user", "enable", "--now", systemdUnitName); err != nil {
			return fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
		}
		return nil
	case "windows":
		if out, err := runner(ctx, "schtasks", "/Create", "/F", "/SC", "ONLOGON", "/TN", windowsTaskName, "/TR", defPath); err != nil {
			return fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
		}
		_, _ = runner(ctx, "schtasks", "/Run", "/TN", windowsTaskName)
		return nil
	default:
		return fmt.Errorf("unsupported OS: %s", goos)
	}
}

func unloadOSService(ctx context.Context, goos, defPath string, runner serviceCommandRunner) error {
	switch goos {
	case "darwin":
		domain := fmt.Sprintf("gui/%d", os.Getuid())
		_, err := runner(ctx, "launchctl", "bootout", domain, defPath)
		return err
	case "linux":
		_, _ = runner(ctx, "systemctl", "--user", "disable", "--now", systemdUnitName)
		_, err := runner(ctx, "systemctl", "--user", "daemon-reload")
		return err
	case "windows":
		_, _ = runner(ctx, "schtasks", "/End", "/TN", windowsTaskName)
		_, err := runner(ctx, "schtasks", "/Delete", "/F", "/TN", windowsTaskName)
		return err
	default:
		return nil
	}
}

func xmlEscapeText(value string) string {
	var buf bytes.Buffer
	_ = xml.EscapeText(&buf, []byte(value))
	return buf.String()
}

func renderLaunchdPlist(spec pcServiceSpec) string {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	b.WriteString(`<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">` + "\n")
	b.WriteString(`<plist version="1.0">` + "\n<dict>\n")
	b.WriteString("  <key>Label</key>\n  <string>" + xmlEscapeText(launchdLabel) + "</string>\n")
	b.WriteString("  <key>ProgramArguments</key>\n  <array>\n")
	b.WriteString("    <string>" + xmlEscapeText(spec.Executable) + "</string>\n")
	for _, arg := range spec.Args {
		b.WriteString("    <string>" + xmlEscapeText(arg) + "</string>\n")
	}
	b.WriteString("  </array>\n")
	b.WriteString("  <key>RunAtLoad</key>\n  <true/>\n")
	b.WriteString("  <key>KeepAlive</key>\n  <dict>\n    <key>SuccessfulExit</key>\n    <false/>\n  </dict>\n")
	if spec.LogPath != "" {
		b.WriteString("  <key>StandardOutPath</key>\n  <string>" + xmlEscapeText(spec.LogPath) + "</string>\n")
		b.WriteString("  <key>StandardErrorPath</key>\n  <string>" + xmlEscapeText(spec.LogPath) + "</string>\n")
	}
	if spec.PathEnv != "" || spec.ConfigDir != "" {
		b.WriteString("  <key>EnvironmentVariables</key>\n  <dict>\n")
		if spec.PathEnv != "" {
			b.WriteString("    <key>PATH</key>\n    <string>" + xmlEscapeText(spec.PathEnv) + "</string>\n")
		}
		if spec.ConfigDir != "" {
			b.WriteString("    <key>CMR_CONFIG_DIR</key>\n    <string>" + xmlEscapeText(spec.ConfigDir) + "</string>\n")
		}
		b.WriteString("  </dict>\n")
	}
	b.WriteString("</dict>\n</plist>\n")
	return b.String()
}

func renderSystemdUnit(spec pcServiceSpec) string {
	var b strings.Builder
	b.WriteString("[Unit]\n")
	b.WriteString("Description=Claude Mobile Remote PC Daemon\n")
	b.WriteString("After=network-online.target\n\n")
	b.WriteString("[Service]\n")
	b.WriteString("Type=simple\n")
	parts := make([]string, 0, 1+len(spec.Args))
	parts = append(parts, systemdQuote(spec.Executable))
	for _, arg := range spec.Args {
		parts = append(parts, systemdQuote(arg))
	}
	b.WriteString("ExecStart=" + strings.Join(parts, " ") + "\n")
	if spec.PathEnv != "" {
		b.WriteString("Environment=" + systemdQuote("PATH="+spec.PathEnv) + "\n")
	}
	if spec.ConfigDir != "" {
		b.WriteString("Environment=" + systemdQuote("CMR_CONFIG_DIR="+spec.ConfigDir) + "\n")
	}
	b.WriteString("Restart=on-failure\n")
	b.WriteString("RestartSec=3\n\n")
	b.WriteString("[Install]\n")
	b.WriteString("WantedBy=default.target\n")
	return b.String()
}

func systemdQuote(value string) string {
	return strconv.Quote(value)
}

func renderWindowsWrapper(spec pcServiceSpec) string {
	var b strings.Builder
	b.WriteString("@echo off\r\n")
	if spec.ConfigDir != "" {
		b.WriteString("set \"CMR_CONFIG_DIR=" + spec.ConfigDir + "\"\r\n")
	}
	parts := make([]string, 0, 1+len(spec.Args))
	parts = append(parts, `"`+spec.Executable+`"`)
	for _, arg := range spec.Args {
		parts = append(parts, `"`+arg+`"`)
	}
	b.WriteString(strings.Join(parts, " ") + " >> \"" + spec.LogPath + "\" 2>&1\r\n")
	return b.String()
}
