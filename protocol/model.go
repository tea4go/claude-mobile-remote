// Package protocol owns the single Go source of truth for every JSON-bearing
// type shared across the Session, Channel and Transport boundary. internal/session,
// internal/pairing and internal/transport expose these as aliases so existing
// callers keep compiling, while an external host (WhaleTerm) can import protocol
// directly without touching any internal package.
package protocol

// AskUserQuestionToolName is the SDK tool that carries interactive questions.
// It is also the only tool whose is_error result is corrected to false (B2 §3.1).
const AskUserQuestionToolName = "AskUserQuestion"

// ServiceConfig holds the PC service knobs that shape what B2 puts on the wire.
// Both fields are deliberately conservative defaults, see B2 §3.1 and §4.3.
type ServiceConfig struct {
	// ToolPreviewMaxRunes is the single source of truth for truncating every
	// display preview, both tool approvals and queued inputs.
	ToolPreviewMaxRunes int
	// AskUserTextEnabled gates the conditional free-text question form. It stays
	// false until the CLI probe proves the SDK accepts non-option answers, and
	// even then it must be turned on explicitly.
	AskUserTextEnabled bool
	// PermissionMode is the current Claude permission mode. It is owned by the
	// Session Host and mirrored in Snapshot; empty means the conservative default.
	PermissionMode PermissionMode
}

// DefaultServiceConfig returns the conservative defaults shared by every
// component that publishes state.
func DefaultServiceConfig() ServiceConfig {
	return ServiceConfig{
		ToolPreviewMaxRunes: DefaultToolPreviewMaxRunes,
		AskUserTextEnabled:  false,
		PermissionMode:      PermissionModeDefault,
	}
}

// PermissionMode is the closed SDK permission vocabulary exposed to clients.
type PermissionMode string

const (
	PermissionModeDefault           PermissionMode = "default"
	PermissionModeAcceptEdits       PermissionMode = "acceptEdits"
	PermissionModePlan              PermissionMode = "plan"
	PermissionModeBypassPermissions PermissionMode = "bypassPermissions"
)

func (mode PermissionMode) IsKnown() bool {
	switch mode {
	case PermissionModeDefault, PermissionModeAcceptEdits, PermissionModePlan, PermissionModeBypassPermissions:
		return true
	default:
		return false
	}
}

// BoolPointer builds the optional booleans the protocol needs to tell "absent"
// apart from "explicitly false", which the content block whitelist relies on.
func BoolPointer(value bool) *bool {
	return &value
}

type SessionStatus string

const (
	SessionStarting SessionStatus = "starting"
	SessionReady    SessionStatus = "ready"
	SessionStopped  SessionStatus = "stopped"
	SessionFailed   SessionStatus = "failed"
)

type TurnStatus string

const (
	TurnIdle      TurnStatus = "idle"
	TurnRunning   TurnStatus = "running"
	TurnWaiting   TurnStatus = "waiting"
	TurnCompleted TurnStatus = "completed"
	TurnCancelled TurnStatus = "cancelled"
	TurnFailed    TurnStatus = "failed"
)

type ErrorInfo struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// BlockKind enumerates the three structured content kinds of B2 §4.2. Unknown or
// incomplete SDK blocks never become a fourth kind; they degrade to the separate
// unsupported notice instead.
type BlockKind string

const (
	BlockThinking   BlockKind = "thinking"
	BlockToolUse    BlockKind = "tool_use"
	BlockToolResult BlockKind = "tool_result"
)

type ToolClass string

const (
	ToolBuiltin ToolClass = "builtin"
	ToolMCP     ToolClass = "mcp"
)

// ContentBlock is a bounded display view. v4 optionally carries text-only tool
// output; raw tool inputs, images and arbitrary resource objects stay on the PC.
type ContentBlock struct {
	ID              string      `json:"id"`
	Kind            BlockKind   `json:"kind"`
	Thinking        string      `json:"thinking,omitempty"`
	ToolUseID       string      `json:"toolUseId,omitempty"`
	ToolClass       ToolClass   `json:"toolClass,omitempty"`
	MCPServer       string      `json:"mcpServer,omitempty"`
	ToolName        string      `json:"toolName,omitempty"`
	Preview         string      `json:"preview,omitempty"`
	TitleSummary    string      `json:"titleSummary,omitempty"`
	ParentToolUseID string      `json:"parentToolUseId,omitempty"`
	DetailAvailable bool        `json:"detailAvailable,omitempty"`
	Detail          *ToolDetail `json:"-"`
	// IsError is a pointer so tool_result can report an explicit false while the
	// other kinds must leave it absent.
	IsError   *bool  `json:"isError,omitempty"`
	Output    string `json:"output,omitempty"`
	Truncated bool   `json:"truncated,omitempty"`
}

type ActionKind string

const (
	ActionToolApproval    ActionKind = "tool_approval"
	ActionAskUserQuestion ActionKind = "ask_user_question"
)

// QuestionInputType belongs to a single question rather than to the action, so a
// future free-text question can coexist with choice questions in one action.
type QuestionInputType string

const (
	QuestionChoice QuestionInputType = "choice"
	QuestionText   QuestionInputType = "text"
)

type QuestionOption struct {
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
}

type Question struct {
	QuestionID  string            `json:"questionId"`
	Header      string            `json:"header"`
	Question    string            `json:"question"`
	InputType   QuestionInputType `json:"inputType"`
	MultiSelect bool              `json:"multiSelect"`
	Options     []QuestionOption  `json:"options,omitempty"`
}

// PendingAction is the single interaction the Session is currently blocked on.
// The raw tool input, the SDK permission request ID, toolClass and toolUseId are
// deliberately absent: clients only ever address an action by its actionId.
type PendingAction struct {
	ActionID              string     `json:"actionId"`
	RequestID             string     `json:"requestId"`
	Kind                  ActionKind `json:"kind"`
	ToolName              string     `json:"toolName"`
	Preview               string     `json:"preview,omitempty"`
	AllowSessionAvailable bool       `json:"allowSessionAvailable"`
	Questions             []Question `json:"questions,omitempty"`
}

// ResolvedAnswer is one answered question exactly as the server accepted it, so
// any client can show what was answered even if another client answered it
// (D52). Values are the same strings the server hands to the SDK; no part of the
// tool result is involved. Answers ride on action_resolved only and never enter
// the snapshot.
type ResolvedAnswer struct {
	QuestionID string   `json:"questionId"`
	Header     string   `json:"header,omitempty"`
	Question   string   `json:"question"`
	Values     []string `json:"values"`
}

// QueuedRequest exposes one not-yet-started FIFO entry so any client can name a
// cancellation target, including inputs submitted from the PC or another phone.
type QueuedRequest struct {
	RequestID string      `json:"requestId"`
	Source    InputSource `json:"source"`
	Preview   string      `json:"preview"`
}

type TurnSnapshot struct {
	// Historical is a local projection of the desktop transcript for v11 peers.
	Historical    bool           `json:"-"`
	Display       *TurnDisplay   `json:"display,omitempty"`
	InputText     string         `json:"inputText,omitempty"`
	InputAt       string         `json:"inputAt,omitempty"`
	ReplyAt       string         `json:"replyAt,omitempty"`
	Progress      *TurnProgress  `json:"progress,omitempty"`
	Status        TurnStatus     `json:"status"`
	RequestID     string         `json:"requestId"`
	Source        InputSource    `json:"source"`
	Message       string         `json:"message"`
	Error         *ErrorInfo     `json:"error"`
	PendingAction *PendingAction `json:"pendingAction"`
}

type Snapshot struct {
	SteeringRequests []QueuedRequest `json:"steeringRequests,omitempty"`
	SubagentTasks    []SubagentTask  `json:"subagentTasks,omitempty"`
	CanSteerQueue    bool            `json:"canSteerQueue,omitempty"`
	SessionID        string          `json:"sessionId"`
	SessionStatus    SessionStatus   `json:"sessionStatus"`
	SessionError     *ErrorInfo      `json:"sessionError"`
	Seq              uint64          `json:"seq"`
	Turn             TurnSnapshot    `json:"turn"`
	QueueDepth       int             `json:"queueDepth"`
	QueuedRequests   []QueuedRequest `json:"queuedRequests"`
	PermissionMode   PermissionMode  `json:"permissionMode"`
	// v3-only display metadata. Transport clears these on v2 connections.
	ProjectCwd     string `json:"projectCwd,omitempty"`
	SessionTitle   string `json:"sessionTitle,omitempty"`
	CreatedAt      string `json:"createdAt,omitempty"`
	LastActivityAt string `json:"lastActivityAt,omitempty"`
}
