package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/tea4go/claude-mobile-remote/pcremote"
)

type pcRuntimeState struct {
	PID          int       `json:"pid"`
	PCID         string    `json:"pcId"`
	PCName       string    `json:"pcName,omitempty"`
	ListenAddr   string    `json:"listenAddr"`
	Endpoint     string    `json:"endpoint"`
	ControlAddr  string    `json:"controlAddr"`
	ControlToken string    `json:"controlToken"`
	LogFile      string    `json:"logFile,omitempty"`
	StartedAt    time.Time `json:"startedAt"`
}

type pcStatusResponse struct {
	Running           bool                      `json:"running"`
	PID               int                       `json:"pid"`
	PCID              string                    `json:"pcId"`
	PCName            string                    `json:"pcName,omitempty"`
	ListenAddr        string                    `json:"listenAddr"`
	Endpoint          string                    `json:"endpoint"`
	LogFile           string                    `json:"logFile,omitempty"`
	StartedAt         time.Time                 `json:"startedAt"`
	UptimeSeconds     int64                     `json:"uptimeSeconds"`
	ActiveConnections int                       `json:"activeConnections"`
	PairCount         uint64                    `json:"pairCount"`
	Connections       []pcremote.ConnectionInfo `json:"connections,omitempty"`
	ActiveSessions    []pcActiveSession         `json:"activeSessions,omitempty"`
}

type pcControlServer struct {
	server    *http.Server
	listener  net.Listener
	statePath string
	state     pcRuntimeState
}

func startPCControlServer(
	pcID, listenAddr, endpoint, logFile string,
	service *pcremote.Service,
	sessions *pcSessions,
	onStop func(),
) (*pcControlServer, error) {
	statePath, err := defaultPCRuntimePath()
	if err != nil {
		return nil, err
	}
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return nil, err
	}
	token := hex.EncodeToString(raw[:])
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	startedAt := time.Now().UTC()
	state := pcRuntimeState{
		PID:          os.Getpid(),
		PCID:         pcID,
		PCName:       cliHostName(),
		ListenAddr:   listenAddr,
		Endpoint:     endpoint,
		ControlAddr:  ln.Addr().String(),
		ControlToken: token,
		LogFile:      logFile,
		StartedAt:    startedAt,
	}
	mux := http.NewServeMux()
	auth := func(next http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			header := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			if subtle.ConstantTimeCompare([]byte(header), []byte(token)) != 1 {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			next(w, r)
		}
	}
	mux.HandleFunc("/health", auth(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok":         true,
			"pid":        state.PID,
			"pcId":       state.PCID,
			"listenAddr": state.ListenAddr,
			"endpoint":   state.Endpoint,
		})
	}))
	mux.HandleFunc("/status", auth(func(w http.ResponseWriter, _ *http.Request) {
		var activeSessions []pcActiveSession
		if sessions != nil {
			activeSessions = sessions.ActiveSessions()
		}
		resp := pcStatusResponse{
			Running:           true,
			PID:               state.PID,
			PCID:              state.PCID,
			PCName:            state.PCName,
			ListenAddr:        state.ListenAddr,
			Endpoint:          state.Endpoint,
			LogFile:           state.LogFile,
			StartedAt:         state.StartedAt,
			UptimeSeconds:     int64(time.Since(state.StartedAt).Seconds()),
			ActiveConnections: service.ActiveConnections(),
			PairCount:         service.PairCount(),
			Connections:       service.OnlineConnections(),
			ActiveSessions:    activeSessions,
		}
		_ = json.NewEncoder(w).Encode(resp)
	}))
	mux.HandleFunc("/pair", auth(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		inv, err := service.IssueInvitation(endpoint)
		if err != nil {
			http.Error(w, err.Error(), http.StatusServiceUnavailable)
			return
		}
		_ = json.NewEncoder(w).Encode(inv)
	}))
	mux.HandleFunc("/stop", auth(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"stopping": true})
		if onStop != nil {
			go onStop()
		}
	}))
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	if err := writeRuntimeState(statePath, state); err != nil {
		_ = ln.Close()
		return nil, err
	}
	go func() { _ = srv.Serve(ln) }()
	return &pcControlServer{server: srv, listener: ln, statePath: statePath, state: state}, nil
}

func (c *pcControlServer) Close() {
	if c == nil {
		return
	}
	_ = c.server.Close()
	_ = c.listener.Close()
	// Only remove runtime.json if it still points to this instance.
	if existing, err := loadRuntimeState(); err == nil && existing.ControlToken == c.state.ControlToken {
		_ = os.Remove(c.statePath)
	}
}

func writeRuntimeState(path string, state pcRuntimeState) error {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func loadRuntimeState() (pcRuntimeState, error) {
	path, err := defaultPCRuntimePath()
	if err != nil {
		return pcRuntimeState{}, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return pcRuntimeState{}, err
	}
	var state pcRuntimeState
	if err := json.Unmarshal(data, &state); err != nil {
		return pcRuntimeState{}, err
	}
	if state.ControlAddr == "" || state.ControlToken == "" {
		return pcRuntimeState{}, errors.New("corrupt runtime state")
	}
	return state, nil
}

func controlRequest(ctx context.Context, state pcRuntimeState, method, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, method, "http://"+state.ControlAddr+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+state.ControlToken)
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("control %s %s failed: HTTP %d", method, path, resp.StatusCode)
	}
	if out != nil {
		return json.NewDecoder(resp.Body).Decode(out)
	}
	return nil
}

func queryRunningPCStatus(ctx context.Context) (pcRuntimeState, pcStatusResponse, bool) {
	state, err := loadRuntimeState()
	if err != nil {
		return pcRuntimeState{}, pcStatusResponse{}, false
	}
	var status pcStatusResponse
	if err := controlRequest(ctx, state, http.MethodGet, "/status", &status); err != nil {
		return state, pcStatusResponse{}, false
	}
	return state, status, true
}
