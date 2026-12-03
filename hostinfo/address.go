package hostinfo

import (
	"errors"
	"net"
	"strings"
)

type addressCandidate struct {
	name string
	ip   net.IP
}

// AdvertiseIPv4 chooses a local address for phone pairing, preferring VPN interfaces.
func AdvertiseIPv4() (string, error) {
	interfaces, err := net.Interfaces()
	if err != nil {
		return "", err
	}
	var candidates []addressCandidate
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addresses, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, address := range addresses {
			ip, _, err := net.ParseCIDR(address.String())
			if err == nil {
				candidates = append(candidates, addressCandidate{iface.Name, ip})
			}
		}
	}
	return selectIPv4(candidates)
}

func selectIPv4(candidates []addressCandidate) (string, error) {
	best, score := "", -1
	for _, candidate := range candidates {
		ip := candidate.ip.To4()
		name := strings.ToLower(candidate.name)
		if ip == nil || !ip.IsGlobalUnicast() || hasPrefix(name, "docker", "veth", "virbr", "br-", "vmnet", "vboxnet", "vmenet", "bridge") {
			continue
		}
		rank := 0
		if hasPrefix(name, "utun", "tun", "tap", "ppp", "wg", "tailscale", "zt") {
			rank = 2
		} else if ip.IsPrivate() {
			rank = 1
		}
		if rank > score {
			best, score = ip.String(), rank
		}
	}
	if best == "" {
		return "", errors.New("未找到可用的 VPN 或局域网 IPv4 地址，请手动指定")
	}
	return best, nil
}

func hasPrefix(name string, prefixes ...string) bool {
	for _, prefix := range prefixes {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	return false
}
