package pcremote

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

type onlineConnectionCredentials struct {
	deviceID string
	token    string
}

type onlineConnectionReply struct {
	Error string `json:"error"`
	Data  struct {
		DeviceID string `json:"deviceId"`
		Token    string `json:"token"`
	} `json:"data"`
}

func newOnlineConnectionsService(t *testing.T) (*Service, *httptest.Server, string) {
	t.Helper()
	service, err := NewService("pc-online", filepath.Join(t.TempDir(), "pairing-key"))
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(service)
	t.Cleanup(server.Close)
	t.Cleanup(service.Close)
	return service, server, "ws" + strings.TrimPrefix(server.URL, "http") + "/pc"
}

func openOnlineConnection(t *testing.T, wsURL string, req request) (*websocket.Conn, onlineConnectionReply) {
	t.Helper()
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Version = 1
	req.RequestID = "connect"
	req.PCID = "pc-online"
	if err := conn.WriteJSON(req); err != nil {
		conn.Close()
		t.Fatal(err)
	}
	if err := conn.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
		conn.Close()
		t.Fatal(err)
	}
	var reply onlineConnectionReply
	if err := conn.ReadJSON(&reply); err != nil {
		conn.Close()
		t.Fatal(err)
	}
	if err := conn.SetReadDeadline(time.Time{}); err != nil {
		conn.Close()
		t.Fatal(err)
	}
	return conn, reply
}

func pairOnlineConnection(t *testing.T, service *Service, wsURL, name, platform string) (*websocket.Conn, onlineConnectionCredentials) {
	t.Helper()
	code, _, err := service.IssuePairCode()
	if err != nil {
		t.Fatal(err)
	}
	conn, reply := openOnlineConnection(t, wsURL, request{
		Type:           "pair",
		Code:           code,
		DeviceName:     name,
		DevicePlatform: platform,
	})
	if reply.Error != "" || reply.Data.DeviceID == "" || reply.Data.Token == "" {
		conn.Close()
		t.Fatalf("pair failed: %+v", reply)
	}
	return conn, onlineConnectionCredentials{deviceID: reply.Data.DeviceID, token: reply.Data.Token}
}

func authOnlineConnection(t *testing.T, wsURL string, credentials onlineConnectionCredentials, name, platform string) (*websocket.Conn, onlineConnectionReply) {
	t.Helper()
	return openOnlineConnection(t, wsURL, request{
		Type:           "auth",
		DeviceID:       credentials.deviceID,
		Token:          credentials.token,
		DeviceName:     name,
		DevicePlatform: platform,
	})
}

func waitForOnlineConnections(t *testing.T, service *Service, want []ConnectionInfo) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		got := service.OnlineConnections()
		if reflect.DeepEqual(got, want) {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("OnlineConnections() = %#v, want %#v", got, want)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestPCProbeReturnsExactIdentityContract(t *testing.T) {
	_, server, _ := newOnlineConnectionsService(t)
	response, err := http.Get(server.URL + "/pc")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want %d", response.StatusCode, http.StatusOK)
	}
	if got := response.Header.Get("Content-Type"); got != "application/json" {
		t.Fatalf("Content-Type = %q, want application/json", got)
	}
	var body map[string]json.RawMessage
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if len(body) != 2 {
		t.Fatalf("GET /pc keys = %v, want only pcId and version", body)
	}
	if got := string(body["pcId"]); got != `"pc-online"` {
		t.Fatalf("pcId = %s, want %q", got, "pc-online")
	}
	if got := string(body["version"]); got != "1" {
		t.Fatalf("version = %s, want 1", got)
	}
}

func TestOnlineConnectionsRecordsPairAndAuthMetadata(t *testing.T) {
	service, _, wsURL := newOnlineConnectionsService(t)
	paired, credentials := pairOnlineConnection(t, service, wsURL, "Paired Phone", " iOS ")
	defer paired.Close()
	waitForOnlineConnections(t, service, []ConnectionInfo{{Name: "Paired Phone", Platform: "ios"}})

	authed, reply := authOnlineConnection(t, wsURL, credentials, "Authenticated Phone", "ANDROID")
	defer authed.Close()
	if reply.Error != "" {
		t.Fatalf("auth failed: %+v", reply)
	}
	waitForOnlineConnections(t, service, []ConnectionInfo{
		{Name: "Authenticated Phone", Platform: "android"},
		{Name: "Paired Phone", Platform: "ios"},
	})
}

func TestOnlineConnectionsUsesUnknownFallbackForOldClients(t *testing.T) {
	service, _, wsURL := newOnlineConnectionsService(t)
	conn, _ := pairOnlineConnection(t, service, wsURL, "", "")
	defer conn.Close()
	waitForOnlineConnections(t, service, []ConnectionInfo{{}})
}

func TestOnlineConnectionsSanitizesNameAndInvalidPlatform(t *testing.T) {
	service, _, wsURL := newOnlineConnectionsService(t)
	name := " \x00" + strings.Repeat("界", 130) + "\x7f\n "
	conn, _ := pairOnlineConnection(t, service, wsURL, name, " windows ")
	defer conn.Close()
	waitForOnlineConnections(t, service, []ConnectionInfo{{Name: strings.Repeat("界", 128)}})
}

func TestOnlineConnectionsExcludesFailedAuthentication(t *testing.T) {
	service, _, wsURL := newOnlineConnectionsService(t)
	paired, credentials := pairOnlineConnection(t, service, wsURL, "Initial", "ios")
	if err := paired.Close(); err != nil {
		t.Fatal(err)
	}
	waitForOnlineConnections(t, service, []ConnectionInfo{})

	credentials.token = "wrong"
	failed, reply := authOnlineConnection(t, wsURL, credentials, "Impostor", "android")
	defer failed.Close()
	if reply.Error != "authorization_failed" {
		t.Fatalf("failed auth error = %q, want authorization_failed", reply.Error)
	}
	waitForOnlineConnections(t, service, []ConnectionInfo{})
}

func TestOnlineConnectionsTracksSocketsIndependentlyAndCleansUp(t *testing.T) {
	service, _, wsURL := newOnlineConnectionsService(t)
	paired, credentials := pairOnlineConnection(t, service, wsURL, "Pairing Socket", "ios")
	if err := paired.Close(); err != nil {
		t.Fatal(err)
	}
	waitForOnlineConnections(t, service, []ConnectionInfo{})

	first, firstReply := authOnlineConnection(t, wsURL, credentials, "First Socket", "ios")
	if firstReply.Error != "" {
		first.Close()
		t.Fatalf("first auth failed: %+v", firstReply)
	}
	second, secondReply := authOnlineConnection(t, wsURL, credentials, "Second Socket", "harmony")
	if secondReply.Error != "" {
		first.Close()
		second.Close()
		t.Fatalf("second auth failed: %+v", secondReply)
	}
	waitForOnlineConnections(t, service, []ConnectionInfo{
		{Name: "First Socket", Platform: "ios"},
		{Name: "Second Socket", Platform: "harmony"},
	})

	if err := first.Close(); err != nil {
		second.Close()
		t.Fatal(err)
	}
	waitForOnlineConnections(t, service, []ConnectionInfo{{Name: "Second Socket", Platform: "harmony"}})

	if err := second.Close(); err != nil {
		t.Fatal(err)
	}
	waitForOnlineConnections(t, service, []ConnectionInfo{})
}
