package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/skip2/go-qrcode"
	"github.com/tea4go/claude-mobile-remote/hostinfo"
	"github.com/tea4go/claude-mobile-remote/pcremote"
)

func printCLIHelp(output io.Writer) {
	fmt.Fprint(output, `remote-cli — Claude Code 远程服务命令行工具

用法:
  remote-cli <command> [flags]

核心服务命令:
  serve       前台启动 PC 级远程服务（兼容旧命令 pc）
  start       后台常驻启动 PC 级远程服务
  stop        停止后台运行的 PC 服务
  restart     重启后台 PC 服务
  service     注册/卸载开机自启系统服务（install / uninstall / status）
  status      查看服务运行态、在线设备与活跃会话
  pair        向运行中的服务申请新的配对二维码与 8 位配对码
  sessions    查看本机 Claude 会话目录与实时状态
  logs        查看后台服务日志（支持 -n / -f）
  doctor      诊断 Claude CLI、网络、端口与本机配置环境
  config      管理默认配置文件（show / path / init / set）
  version     打印版本号
  help        显示本帮助信息

示例:
  remote-cli service install
  remote-cli pair
  remote-cli start
  remote-cli status
  remote-cli serve --listen 0.0.0.0:8766 --advertise-host 10.0.0.2
  remote-cli doctor

兼容旧版单会话模式:
  remote-cli --profile local|device|emulator [--cwd <dir>] [--resume <uuid>]
`)
}

func runStart(ctx context.Context, args []string, output, errOut io.Writer) int {
	flags := flag.NewFlagSet("remote-cli start", flag.ContinueOnError)
	flags.SetOutput(errOut)
	listen := flags.String("listen", "", "WebSocket 监听地址（默认读取配置或 0.0.0.0:8766）")
	host := flags.String("advertise-host", "", "手机可达的本机 LAN 或 VPN IPv4 地址")
	relayURL := flags.String("relay", "", "预留：Relay 公网转发地址 (ws:// 或 wss://)")
	configPath := flags.String("config", "", "配置文件路径")
	permissionMode := flags.String("permission-mode", "", "默认 Claude 权限模式")
	model := flags.String("model", "", "默认 Claude 模型")
	maxTurns := flags.Int("max-turns", 0, "默认单次连接最大 Turn 数")
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	if flags.NArg() != 0 {
		fmt.Fprintln(errOut, "start 不接受位置参数")
		return 2
	}

	if _, status, running := queryRunningPCStatus(ctx); running {
		fmt.Fprintf(output, "服务已在运行中（PID %d，地址 %s）\n", status.PID, status.Endpoint)
		return 0
	}

	// Validate config & arguments before spawning background process.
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
	logPath, err := defaultPCLogPath()
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	if err := os.MkdirAll(filepath.Dir(logPath), 0700); err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	defer logFile.Close()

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

	cmd := exec.Command(exe, childArgs...)
	cmd.Stdin = nil
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	configureDetachedProcess(cmd)
	if err := cmd.Start(); err != nil {
		fmt.Fprintf(errOut, "后台启动失败: %v\n", err)
		return 1
	}
	childPID := cmd.Process.Pid
	_ = cmd.Process.Release()

	deadline := time.Now().Add(6 * time.Second)
	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			return 1
		}
		if state, status, running := queryRunningPCStatus(ctx); running && state.PID == childPID {
			fmt.Fprintf(output, "PC 远程服务已在后台启动（PID %d）\nPC 地址: %s\n日志文件: %s\n执行 `remote-cli pair` 生成配对二维码，执行 `remote-cli status` 查看状态\n",
				status.PID, status.Endpoint, logPath)
			return 0
		}
		if !processAlive(childPID) {
			break
		}
		time.Sleep(150 * time.Millisecond)
	}
	fmt.Fprintf(errOut, "后台服务未能正常就绪，请执行 `remote-cli logs` 查看日志（%s）\n", logPath)
	return 1
}

func runStop(ctx context.Context, args []string, output, errOut io.Writer) int {
	flags := flag.NewFlagSet("remote-cli stop", flag.ContinueOnError)
	flags.SetOutput(errOut)
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	state, status, running := queryRunningPCStatus(ctx)
	if !running {
		if state.PID > 0 && processAlive(state.PID) {
			_ = signalProcessTerm(state.PID)
		}
		if path, err := defaultPCRuntimePath(); err == nil {
			_ = os.Remove(path)
		}
		fmt.Fprintln(output, "服务未在运行")
		return 0
	}
	if err := controlRequest(ctx, state, http.MethodPost, "/stop", nil); err != nil {
		_ = signalProcessTerm(status.PID)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if !processAlive(status.PID) {
			fmt.Fprintf(output, "已停止 PC 远程服务（PID %d）\n", status.PID)
			return 0
		}
		if _, _, stillRunning := queryRunningPCStatus(ctx); !stillRunning {
			fmt.Fprintf(output, "已停止 PC 远程服务（PID %d）\n", status.PID)
			return 0
		}
		time.Sleep(120 * time.Millisecond)
	}
	_ = signalProcessTerm(status.PID)
	fmt.Fprintf(output, "已发送停止信号给服务（PID %d）\n", status.PID)
	return 0
}

func runRestart(ctx context.Context, args []string, output, errOut io.Writer) int {
	if _, _, running := queryRunningPCStatus(ctx); running {
		if code := runStop(ctx, nil, output, errOut); code != 0 {
			return code
		}
	}
	return runStart(ctx, args, output, errOut)
}

func runStatus(ctx context.Context, args []string, output, errOut io.Writer) int {
	flags := flag.NewFlagSet("remote-cli status", flag.ContinueOnError)
	flags.SetOutput(errOut)
	asJSON := flags.Bool("json", false, "以 JSON 格式输出")
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	_, status, running := queryRunningPCStatus(ctx)
	if !running {
		if *asJSON {
			_ = json.NewEncoder(output).Encode(map[string]any{"running": false})
			return 0
		}
		fmt.Fprintln(output, "状态: 未运行（执行 `remote-cli start` 或 `remote-cli serve` 启动）")
		return 0
	}
	if *asJSON {
		enc := json.NewEncoder(output)
		enc.SetIndent("", "  ")
		_ = enc.Encode(status)
		return 0
	}
	fmt.Fprintf(output, "状态: 运行中 (PID %d, 运行时长 %s)\n", status.PID, formatUptime(status.UptimeSeconds))
	fmt.Fprintf(output, "监听地址: %s\n", status.ListenAddr)
	fmt.Fprintf(output, "PC 地址: %s\n", status.Endpoint)
	fmt.Fprintf(output, "PC 标识: %s (%s)\n", status.PCID, status.PCName)
	fmt.Fprintf(output, "设备连接: 当前在线 %d 台，累计配对 %d 次\n", status.ActiveConnections, status.PairCount)
	for _, conn := range status.Connections {
		name := conn.Name
		if name == "" {
			name = "未命名设备"
		}
		platform := conn.Platform
		if platform == "" {
			platform = "unknown"
		}
		fmt.Fprintf(output, "  - %s (%s)\n", name, platform)
	}
	fmt.Fprintf(output, "活跃托管会话: %d 个\n", len(status.ActiveSessions))
	for _, s := range status.ActiveSessions {
		fmt.Fprintf(output, "  - %s [%s] %s\n", shortID(s.SessionID), s.Status, s.Directory)
	}
	if status.LogFile != "" {
		fmt.Fprintf(output, "日志文件: %s\n", status.LogFile)
	}
	return 0
}

func runPair(ctx context.Context, args []string, output, errOut io.Writer) int {
	flags := flag.NewFlagSet("remote-cli pair", flag.ContinueOnError)
	flags.SetOutput(errOut)
	noQR := flags.Bool("no-qr", false, "仅输出配对码与地址，不渲染二维码")
	asJSON := flags.Bool("json", false, "以 JSON 格式输出配对邀请")
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	state, _, running := queryRunningPCStatus(ctx)
	if !running {
		fmt.Fprintln(errOut, "服务未运行，请先执行 `remote-cli start` 或 `remote-cli serve`")
		return 1
	}
	var inv pcremote.Invitation
	if err := controlRequest(ctx, state, http.MethodPost, "/pair", &inv); err != nil {
		fmt.Fprintf(errOut, "申请配对码失败: %v\n", err)
		return 1
	}
	if *asJSON {
		enc := json.NewEncoder(output)
		enc.SetIndent("", "  ")
		_ = enc.Encode(inv)
		return 0
	}
	if err := renderPCInvitation(inv, !*noQR, output); err != nil {
		fmt.Fprintf(errOut, "输出配对码失败: %v\n", err)
		return 1
	}
	return 0
}

func renderPCInvitation(inv pcremote.Invitation, withQR bool, output io.Writer) error {
	if !withQR {
		_, err := fmt.Fprintf(output, "PC 地址 %s\n配对码 %s （有效至 %s）\n", inv.WSURL, inv.Code, inv.ExpiresAt.Local().Format("15:04:05"))
		return err
	}
	data, err := json.Marshal(inv)
	if err != nil {
		return err
	}
	qr, err := qrcode.New(string(data), qrcode.Medium)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(output, "PC 地址 %s\n配对码 %s （有效至 %s）\n%s\n", inv.WSURL, inv.Code, inv.ExpiresAt.Local().Format("15:04:05"), qr.ToSmallString(false))
	return err
}

func runSessions(ctx context.Context, args []string, output, errOut io.Writer) int {
	flags := flag.NewFlagSet("remote-cli sessions", flag.ContinueOnError)
	flags.SetOutput(errOut)
	dirFilter := flags.String("dir", "", "仅显示指定目录的会话")
	asJSON := flags.Bool("json", false, "以 JSON 格式输出")
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	catalog, err := pcremote.ReadCatalog(nil)
	if err != nil {
		fmt.Fprintf(errOut, "读取会话目录失败: %v\n", err)
		return 1
	}
	liveStatuses := make(map[string]string)
	if _, status, running := queryRunningPCStatus(ctx); running {
		for _, item := range status.ActiveSessions {
			liveStatuses[item.SessionID] = item.Status
		}
	}
	if *dirFilter != "" {
		abs, err := filepath.Abs(*dirFilter)
		if err == nil {
			*dirFilter = abs
		}
		filtered := catalog.Directories[:0]
		for _, d := range catalog.Directories {
			if d.Path == *dirFilter {
				filtered = append(filtered, d)
			}
		}
		catalog.Directories = filtered
	}
	for i := range catalog.Directories {
		for j := range catalog.Directories[i].Sessions {
			id := catalog.Directories[i].Sessions[j].SessionID
			if st, ok := liveStatuses[id]; ok && (st == "processing" || st == "needCheck") {
				catalog.Directories[i].Sessions[j].Status = st
			}
		}
	}
	if *asJSON {
		enc := json.NewEncoder(output)
		enc.SetIndent("", "  ")
		_ = enc.Encode(catalog)
		return 0
	}
	if len(catalog.Directories) == 0 {
		fmt.Fprintln(output, "未发现 Claude 会话")
		return 0
	}
	for _, dir := range catalog.Directories {
		fmt.Fprintf(output, "%s (%d)\n", dir.Path, len(dir.Sessions))
		for _, s := range dir.Sessions {
			status := s.Status
			if status == "" {
				status = "idle"
			}
			ts := "-"
			if s.LastModified > 0 {
				ts = time.UnixMilli(s.LastModified).Local().Format("01-02 15:04")
			}
			title := strings.TrimSpace(s.Title)
			if title == "" {
				title = "(无标题)"
			}
			fmt.Fprintf(output, "  %s  %-11s  %s  %s\n", shortID(s.SessionID), status, ts, title)
		}
	}
	return 0
}

func runLogs(ctx context.Context, args []string, output, errOut io.Writer) int {
	flags := flag.NewFlagSet("remote-cli logs", flag.ContinueOnError)
	flags.SetOutput(errOut)
	linesCount := flags.Int("n", 100, "显示末尾行数")
	follow := flags.Bool("f", false, "持续跟踪新日志")
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	logPath, err := defaultPCLogPath()
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	file, err := os.Open(logPath)
	if errors.Is(err, os.ErrNotExist) {
		fmt.Fprintf(output, "暂无日志文件（%s）\n", logPath)
		return 0
	}
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	defer file.Close()

	var ring []string
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		ring = append(ring, scanner.Text())
		if *linesCount > 0 && len(ring) > *linesCount {
			ring = ring[len(ring)-*linesCount:]
		}
	}
	for _, line := range ring {
		fmt.Fprintln(output, line)
	}
	if !*follow {
		return 0
	}
	reader := bufio.NewReader(file)
	for {
		line, err := reader.ReadString('\n')
		if len(line) > 0 {
			fmt.Fprint(output, line)
		}
		if err == nil {
			continue
		}
		if !errors.Is(err, io.EOF) {
			fmt.Fprintln(errOut, err)
			return 1
		}
		select {
		case <-ctx.Done():
			return 0
		case <-time.After(250 * time.Millisecond):
		}
	}
}

func runDoctor(ctx context.Context, args []string, output, errOut io.Writer) int {
	flags := flag.NewFlagSet("remote-cli doctor", flag.ContinueOnError)
	flags.SetOutput(errOut)
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}

	failures := 0
	ok := func(name, detail string) {
		fmt.Fprintf(output, "[OK]   %-16s %s\n", name, detail)
	}
	warn := func(name, detail string) {
		fmt.Fprintf(output, "[WARN] %-16s %s\n", name, detail)
	}
	fail := func(name, detail string) {
		failures++
		fmt.Fprintf(output, "[FAIL] %-16s %s\n", name, detail)
	}

	// 1. Claude CLI
	if claudePath, err := exec.LookPath("claude"); err != nil {
		fail("claude CLI", "未在 PATH 中找到 `claude` 命令，请先安装 Claude Code CLI")
	} else {
		verCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
		out, verErr := exec.CommandContext(verCtx, claudePath, "--version").CombinedOutput()
		cancel()
		verText := strings.TrimSpace(string(out))
		if verErr != nil || verText == "" {
			ok("claude CLI", claudePath)
		} else {
			ok("claude CLI", fmt.Sprintf("%s (%s)", claudePath, strings.Split(verText, "\n")[0]))
		}
	}

	// 2. Claude session catalog
	if catalog, err := pcremote.ReadCatalog(nil); err != nil {
		warn("会话目录", fmt.Sprintf("读取失败: %v", err))
	} else {
		total := 0
		for _, d := range catalog.Directories {
			total += len(d.Sessions)
		}
		ok("会话目录", fmt.Sprintf("可读取 %d 个项目目录，%d 条最近会话", len(catalog.Directories), total))
	}

	// 3. Config file
	cfgPath, cfgErr := defaultPCConfigPath()
	var cfg pcConfig
	if cfgErr != nil {
		fail("配置文件", cfgErr.Error())
	} else if loaded, err := loadPCConfig(cfgPath); err != nil {
		fail("配置文件", fmt.Sprintf("%s 无效: %v", cfgPath, err))
	} else {
		cfg = loaded
		if _, err := os.Stat(cfgPath); errors.Is(err, os.ErrNotExist) {
			ok("配置文件", fmt.Sprintf("使用默认配置（可执行 `remote-cli config init` 生成 %s）", cfgPath))
		} else {
			ok("配置文件", cfgPath)
		}
	}

	// 4. Advertise IPv4
	if cfg.AdvertiseHost != "" {
		ok("网络地址", fmt.Sprintf("已配置 advertiseHost = %s", cfg.AdvertiseHost))
	} else if ip, err := hostinfo.AdvertiseIPv4(); err != nil {
		warn("网络地址", "未能自动检测 VPN/LAN IPv4，启动时请使用 --advertise-host 指定")
	} else {
		ok("网络地址", fmt.Sprintf("自动检测到 %s", ip))
	}

	// 5. Daemon / listen port
	listenAddr := cfg.effectiveListen()
	if _, status, running := queryRunningPCStatus(ctx); running {
		ok("服务与端口", fmt.Sprintf("服务运行中 (PID %d, %s, 在线设备 %d)", status.PID, status.Endpoint, status.ActiveConnections))
	} else {
		ln, err := net.Listen("tcp4", listenAddr)
		if err != nil {
			warn("服务与端口", fmt.Sprintf("监听地址 %s 当前被占用（%v）", listenAddr, err))
		} else {
			_ = ln.Close()
			ok("服务与端口", fmt.Sprintf("监听地址 %s 可用（服务当前未运行）", listenAddr))
		}
	}

	// 6. PC ID & pairing key
	if pcID, err := defaultPCID(); err != nil {
		fail("PC 身份", err.Error())
	} else {
		ok("PC 身份", fmt.Sprintf("%s (%s)", pcID, cliHostName()))
	}
	if keyPath, err := pcremote.DefaultPairingKeyPath(); err != nil {
		fail("配对密钥", err.Error())
	} else if info, err := os.Stat(keyPath); errors.Is(err, os.ErrNotExist) {
		ok("配对密钥", fmt.Sprintf("首次启动时将在 %s 自动生成", keyPath))
	} else if err != nil {
		fail("配对密钥", err.Error())
	} else {
		ok("配对密钥", fmt.Sprintf("%s (mode %04o)", keyPath, info.Mode().Perm()))
	}

	if failures > 0 {
		return 1
	}
	return 0
}

func formatUptime(seconds int64) string {
	if seconds < 0 {
		seconds = 0
	}
	d := time.Duration(seconds) * time.Second
	if d < time.Minute {
		return fmt.Sprintf("%ds", seconds)
	}
	if d < time.Hour {
		return fmt.Sprintf("%dm%ds", int(d.Minutes()), seconds%60)
	}
	hours := int(d.Hours())
	mins := int(d.Minutes()) % 60
	return fmt.Sprintf("%dh%dm", hours, mins)
}

func shortID(id string) string {
	if len(id) > 8 {
		return id[:8]
	}
	return id
}
