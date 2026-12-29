package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"time"

	"github.com/tea4go/claude-mobile-remote/pcremote"
)

var errRelayNotImplemented = errors.New("relay 公网转发接口已预留，当前版本仅支持 LAN/VPN 直连，请先留空 --relay / relayUrl")

// pcTransport abstracts how a PC remote service exposes itself to mobile
// clients. Today only directPCTransport (LAN/VPN TCP listener) is active;
// future public/self-hosted E2EE relay support plugs in here without changing
// session hosting, pairing, or CLI lifecycle commands.
type pcTransport interface {
	ListenAddr() string
	Endpoint() string
	Serve(ctx context.Context, service *pcremote.Service) error
	Close() error
}

type directPCTransport struct {
	ln       net.Listener
	endpoint string
}

func openPCTransport(opts pcRunOptions) (pcTransport, error) {
	if opts.relayURL != "" {
		return nil, fmt.Errorf("%w (configured relay=%s)", errRelayNotImplemented, opts.relayURL)
	}
	ln, err := net.Listen("tcp4", opts.listen)
	if err != nil {
		return nil, err
	}
	port := strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)
	endpoint := "ws://" + net.JoinHostPort(opts.advertiseHost, port) + "/pc"
	return &directPCTransport{ln: ln, endpoint: endpoint}, nil
}

func (t *directPCTransport) ListenAddr() string {
	return t.ln.Addr().String()
}

func (t *directPCTransport) Endpoint() string {
	return t.endpoint
}

func (t *directPCTransport) Serve(ctx context.Context, service *pcremote.Service) error {
	mux := http.NewServeMux()
	mux.Handle("/pc", service)
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	defer srv.Close()
	done := make(chan error, 1)
	go func() { done <- srv.Serve(t.ln) }()
	select {
	case <-ctx.Done():
		return nil
	case err := <-done:
		return err
	}
}

func (t *directPCTransport) Close() error {
	return t.ln.Close()
}
