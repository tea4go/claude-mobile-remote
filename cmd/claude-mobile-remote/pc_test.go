package main

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/tea4go/claude-mobile-remote/pcremote"
)

func TestStandalonePCPairAndRevoke(t *testing.T) {
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	s, err := pcremote.NewService("test-pc", filepath.Join(t.TempDir(), "devices"))
	if err != nil {
		t.Fatal(err)
	}
	endpoint := "ws://" + ln.Addr().String() + "/pc"
	in, commands := io.Pipe()
	out, display := io.Pipe()
	defer commands.Close()
	defer out.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- servePC(ctx, ln, s, endpoint, in, display); display.Close() }()
	scanner := bufio.NewScanner(out)
	var code string
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "配对码 ") {
			code = strings.Fields(line)[1]
		}
		if strings.HasPrefix(line, "命令") {
			break
		}
	}
	if code == "" {
		t.Fatal("missing manual code")
	}
	c, _, err := websocket.DefaultDialer.Dial(endpoint, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	err = c.WriteJSON(map[string]any{"version": 1, "type": "pair", "requestId": "req", "pcId": "test-pc", "code": code})
	if err != nil {
		t.Fatal(err)
	}
	var result struct{ Data struct{ DeviceID string } }
	if err = c.ReadJSON(&result); err != nil || result.Data.DeviceID == "" {
		t.Fatal("manual pairing failed")
	}
	fmt.Fprintln(commands, "revoke", result.Data.DeviceID)
	if !scanner.Scan() || scanner.Text() != "该设备已无授权" || len(s.DeviceIDs()) != 0 {
		t.Fatal("revocation failed")
	}
	fmt.Fprintln(commands, "quit")
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}
