package pcremote

import (
	"fmt"
	"net"
	"net/http"
	"strconv"
	"time"
)

// Listener owns a dedicated LAN/VPN endpoint and its device connections.
type Listener struct {
	*Service
	server   *http.Server
	endpoint string
}

func Listen(address, advertiseHost, pcID, store string) (*Listener, error) {
	return ListenWithCreator(address, advertiseHost, pcID, store, nil)
}

// ListenWithCreator enables session creation using the supplied host manager.
func ListenWithCreator(address, advertiseHost, pcID, store string, creator SessionCreator) (*Listener, error) {
	ip := net.ParseIP(advertiseHost)
	if ip == nil || ip.IsUnspecified() {
		return nil, fmt.Errorf("advertise host must be a concrete IP address")
	}
	ln, err := net.Listen("tcp", address)
	if err != nil {
		return nil, err
	}
	service, err := NewServiceWithCreator(pcID, store, creator)
	if err != nil {
		ln.Close()
		return nil, err
	}
	endpoint := "ws://" + net.JoinHostPort(ip.String(), strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)) + "/pc"
	mux := http.NewServeMux()
	mux.Handle("/pc", service)
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go server.Serve(ln)
	return &Listener{service, server, endpoint}, nil
}

func (l *Listener) Pairing() (Invitation, error) { return l.IssueInvitation(l.endpoint) }

// CurrentPairing reuses a usable invitation and replaces expired or consumed codes.
func (l *Listener) CurrentPairing() (Invitation, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	code, expiry := l.code, l.expires
	if l.closed || l.attempts == 0 || !time.Now().Before(l.expires) {
		var err error
		code, expiry, err = l.issuePairCodeLocked()
		if err != nil {
			return Invitation{}, err
		}
	}
	return Invitation{1, "pc", l.pcID, l.endpoint, code, expiry}, nil
}

func (l *Listener) Close() error {
	l.Service.Close()
	return l.server.Close()
}
