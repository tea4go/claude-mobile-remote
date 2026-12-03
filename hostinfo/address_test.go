package hostinfo

import (
	"net"
	"testing"
)

func TestSelectIPv4(t *testing.T) {
	candidates := []addressCandidate{
		{"lo0", net.ParseIP("127.0.0.1")},
		{"en0", net.ParseIP("169.254.1.1")},
		{"docker0", net.ParseIP("172.17.0.1")},
		{"en0", net.ParseIP("192.168.1.10")},
		{"utun3", net.ParseIP("100.64.1.10")},
	}
	for _, tc := range []struct {
		count int
		want  string
	}{{3, ""}, {4, "192.168.1.10"}, {5, "100.64.1.10"}} {
		got, err := selectIPv4(candidates[:tc.count])
		if got != tc.want || (err != nil) != (tc.want == "") {
			t.Errorf("selectIPv4 for %d candidates = %q, %v; want %q", tc.count, got, err, tc.want)
		}
	}
}
