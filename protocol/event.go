package protocol

import "time"

type EventKind string

const (
	EventTurnProgress      EventKind = "turn_progress"
	EventSessionDiagnostic EventKind = "session_diagnostic"
	EventQueueChanged      EventKind = "queue_changed"
	EventSessionStarted    EventKind = "session_started"
	EventInputSteered      EventKind = "input_steered"
	EventInputSteerPending EventKind = "input_steer_pending"
	EventTurnStarted       EventKind = "turn_started"
	EventTextDelta         EventKind = "text_delta"
	EventTurnCompleted     EventKind = "turn_completed"
	EventTurnFailed        EventKind = "turn_failed"
	EventSessionFailed     EventKind = "session_failed"
	EventSessionStopped    EventKind = "session_stopped"
	// EventContentBlock carries one structured Thinking / tool / tool result
	// title (B2 §4.2).
	EventContentBlock EventKind = "content_block"
	EventSubagentTask EventKind = "subagent_task"
	// EventActionRequired and EventActionResolved bracket the pending action, so
	// a client sees the same waiting state through both the event stream and the
	// snapshot (B2 §3.2).
	EventActionRequired        EventKind = "action_required"
	EventActionResolved        EventKind = "action_resolved"
	EventPermissionModeChanged EventKind = "permission_mode_changed"
	// EventUnsupported reports that something could not be represented safely.
	// Transport carries it as its own envelope type rather than as an ordinary
	// event, so clients handle the notice in exactly one place (B2 §4.2).
	EventUnsupported EventKind = "unsupported"
)

// UnsupportedCode is the closed set of safe reasons an unsupported notice can
// state. It never carries a message, raw SDK data or user content.
type UnsupportedCode string

const (
	// UnsupportedUnknownBlock reports an unknown or incomplete SDK content block.
	UnsupportedUnknownBlock UnsupportedCode = "unknown_block"
	// UnsupportedUnknownSubtype reports an unknown SystemMessage subtype.
	UnsupportedUnknownSubtype UnsupportedCode = "unknown_subtype"
	// UnsupportedConcurrentAction reports that a second permission callback was
	// denied because one action was already pending.
	UnsupportedConcurrentAction UnsupportedCode = "concurrent_action"
	// UnsupportedTextDisabled reports that a free-text question was dropped
	// because ServiceConfig.AskUserTextEnabled is off.
	UnsupportedTextDisabled UnsupportedCode = "text_input_disabled"
)

// IsKnown reports whether the code belongs to the closed set above.
func (code UnsupportedCode) IsKnown() bool {
	switch code {
	case UnsupportedUnknownBlock, UnsupportedUnknownSubtype, UnsupportedConcurrentAction, UnsupportedTextDisabled:
		return true
	}
	return false
}

type Event struct {
	SubagentTask    *SubagentTask `json:"subagentTask,omitempty"`
	BackgroundChild bool          `json:"-"`
	LateTurnContent bool          `json:"-"`
	// Images are transient display data for a v8 terminal turn, never paths.
	Images        []Attachment `json:"images,omitempty"`
	ImagesOmitted int          `json:"imagesOmitted,omitempty"`
	// Queue is present only on v8 queue_changed events. A pointer preserves an
	// explicitly empty queue on the wire.
	Queue         *[]QueuedRequest   `json:"queue,omitempty"`
	Progress      *TurnProgress      `json:"progress,omitempty"`
	Diagnostic    *SessionDiagnostic `json:"diagnostic,omitempty"`
	Seq           uint64             `json:"seq"`
	Kind          EventKind          `json:"kind"`
	SessionID     string             `json:"sessionId"`
	RequestID     string             `json:"requestId"`
	Source        InputSource        `json:"source"`
	Text          string             `json:"text"`
	MessageAt     string             `json:"messageAt,omitempty"`
	Model         string             `json:"model,omitempty"`
	SessionStatus SessionStatus      `json:"sessionStatus"`
	TurnStatus    TurnStatus         `json:"turnStatus"`
	Error         *ErrorInfo         `json:"error"`
	Block         *ContentBlock      `json:"block,omitempty"`
	PendingAction *PendingAction     `json:"pendingAction,omitempty"`
	Code          UnsupportedCode    `json:"code,omitempty"`
	// Answers only ever accompanies EventActionResolved for an answered
	// AskUserQuestion (D52); permission decisions leave it empty.
	Answers        []ResolvedAnswer `json:"answers,omitempty"`
	PermissionMode PermissionMode   `json:"permissionMode,omitempty"`
	// v3-only display metadata, absent from v2 wire events.
	SessionTitle   string `json:"sessionTitle,omitempty"`
	LastActivityAt string `json:"lastActivityAt,omitempty"`
}

// CarriesMessageTime reports which events produce a visible conversation message.
func (e Event) CarriesMessageTime() bool {
	switch e.Kind {
	case EventTurnStarted, EventInputSteered, EventTextDelta:
		return true
	case EventActionResolved:
		return len(e.Answers) > 0
	default:
		return false
	}
}

func (e *Event) StampMessageTime(now time.Time) {
	if e.MessageAt == "" && e.CarriesMessageTime() {
		e.MessageAt = now.UTC().Format(time.RFC3339Nano)
	}
}
