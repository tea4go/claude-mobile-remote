package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/skip2/go-qrcode"
	"github.com/tea4go/claude-mobile-remote/hostinfo"
	"github.com/tea4go/claude-mobile-remote/internal/session"
	"github.com/tea4go/claude-mobile-remote/pcremote"
)

func runPC(ctx context.Context, args []string, input io.Reader, output, errOut io.Writer) int {
	flags := flag.NewFlagSet("claude-mobile-remote pc", flag.ContinueOnError)
	flags.SetOutput(errOut)
	host := flags.String("advertise-host", "", "手机可达的本机 LAN 或 VPN IPv4 地址")
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		return 0
	} else if err != nil {
		return 2
	}
	if flags.NArg() != 0 {
		fmt.Fprintln(errOut, "pc 仅接受 --advertise-host 参数")
		return 2
	}
	var err error
	if *host == "" {
		*host, err = hostinfo.AdvertiseIPv4()
	}
	if err != nil || net.ParseIP(*host).To4() == nil || net.ParseIP(*host).IsUnspecified() {
		fmt.Fprintln(errOut, "请用 --advertise-host 指定手机可达的本机 IPv4 地址")
		return 2
	}
	// A fixed wildcard listener also prevents concurrent CLI owners of the device store.
	ln, err := net.Listen("tcp4", "0.0.0.0:8766")
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	defer ln.Close()
	dir, err := os.UserConfigDir()
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	id, err := defaultPCID()
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	sessionCtx, cancelSessions := context.WithCancel(ctx)
	sessions := &pcSessions{ctx: sessionCtx, build: buildHost, active: make(map[string]*session.Controller)}
	defer sessions.Close()
	defer cancelSessions()
	store, err := pcremote.DefaultDeviceStorePath()
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	// Keep grants from older CLI versions and share them with a desktop host
	// exposing the same PC identity.
	_ = pcremote.MigrateDeviceGrants(id, store, filepath.Join(dir, "claude-mobile-remote", "pc-devices.json"))
	service, err := pcremote.NewServiceWithCreator(id, store, sessions)
	if err == nil {
		err = servePC(ctx, ln, service, "ws://"+net.JoinHostPort(*host, "8766")+"/pc", input, output)
	}
	if err != nil {
		fmt.Fprintln(errOut, err)
		return 1
	}
	return 0
}

func showPCInvitation(s *pcremote.Service, endpoint string, output io.Writer) error {
	inv, err := s.IssueInvitation(endpoint)
	if err != nil {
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
	_, err = fmt.Fprintf(output, "PC 地址 %s\n配对码 %s （有效至 %s）\n%s\n", endpoint, inv.Code, inv.ExpiresAt.Format("15:04:05"), qr.ToSmallString(false))
	return err
}

func servePC(ctx context.Context, ln net.Listener, s *pcremote.Service, endpoint string, input io.Reader, output io.Writer) error {
	mux := http.NewServeMux()
	mux.Handle("/pc", s)
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	defer srv.Close()
	defer s.Close()
	done := make(chan error, 1)
	go func() { done <- srv.Serve(ln) }()
	if err := showPCInvitation(s, endpoint, output); err != nil {
		return err
	}
	fmt.Fprintln(output, "命令：pair 换码，devices 查看设备，revoke <设备ID> 撤销，quit 退出")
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
				if err := showPCInvitation(s, endpoint, output); err != nil {
					return err
				}
			case len(fields) == 1 && fields[0] == "devices":
				fmt.Fprintln(output, "已配对设备", s.DeviceIDs())
			case len(fields) == 2 && fields[0] == "revoke":
				if err := s.Revoke(fields[1]); err != nil {
					fmt.Fprintln(output, "撤销失败", err)
				} else {
					fmt.Fprintln(output, "该设备已无授权")
				}
			default:
				fmt.Fprintln(output, "可用命令：pair、devices、revoke <设备ID>、quit")
			}
		}
	}
}
