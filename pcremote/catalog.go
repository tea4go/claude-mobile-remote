// Package pcremote provides PC-wide Claude session discovery for local hosts.
package pcremote

import (
	"errors"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/tea4go/claude-mobile-remote/protocol"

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
	drafts     map[string]string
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
		// A session can report a working directory below its owning project.
		for candidate := filepath.Clean(path); ; candidate = filepath.Dir(candidate) {
			if transcript, err := sdk.FindSessionTranscript(info.SessionID, sdk.WithSessionDirectory(candidate), sdk.WithIncludeWorktrees(false)); err == nil && transcript != "" {
				path = candidate
				break
			}
			if filepath.Dir(candidate) == candidate {
				break
			}
		}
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
	MessageAt          string                  `json:"messageAt,omitempty"`
	Provider           string                  `json:"provider,omitempty"`
	Model              string                  `json:"model,omitempty"`
	TextBlockPositions [][2]int                `json:"textBlockPositions,omitempty"`
	Blocks             []protocol.ContentBlock `json:"blocks,omitempty"`
	Attachments        []protocol.Attachment   `json:"attachments,omitempty"`
	ID                 string                  `json:"id"`
	Role               string                  `json:"role"`
	Text               string                  `json:"text"`
}
type HistoryPage struct {
	Messages []TextMessage `json:"messages"`
	Before   string        `json:"before"` // Pass to History to fetch the preceding page.
}

// History reads a page ending immediately before the cursor, or the latest page for an empty cursor.
func (c Catalog) History(directory, id, before string, limit int) (HistoryPage, error) {
	if path, ok := c.drafts[id]; ok && path == directory && before == "" && limit >= 1 && limit <= 100 {
		return HistoryPage{}, nil
	}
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
		if compact, ok := any(m).(interface{ TranscriptCompaction() (string, bool) }); ok {
			boundary, summary := compact.TranscriptCompaction()
			if boundary != "" {
				visible = append(visible, TextMessage{ID: boundary, Role: "compact"})
			}
			if summary {
				continue
			}
		}
		if m.Content == nil {
			continue
		}
		var parts []string
		var positions [][2]int
		var images []protocol.Attachment
		var blocks []protocol.ContentBlock
		if m.Content.Kind == sdk.SessionContentTypeString {
			parts = append(parts, m.Content.String)
		} else {
			for i, b := range m.Content.Blocks {
				if m.Type == "assistant" && b.Type == sdk.SessionBlockTypeThinking && b.Thinking != "" {
					blocks = append(blocks, protocol.ContentBlock{ID: "thinking:" + m.UUID + ":" + strconv.Itoa(i), Kind: protocol.BlockThinking, Thinking: b.Thinking})
					continue
				}
				if b.Type == sdk.SessionBlockTypeToolUse && b.ID != "" && b.Name != "" {
					block := protocol.ContentBlock{ID: "use:" + b.ID, Kind: protocol.BlockToolUse, ToolUseID: b.ID, ToolClass: protocol.ToolBuiltin, ToolName: b.Name, TitleSummary: protocol.ToolTitleSummary(b.Name, b.Input), Preview: protocol.ToolCallDetail(b.Name, b.Input).Input}
					if pieces := strings.SplitN(b.Name, "__", 3); len(pieces) == 3 && pieces[0] == "mcp" {
						block.ToolClass, block.MCPServer, block.ToolName = protocol.ToolMCP, pieces[1], pieces[2]
					}
					if m.ParentToolUseID != nil {
						block.ParentToolUseID = *m.ParentToolUseID
					}
					blocks = append(blocks, block)
				} else if b.Type == sdk.SessionBlockTypeToolResult && b.ToolUseID != "" {
					failed := b.IsError != nil && *b.IsError
					output, truncated := protocol.ToolOutput(b.Content)
					block := protocol.ContentBlock{ID: "result:" + b.ToolUseID, Kind: protocol.BlockToolResult, ToolUseID: b.ToolUseID, IsError: &failed, Output: output, Truncated: truncated}
					if m.ParentToolUseID != nil {
						block.ParentToolUseID = *m.ParentToolUseID
					}
					blocks = append(blocks, block)
				} else if b.Type == sdk.SessionBlockTypeText {
					positions = append(positions, [2]int{len(blocks), len(utf16.Encode([]rune(b.Text)))})
					parts = append(parts, b.Text)
				} else if m.Type == "user" && b.Type == sdk.SessionBlockTypeImage && b.Source["type"] == "base64" {
					media, _ := b.Source["media_type"].(string)
					data, _ := b.Source["data"].(string)
					images = append(images, protocol.Attachment{MediaType: media, Data: data})
				}
			}
		}
		if body := strings.Join(parts, "\n"); body != "" || len(images) > 0 || len(blocks) > 0 {
			var at string
			if timed, ok := any(m).(interface{ TranscriptTimestamp() string }); ok {
				at = timed.TranscriptTimestamp()
			}
			model, _ := m.RawMessage["model"].(string)
			provider, _ := m.RawMessage["provider"].(string)
			if len(blocks) == 0 || m.Type != "assistant" {
				positions = nil
			}
			visible = append(visible, TextMessage{TextBlockPositions: positions, MessageAt: at, Model: model, Provider: provider, ID: m.UUID, Role: m.Type, Text: body, Attachments: images, Blocks: blocks})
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
	// Keep image-heavy pages within one upload-sized image budget. The
	// preceding cursor includes every message deferred to the next read.
	remaining := protocol.MaxAttachmentWireBytes
	for i := end - 1; i >= start; i-- {
		images, _ := protocol.DisplayImages(visible[i].Attachments)
		size := 0
		for _, image := range images {
			size += len(image.Data)
		}
		if size > remaining {
			start = i + 1
			break
		}
		visible[i].Attachments = images
		remaining -= size
	}
	page := HistoryPage{Messages: visible[start:end]}
	if start > 0 {
		page.Before = visible[start].ID
	}
	return page, nil
}
