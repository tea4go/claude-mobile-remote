package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/tea4go/claude-mobile-remote/hostinfo"
	"github.com/tea4go/claude-mobile-remote/internal/session"
	"github.com/tea4go/claude-mobile-remote/pcremote"
)

type pcRunOptions struct {
	listen         string
	advertiseHost  string
	relayURL       string
	permissionMode string
	model          string
	maxTurns       int
}

func resolvePCRunOptions(configPath, listen, advertiseHost, relayURL, permissionMode, model string, maxTurns int, maxTurnsSet bool) (pcRunOptions, error) {
	cfg, err := loadPCConfig(configPath)
	if err != nil {
		return pcRunOptions{}, err
	}
	if listen != "" {
		cfg.Listen = listen
	}
	if advertiseHost != "" {
		cfg.AdvertiseHost = advertiseHost
	}
	if relayURL != "" {
		cfg.RelayURL = relayURL
	}
	if permissionMode != "" {
		cfg.PermissionMode = permissionMode
	}
	if model != "" {
		cfg.Model = model
	}
	if maxTurnsSet {
		cfg.MaxTurns = maxTurns
	}
	if err := validatePCConfig(cfg); err != nil {
		return pcRunOptions{}, err
	}
	host := cfg.AdvertiseHost
	if cfg.RelayURL == "" {
		if host == "" {
			host, err = hostinfo.AdvertiseIPv4()
		}
		if err != nil || net.ParseIP(host).To4() == nil || net.ParseIP(host).IsUnspecified() {
			return pcRunOptions{}, errors.New("请用 --advertise-host 指定手机可达的本机 IPv4 地址")
		}
	}
	return pcRunOptions{
		listen:         cfg.effectiveListen(),
		advertiseHost:  host,
		relayURL:       cfg.RelayURL,
		permissionMode: cfg.PermissionMode,
		model:          cfg.Model,
		maxTurns:       cfg.MaxTurns,
	}, nil
}

func runPC(ctx context.Context, args []string, input io.Reader, output, errOut io.Writer) int {
	flags := flag.NewFlagSet("remote-cli serve", flag.ContinueOnError)
	flags.SetOutput(errOut)
	listen := flags.String("listen", "", "WebSocket 监听地址（默认 0.0.0.0:8766）")
	host := flags.String("advertise-host", "", "手机可达的本机 LAN 或 VPN IPv4 地址")
	relayURL := flags.String("relay", "", "预留：Relay 公网转发地址 (ws:// 或 wss://)")
	configPath := flags.String("config", "", "配置文件路径")
	permissionMode := flags.String("permission-mode", "", "默认 Claude 权限模式: default|acceptEdits|plan|bypassPermissions")
	model := flags.String("model", "", "默认 Claude 模型")
	maxTurns := flags.Int("max-turns", 0, "默认单次连接最大 Turn 数")
	noQR := flags.Bool("no-qr", false, "仅打印配对码与地址，不渲染二维码")
	daemonChild := flags.Bool("daemon-child", false, "内部参数：以后台常驻模式运行（不读取标准输入）")
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	if flags.NArg() != 0 {
		fmt.Fprintln(errOut, "serve/pc 不接受位置参数")
		return 2
	}
	opts, err := resolvePCRunOptions(*configPath, *listen, *host, *relayURL, *permissionMode, *model, *maxTurns, isFlagSet(flags, "max-turns"))
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 2
	}
	transport, err := openPCTransport(opts)
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	defer transport.Close()
	id, err := defaultPCID()
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	runCtx, cancelRun := context.WithCancel(ctx)
	defer cancelRun()

	sessions := &pcSessions{
		ctx:            runCtx,
		build:          buildHost,
		permissionMode: opts.permissionMode,
		model:          opts.model,
		maxTurns:       opts.maxTurns,
		active:         make(map[string]*session.Controller),
	}
	defer sessions.Close()

	keyPath, err := pcremote.DefaultPairingKeyPath()
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	service, err := pcremote.NewServiceWithCreator(id, keyPath, sessions)
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	service.EnableNotifications(keyPath)
	sessions.notice = service.NotifyPC
	service.SetManualCodePresenter(func(code string, expires time.Time) {
		if !*daemonChild {
			fmt.Fprintf(output, "\n收到手机 IP 配对请求，6 位验证码: %s（有效至 %s）\n", code, expires.Local().Format("15:04:05"))
		} else {
			fmt.Fprintf(output, "[%s] manual pair code requested (expires %s)\n", time.Now().Format(time.RFC3339), expires.Local().Format("15:04:05"))
		}
	})
	service.SetManualCodePaired(func() {
		if !*daemonChild {
			fmt.Fprintln(output, "手机 IP 配对成功")
		} else {
			fmt.Fprintf(output, "[%s] manual IP pairing succeeded\n", time.Now().Format(time.RFC3339))
		}
	})

	endpoint := transport.Endpoint()

	logFile := ""
	if *daemonChild {
		logFile, _ = defaultPCLogPath()
	}
	control, controlErr := startPCControlServer(id, transport.ListenAddr(), endpoint, logFile, service, sessions, cancelRun)
	if controlErr == nil {
		defer control.Close()
	}

	if *daemonChild {
		err = servePCDaemonTransport(runCtx, transport, service, output)
	} else {
		direct, ok := transport.(*directPCTransport)
		if !ok {
			err = servePCDaemonTransport(runCtx, transport, service, output)
		} else {
			err = servePCWithOptions(runCtx, direct.ln, service, sessions, endpoint, !*noQR, input, output)
		}
	}
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		fmt.Fprintln(errOut, err)
		return 1
	}
	return 0
}

func showPCInvitation(s *pcremote.Service, endpoint string, output io.Writer) error {
	return showPCInvitationWithQR(s, endpoint, true, output)
}

func showPCInvitationWithQR(s *pcremote.Service, endpoint string, withQR bool, output io.Writer) error {
	inv, err := s.IssueInvitation(endpoint)
	if err != nil {
		return err
	}
	return renderPCInvitation(inv, withQR, output)
}

func servePCDaemonTransport(ctx context.Context, transport pcTransport, s *pcremote.Service, output io.Writer) error {
	defer s.Close()
	fmt.Fprintf(output, "[%s] remote-cli PC service listening on %s (endpoint %s)\n", time.Now().Format(time.RFC3339), transport.ListenAddr(), transport.Endpoint())
	err := transport.Serve(ctx, s)
	if ctx.Err() != nil {
		fmt.Fprintf(output, "[%s] remote-cli PC service stopping\n", time.Now().Format(time.RFC3339))
		return nil
	}
	return err
}

func servePC(ctx context.Context, ln net.Listener, s *pcremote.Service, endpoint string, input io.Reader, output io.Writer) error {
	return servePCWithOptions(ctx, ln, s, nil, endpoint, true, input, output)
}

func servePCWithOptions(ctx context.Context, ln net.Listener, s *pcremote.Service, sessions *pcSessions, endpoint string, withQR bool, input io.Reader, output io.Writer) error {
	mux := http.NewServeMux()
	mux.Handle("/pc", s)
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	defer srv.Close()
	defer s.Close()
	done := make(chan error, 1)
	go func() { done <- srv.Serve(ln) }()
	if err := showPCInvitationWithQR(s, endpoint, withQR, output); err != nil {
		return err
	}
	fmt.Fprintln(output, "命令：pair 换码，status 查看连接状态，sessions 查看活跃会话，quit 退出")
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer closeScannerInput(input)
	lines, _ := scanLines(ctx, input)
	for {
		select {
		case <-ctx.Done():
			return nil
		case err := <-done:
			return err
		case line, ok := <-lines:
			if !ok {
				return nil
			}
			if line.err != nil {
				return line.err
			}
			fields := strings.Fields(line.text)
			if len(fields) == 0 {
				continue
			}
			switch {
			case len(fields) == 1 && fields[0] == "quit":
				return nil
			case len(fields) == 1 && fields[0] == "pair":
				if err := showPCInvitationWithQR(s, endpoint, withQR, output); err != nil {
					return err
				}
			case len(fields) == 1 && fields[0] == "status":
				var names []string
				for _, conn := range s.OnlineConnections() {
					if conn.Name == "" && conn.Platform == "" {
						continue
					}
					label := conn.Name
					if label == "" {
						label = "未命名设备"
					}
					if conn.Platform != "" {
						label += "(" + conn.Platform + ")"
					}
					names = append(names, label)
				}
				if len(names) > 0 {
					fmt.Fprintf(output, "服务运行中，当前连接 %d 台设备（%s），累计配对 %d 次\n", s.ActiveConnections(), strings.Join(names, ", "), s.PairCount())
				} else {
					fmt.Fprintf(output, "服务运行中，当前连接 %d 台设备，累计配对 %d 次\n", s.ActiveConnections(), s.PairCount())
				}
			case len(fields) == 1 && fields[0] == "sessions":
				if sessions == nil {
					fmt.Fprintln(output, "当前无托管会话")
					continue
				}
				active := sessions.ActiveSessions()
				if len(active) == 0 {
					fmt.Fprintln(output, "当前无活跃托管会话")
					continue
				}
				for _, item := range active {
					fmt.Fprintf(output, "  %s  %-10s  %s\n", shortID(item.SessionID), item.Status, item.Directory)
				}
			case len(fields) == 1 && fields[0] == "help":
				fmt.Fprintln(output, "可用命令：pair（重新生成配对码）、status（查看连接状态）、sessions（查看活跃会话）、quit（退出）")
			default:
				fmt.Fprintln(output, "可用命令：pair、status、sessions、quit")
			}
		}
	}
}
