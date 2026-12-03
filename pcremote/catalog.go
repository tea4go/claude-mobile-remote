// Package pcremote provides PC-wide Claude session discovery for local hosts.
package pcremote

import (
	"errors"
	"sort"
	"strings"

	sdk "github.com/tea4go/claude-agent-sdk-go"
)

type Summary struct {
	SessionID    string `json:"sessionId"`
	Title        string `json:"title"`
	LastModified int64  `json:"lastModified"`
	Status       string `json:"status,omitempty"`
}
type Directory struct {
	Path     string    `json:"path"`
	Sessions []Summary `json:"sessions"`
}
type Catalog struct {
	Directories []Directory `json:"directories"`
	// Unresolved contains requested IDs absent from the readable catalog.
	Unresolved []string `json:"unresolved"`
	locations  map[string]string
}

// ReadCatalog lists five recent sessions per directory plus requested mobile-created sessions.
func ReadCatalog(created []string) (Catalog, error) {
	infos, err := sdk.ListSessions()
	if err != nil {
		return Catalog{}, err
	}
	sort.Slice(infos, func(i, j int) bool {
		if infos[i].LastModified == infos[j].LastModified {
			return infos[i].SessionID < infos[j].SessionID
		}
		return infos[i].LastModified > infos[j].LastModified
	})
	wanted := make(map[string]bool)
	for _, id := range created {
		wanted[id] = true
	}
	groups := make(map[string][]Summary)
	c := Catalog{locations: make(map[string]string)}
	for _, info := range infos {
		if info.Cwd == nil || *info.Cwd == "" {
			continue
		}
		path := *info.Cwd
		if len(groups[path]) >= 5 && !wanted[info.SessionID] {
			continue
		}
		delete(wanted, info.SessionID)
		groups[path] = append(groups[path], Summary{SessionID: info.SessionID, Title: info.Summary, LastModified: info.LastModified, Status: info.LastTurnStatus})
		c.locations[info.SessionID] = path
	}
	for path, sessions := range groups {
		c.Directories = append(c.Directories, Directory{path, sessions})
	}
	sort.Slice(c.Directories, func(i, j int) bool { return c.Directories[i].Path < c.Directories[j].Path })
	for id := range wanted {
		c.Unresolved = append(c.Unresolved, id)
	}
	sort.Strings(c.Unresolved)
	return c, nil
}

type TextMessage struct {
	ID   string `json:"id"`
	Role string `json:"role"`
	Text string `json:"text"`
}
type HistoryPage struct {
	Messages []TextMessage `json:"messages"`
	Before   string        `json:"before"` // Pass to History to fetch the preceding page.
}

// History reads a page ending immediately before the cursor, or the latest page for an empty cursor.
func (c Catalog) History(directory, id, before string, limit int) (HistoryPage, error) {
	path, ok := c.locations[id]
	if !ok || path != directory {
		return HistoryPage{}, errors.New("session unavailable in directory")
	}
	if limit < 1 || limit > 100 {
		return HistoryPage{}, errors.New("page size must be between 1 and 100")
	}
	messages, err := sdk.GetSessionMessages(id, sdk.WithSessionDirectory(path), sdk.WithIncludeWorktrees(false))
	if err != nil {
		return HistoryPage{}, err
	}
	var visible []TextMessage
	for _, m := range messages {
		if m.Content == nil {
			continue
		}
		var parts []string
		if m.Content.Kind == sdk.SessionContentTypeString {
			parts = append(parts, m.Content.String)
		} else {
			for _, b := range m.Content.Blocks {
				if b.Type == sdk.SessionBlockTypeText {
					parts = append(parts, b.Text)
				}
			}
		}
		if body := strings.Join(parts, "\n"); body != "" {
			visible = append(visible, TextMessage{m.UUID, m.Type, body})
		}
	}
	end := len(visible)
	if before != "" {
		for end > 0 && visible[end-1].ID != before {
			end--
		}
		if end == 0 {
			return HistoryPage{}, errors.New("history cursor expired")
		}
		end--
	}
	start := max(0, end-limit)
	page := HistoryPage{Messages: visible[start:end]}
	if start > 0 {
		page.Before = visible[start].ID
	}
	return page, nil
}
