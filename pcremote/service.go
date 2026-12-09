// Package pcremote exposes PC-wide remote access independently of the desktop host.
package pcremote

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/tea4go/claude-mobile-remote/protocol"
)

var denied = errors.New("unauthorized")

// Service is an HTTP handler. Mount it on the PC service's dedicated listener.
// Each store path belongs to one running Service and one stable PC identity.
type Service struct {
	creator         SessionCreator
	creations       map[createKey]createResult
	mu              sync.Mutex
	pcID, path      string
	pcName          string
	grants          map[string]string
	deviceNames     map[string]string
	code            string
	expires         time.Time
	attempts        int
	manualCode      string
	manualExpires   time.Time
	manualAttempts  int
	showManualCode  func(string, time.Time)
	pairCount       uint64
	connectionCount uint64
	connections     map[*websocket.Conn]string
	closed          bool
}

type grantFile struct {
	PCID        string            `json:"pcId"`
	Devices     map[string]string `json:"devices"`
	DeviceNames map[string]string `json:"deviceNames,omitempty"`
	LegacyNames map[string]string `json:"names,omitempty"`
}

func NewService(pcID, path string) (*Service, error) {
	return NewServiceWithCreator(pcID, path, nil)
}

// NewServiceWithCreator enables the PC create request using the host manager.
func NewServiceWithCreator(pcID, path string, creator SessionCreator) (*Service, error) {
	if pcID == "" || path == "" {
		return nil, errors.New("PC identity and device store path required")
	}
	hostname, _ := os.Hostname()
	s := &Service{pcName: strings.TrimSpace(hostname), creator: creator, creations: make(map[createKey]createResult), pcID: pcID, path: path, grants: map[string]string{}, deviceNames: map[string]string{}, connections: map[*websocket.Conn]string{}}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	var g grantFile
	if json.Unmarshal(data, &g) != nil || g.PCID != pcID || g.Devices == nil {
		return nil, errors.New("invalid PC device store")
	}
	s.grants = g.Devices
	if g.DeviceNames != nil {
		s.deviceNames = g.DeviceNames
	}
	for id, name := range g.LegacyNames {
		if s.deviceNames[id] == "" {
			s.deviceNames[id] = name
		}
	}
	return s, nil
}

// SetManualCodePresenter enables desktop prompts for IP pairing.
func (s *Service) SetManualCodePresenter(show func(string, time.Time)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.showManualCode = show
}

func (s *Service) requestManualCode() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.showManualCode == nil {
		return denied
	}
	if time.Now().Before(s.manualExpires) {
		if s.manualAttempts == 0 {
			return denied
		}
		return nil
	}
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return err
	}
	s.manualCode = fmt.Sprintf("%06d", n)
	s.manualAttempts = 5
	s.manualExpires = time.Now().Add(time.Minute)
	s.showManualCode(s.manualCode, s.manualExpires)
	return nil
}

// IssuePairCode replaces any open pairing invitation. QR and manual entry share it.
func (s *Service) IssuePairCode() (string, time.Time, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.issuePairCodeLocked()
}

func (s *Service) issuePairCodeLocked() (string, time.Time, error) {
	if s.closed {
		return "", time.Time{}, errors.New("service closed")
	}
	n, err := rand.Int(rand.Reader, big.NewInt(100000000))
	if err != nil {
		return "", time.Time{}, err
	}
	s.code = fmt.Sprintf("%08d", n)
	s.expires = time.Now().Add(5 * time.Minute)
	s.attempts = 5
	return s.code, s.expires, nil
}

func (s *Service) save() error {
	data, err := json.Marshal(grantFile{PCID: s.pcID, Devices: s.grants, DeviceNames: s.deviceNames})
	if err != nil {
		return err
	}
	dir := filepath.Dir(s.path)
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".devices-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), s.path)
}

// DeviceIDs lists the paired devices that the host can revoke.
func (s *Service) DeviceIDs() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	ids := make([]string, 0, len(s.grants))
	for id := range s.grants {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}

// PairCount reports successful new pairings during this service's lifetime.
func (s *Service) PairCount() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pairCount
}

// ConnectionCount counts successful pairings and authenticated reconnects.
func (s *Service) ConnectionCount() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.connectionCount
}

// Device describes a paired device. Name is client supplied and is not an identity.
type Device struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
}

// Devices lists paired devices and their optional display names.
func (s *Service) Devices() []Device {
	s.mu.Lock()
	defer s.mu.Unlock()
	devices := make([]Device, 0, len(s.grants))
	for id := range s.grants {
		devices = append(devices, Device{ID: id, Name: s.deviceNames[id]})
	}
	sort.Slice(devices, func(i, j int) bool { return devices[i].ID < devices[j].ID })
	return devices
}

func (s *Service) Revoke(deviceID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	old, ok := s.grants[deviceID]
	if !ok {
		return nil
	}
	name := s.deviceNames[deviceID]
	delete(s.grants, deviceID)
	delete(s.deviceNames, deviceID)
	if err := s.save(); err != nil {
		s.grants[deviceID] = old
		if name != "" {
			s.deviceNames[deviceID] = name
		}
		return err
	}
	for c, id := range s.connections {
		if id == deviceID {
			c.Close()
		}
	}
	return nil
}

func (s *Service) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	for c := range s.connections {
		c.Close()
	}
}

type ModelService struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Model string `json:"model"`
}

type ModelServices struct {
	Services   []ModelService `json:"services"`
	SelectedID string         `json:"selectedId"`
}

type ModelServiceHost interface {
	ClaudeModelServices(context.Context, string, string, string) (ModelServices, error)
}

type request struct {
	ServiceID                                                                  string                    `json:"serviceId"`
	WatchCatalog                                                               bool                      `json:"watchCatalog,omitempty"`
	ToolUseID                                                                  string                    `json:"toolUseId,omitempty"`
	TurnRequestID                                                              string                    `json:"turnRequestId,omitempty"`
	PermissionMode                                                             protocol.PermissionMode   `json:"permissionMode,omitempty"`
	Attachments                                                                []protocol.Attachment     `json:"attachments,omitempty"`
	ActionID                                                                   string                    `json:"actionId,omitempty"`
	Decision                                                                   protocol.ActionDecision   `json:"decision,omitempty"`
	Answers                                                                    []protocol.QuestionAnswer `json:"answers,omitempty"`
	Text                                                                       string
	Version                                                                    int
	RequestID, Type, PCID, Code, DeviceID, Token, Directory, SessionID, Before string
	DeviceName                                                                 string `json:"deviceName,omitempty"`
	CreateRequestID                                                            string
	Created                                                                    []string
	Limit                                                                      int
}

func digest(token string) string {
	d := sha256.Sum256([]byte(token))
	return hex.EncodeToString(d[:])
}

func (s *Service) authenticate(c *websocket.Conn, r request) (map[string]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || r.PCID != s.pcID {
		return nil, denied
	}
	reply := map[string]string{"pcOS": runtime.GOOS}
	if s.pcName != "" {
		reply["pcName"] = s.pcName
	}
	switch r.Type {
	case "pair":
		code, expires, attempts := s.code, s.expires, &s.attempts
		if len(r.Code) == 6 {
			code, expires, attempts = s.manualCode, s.manualExpires, &s.manualAttempts
		}
		if *attempts == 0 || !time.Now().Before(expires) {
			return nil, denied
		}
		(*attempts)--
		if subtle.ConstantTimeCompare([]byte(r.Code), []byte(code)) != 1 {
			return nil, denied
		}
		var raw [48]byte
		if _, err := rand.Read(raw[:]); err != nil {
			return nil, err
		}
		id := hex.EncodeToString(raw[:16])
		token := base64.RawURLEncoding.EncodeToString(raw[16:])
		s.grants[id] = digest(token)
		name := normalizeDeviceName(r.DeviceName)
		if name != "" {
			s.deviceNames[id] = name
		}
		if err := s.save(); err != nil {
			delete(s.grants, id)
			delete(s.deviceNames, id)
			return nil, err
		}
		*attempts = 0
		if len(r.Code) == 6 {
			s.manualExpires = time.Time{}
		}
		s.pairCount++
		s.connectionCount++
		s.connections[c] = id
		reply["deviceId"], reply["token"] = id, token
		return reply, nil
	case "auth":
		if subtle.ConstantTimeCompare([]byte(s.grants[r.DeviceID]), []byte(digest(r.Token))) != 1 {
			return nil, denied
		}
		if name := normalizeDeviceName(r.DeviceName); name != "" && name != s.deviceNames[r.DeviceID] {
			old, hadName := s.deviceNames[r.DeviceID]
			s.deviceNames[r.DeviceID] = name
			if err := s.save(); err != nil {
				if hadName {
					s.deviceNames[r.DeviceID] = old
				} else {
					delete(s.deviceNames, r.DeviceID)
				}
				return nil, err
			}
		}
		s.connections[c] = r.DeviceID
		s.connectionCount++
		return reply, nil
	}
	return nil, denied
}

func normalizeDeviceName(name string) string {
	name = strings.TrimSpace(name)
	name = strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, name)
	if runes := []rune(name); len(runes) > 128 {
		name = string(runes[:128])
	}
	return name
}

func allowPCOrigin(r *http.Request) bool {
	origins := r.Header.Values("Origin")
	if len(origins) == 0 {
		return true
	}
	if len(origins) != 1 {
		return false
	}
	switch origins[0] {
	case "capacitor://localhost", "http://localhost":
		return true
	}
	origin, err := url.Parse(origins[0])
	return err == nil && (origin.Scheme == "http" || origin.Scheme == "https") &&
		origin.User == nil && origin.Path == "" && origin.RawQuery == "" && origin.Fragment == "" &&
		(strings.EqualFold(origin.Host, r.Host) || nativePCOrigin(origin, r.Host))
}

// Native Harmony sockets may use the destination IP without its listener port.
func nativePCOrigin(origin *url.URL, host string) bool {
	address, _, err := net.SplitHostPort(host)
	ip := net.ParseIP(address)
	return err == nil && ip != nil && (origin.Host == address || origin.Host == "["+address+"]")
}

func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet && !websocket.IsWebSocketUpgrade(r) {
		s.mu.Lock()
		closed := s.closed
		s.mu.Unlock()
		if closed {
			http.Error(w, "service closed", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"pcId": s.pcID, "version": 1})
		return
	}
	up := websocket.Upgrader{CheckOrigin: allowPCOrigin}
	c, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer c.Close()
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.connections[c] = ""
	s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.connections, c); s.mu.Unlock() }()
	c.SetReadLimit(128 << 10)
	c.SetReadDeadline(time.Now().Add(15 * time.Second))
	var writes sync.Mutex
	write := func(value any) error {
		writes.Lock()
		defer writes.Unlock()
		c.SetWriteDeadline(time.Now().Add(15 * time.Second))
		return c.WriteJSON(value)
	}
	type watch struct {
		cancel context.CancelFunc
		done   chan struct{}
	}
	watches := make(map[string]watch)
	stopWatch := func(id string) {
		if current, ok := watches[id]; ok {
			current.cancel()
			<-current.done
			delete(watches, id)
		}
	}
	defer func() {
		c.Close()
		for id := range watches {
			stopWatch(id)
		}
	}()
	live, _ := s.creator.(LiveHost)
	var catalog Catalog
	var browsedDirectory string
	browser, _ := s.creator.(DirectoryBrowsingHost)
	canBrowse := browser != nil && browser.AllowDirectoryBrowsing()
	titleSlot := make(chan struct{}, 1)
	authenticated := false
	for {
		var req request
		if c.ReadJSON(&req) != nil {
			return
		}
		response := map[string]any{"version": 1, "requestId": req.RequestID}
		terminate := false
		var events <-chan protocol.Event
		var watchContext context.Context
		var watchDone chan struct{}
		switch {
		case req.Version != 1 || req.RequestID == "":
			response["error"] = "invalid_request"
			terminate = true
		case !authenticated && req.Type == "request_pair_code":
			if err := s.requestManualCode(); err != nil {
				response["error"] = "manual_pair_unavailable"
			} else {
				response["data"] = map[string]string{"pcId": s.pcID}
			}
			terminate = true
		case !authenticated && req.Type == "identify":
			response["data"] = map[string]string{"pcId": s.pcID}
			terminate = true
		case !authenticated:
			credentials, e := s.authenticate(c, req)
			if e != nil {
				response["error"] = "authorization_failed"
				terminate = true
			} else {
				authenticated = true
				watchChanges := func(source *CatalogChanges, kind string) func() {
					changes, stop := source.subscribe()
					go func() {
						for range changes {
							if write(map[string]any{"version": 1, "type": kind}) != nil {
								c.Close()
								return
							}
						}
					}()
					return stop
				}
				if host, ok := s.creator.(interface{ CatalogChanges() *CatalogChanges }); ok && req.WatchCatalog {
					defer watchChanges(host.CatalogChanges(), "catalog_changed")()
				}
				if host, ok := s.creator.(interface{ ModelServiceChanges() *CatalogChanges }); ok && req.WatchCatalog {
					defer watchChanges(host.ModelServiceChanges(), "model_services_changed")()
				}
				c.SetReadLimit(int64(protocol.MaxAttachmentWireBytes))
				data := make(map[string]any, len(credentials)+1)
				for key, value := range credentials {
					data[key] = value
				}
				if _, ok := s.creator.(ModelServiceHost); ok {
					data["modelServices"] = true
				}
				if canBrowse {
					data["directoryBrowsing"] = true
				}
				response["data"] = data
				c.SetReadDeadline(time.Time{})
			}
		default:
			s.mu.Lock()
			device := s.connections[c]
			_, valid := s.grants[device]
			active := valid && !s.closed
			s.mu.Unlock()
			if !active {
				return
			}
			switch req.Type {
			case "subscribe":
				if live == nil || !s.maySubscribe(device, req, catalog) {
					response["error"] = "session_read_only"
					break
				}
				if _, exists := watches[req.SessionID]; !exists && len(watches) >= 32 {
					response["error"] = "subscription_limit"
					break
				}
				subscription, cancel := context.WithCancel(r.Context())
				snapshot, stream, err := live.SubscribeSession(subscription, req.Directory, req.SessionID)
				if err != nil || snapshot.SessionID != req.SessionID || stream == nil {
					cancel()
					response["error"] = "session_read_only"
					break
				}
				stopWatch(req.SessionID)
				watchContext = subscription
				watchDone = make(chan struct{})
				watches[req.SessionID] = watch{cancel: cancel, done: watchDone}
				// PC clients load the transcript separately. The legacy host
				// projection has no live turn identity and would display twice.
				if snapshot.Turn.Historical {
					snapshot.Turn = protocol.TurnSnapshot{Status: protocol.TurnIdle}
				}
				response["data"] = snapshot
				events = stream
			case "unsubscribe":
				stopWatch(req.SessionID)
			case "send_text":
				if live == nil || !s.maySubscribe(device, req, catalog) {
					response["error"] = "session_read_only"
					break
				}
				id, err := live.SubmitSessionText(r.Context(), req.Directory, req.SessionID, req.Text)
				if err != nil {
					response["error"] = "input_rejected"
				} else {
					s.notifyInputAccepted(req)
					response["data"] = map[string]string{"sessionId": req.SessionID, "turnRequestId": id}
				}
			case "send_attachments":
				if !s.maySubscribe(device, req, catalog) {
					response["error"] = "session_read_only"
				} else if id, err := s.sendAttachments(r.Context(), req); err != nil {
					response["error"] = "input_rejected"
				} else {
					s.notifyInputAccepted(req)
					response["data"] = map[string]string{"sessionId": req.SessionID, "turnRequestId": id}
				}
			case "tool_detail_get":
				response["error"] = "tool_detail_unavailable"
				if resolver, ok := s.creator.(ActionHost); ok && s.maySubscribe(device, req, catalog) && protocol.ValidToolDetailID(req.ToolUseID) && protocol.ValidToolDetailID(req.TurnRequestID) {
					host, err := resolver.ActionSession(req.Directory, req.SessionID)
					if target, ok := host.(interface {
						ToolDetail(string, string) (protocol.ToolDetail, bool)
					}); err == nil && ok {
						if detail, found := target.ToolDetail(req.TurnRequestID, req.ToolUseID); found {
							delete(response, "error")
							response["data"] = detail
						}
					}
				}
			case "set_permission_mode":
				if !s.maySubscribe(device, req, catalog) {
					response["error"] = "session_read_only"
				} else if err := s.setPermissionMode(r.Context(), req); err != nil {
					response["error"] = "permission_mode_rejected"
				}
			case "cancel_turn", "cancel_queued", "steer_queued":
				if !s.maySubscribe(device, req, catalog) {
					response["error"] = "session_read_only"
				} else if err := s.cancelTurn(r.Context(), req); err != nil {
					response["error"] = "cancel_rejected"
				}
			case "resolve_action":
				if !s.maySubscribe(device, req, catalog) {
					response["error"] = "session_read_only"
				} else if err := s.resolveAction(r.Context(), req); err != nil {
					response["error"] = "action_rejected"
				}
			case "rename_session", "delete_session":
				host, ok := s.creator.(interface {
					RenameSession(string, string, string) error
					DeleteSession(string, string) error
				})
				if !ok || !s.maySubscribe(device, req, catalog) {
					response["error"] = "session_unavailable"
					break
				}
				if req.Type == "rename_session" {
					title := strings.TrimSpace(req.Text)
					if title == "" || len([]rune(title)) > 40 || host.RenameSession(req.Directory, req.SessionID, title) != nil {
						response["error"] = "rename_failed"
					}
				} else if host.DeleteSession(req.Directory, req.SessionID) != nil {
					response["error"] = "delete_failed"
				} else {
					stopWatch(req.SessionID)
					delete(catalog.locations, req.SessionID)
					s.mu.Lock()
					for key, result := range s.creations {
						if result.SessionID == req.SessionID && result.Directory == req.Directory {
							result.Error = "session_deleted"
							s.creations[key] = result
						}
					}
					s.mu.Unlock()
				}
			case "browse_directory":
				if !canBrowse {
					response["error"] = "directory_browsing_unavailable"
					break
				}
				browsedDirectory = ""
				listing, err := browseDirectory(req.Directory)
				if err != nil {
					response["error"] = "directory_unavailable"
					break
				}
				browsedDirectory = listing.CurrentPath
				response["data"] = listing
			case "create":
				s.create(r.Context(), device, req, catalog, response, browsedDirectory)
			case "create_status":
				s.createStatus(device, req.CreateRequestID, response)
			case "catalog":
				next, e := ReadCatalog(req.Created)
				if e != nil {
					response["error"] = "catalog_unavailable"
				} else {
					s.includeCreated(device, &next)
					s.applyCatalogLiveStatuses(&next)
					catalog = next
					response["data"] = catalog
				}
			case "model_services", "select_model_service":
				host, ok := s.creator.(ModelServiceHost)
				if !ok || !s.maySubscribe(device, req, catalog) {
					response["error"] = "session_unavailable"
					break
				}
				if (req.Type == "select_model_service") != (req.ServiceID != "") {
					response["error"] = "invalid_service"
					break
				}
				result, err := host.ClaudeModelServices(r.Context(), req.Directory, req.SessionID, req.ServiceID)
				if err != nil {
					response["error"] = "model_service_unavailable"
				} else {
					response["data"] = result
				}
			case "suggest_title":
				page, err := catalog.History(req.Directory, req.SessionID, "", 16)
				if err != nil {
					response["error"] = "history_unavailable"
					break
				}
				select {
				case titleSlot <- struct{}{}:
					go func() {
						defer func() { <-titleSlot }()
						response["type"] = "title_suggested"
						response["sessionId"] = req.SessionID
						response["data"] = sessionTitle(s.creator, page)
						_ = write(response)
					}()
					continue
				default:
					response["error"] = "title_busy"
				}
			case "history":
				page, e := catalog.History(req.Directory, req.SessionID, req.Before, req.Limit)
				if e != nil {
					response["error"] = "history_unavailable"
				} else {
					response["data"] = page
				}
			default:
				response["error"] = "unknown_request"
			}
		}
		err := write(response)
		if events != nil {
			go func(ctx context.Context, done chan struct{}, id string, stream <-chan protocol.Event) {
				defer close(done)
				for {
					select {
					case <-ctx.Done():
						return
					case event, ok := <-stream:
						if !ok || ctx.Err() != nil {
							return
						}
						if event.SessionID != id {
							continue
						}
						if write(map[string]any{"version": 1, "type": "event", "sessionId": id, "data": event}) != nil {
							c.Close()
							return
						}
					}
				}
			}(watchContext, watchDone, req.SessionID, events)
		}
		if err != nil || terminate {
			return
		}
	}
}
