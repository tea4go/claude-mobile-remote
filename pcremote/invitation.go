package pcremote

import "time"

// Invitation is the JSON encoded in the PC pairing QR. Treat Code as a secret.
type Invitation struct {
	Version   int       `json:"version"`
	Scope     string    `json:"scope"`
	PCID      string    `json:"pcId"`
	WSURL     string    `json:"wsUrl"`
	Code      string    `json:"code"`
	ExpiresAt time.Time `json:"expiresAt"`
}

func (s *Service) IssueInvitation(wsURL string) (Invitation, error) {
	code, expiry, err := s.IssuePairCode()
	if err != nil {
		return Invitation{}, err
	}
	return Invitation{1, "pc", s.pcID, wsURL, code, expiry}, nil
}
