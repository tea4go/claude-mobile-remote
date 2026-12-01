package remote

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/tea4go/claude-mobile-remote/protocol"
)

// ErrEventStreamClosed reports that a host tried to use a closed EventStream.
var ErrEventStreamClosed = errors.New("remote event stream closed")

// EventStream is the reusable single-session event source for embedded hosts.
// Publish fans one event out to every subscriber through an independent bounded
// channel. A slow subscriber is closed without blocking the publisher or any
// other subscriber.
type EventStream struct {
	mu          sync.Mutex
	snapshot    protocol.Snapshot
	subscribers map[uint64]chan protocol.Event
	nextID      uint64
	closed      bool
	toolDetails protocol.ToolDetails
}

// NewEventStream constructs a stream bound permanently to one session.
func NewEventStream(snapshot protocol.Snapshot) (*EventStream, error) {
	if strings.TrimSpace(snapshot.SessionID) == "" {
		return nil, errors.New("session ID is required")
	}
	return &EventStream{
		snapshot:    cloneSnapshot(snapshot),
		subscribers: make(map[uint64]chan protocol.Event),
	}, nil
}

// Subscribe atomically returns the current snapshot and registers one
// independent event channel.
func (s *EventStream) Subscribe(ctx context.Context, capacity int) (protocol.Snapshot, <-chan protocol.Event, error) {
	if err := contextError(ctx); err != nil {
		return protocol.Snapshot{}, nil, err
	}
	if capacity <= 0 {
		capacity = 1
	}
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return protocol.Snapshot{}, nil, ErrEventStreamClosed
	}
	s.nextID++
	id := s.nextID
	events := make(chan protocol.Event, capacity)
	s.subscribers[id] = events
	snapshot := cloneSnapshot(s.snapshot)
	s.mu.Unlock()

	if ctx != nil {
		go func() {
			<-ctx.Done()
			s.unsubscribe(id)
		}()
	}
	return snapshot, events, nil
}

// Snapshot returns a detached copy of the current stream state.
func (s *EventStream) Snapshot(ctx context.Context) (protocol.Snapshot, error) {
	if err := contextError(ctx); err != nil {
		return protocol.Snapshot{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return protocol.Snapshot{}, ErrEventStreamClosed
	}
	return cloneSnapshot(s.snapshot), nil
}

// UpdateSnapshot replaces host-derived state without changing the event
// sequence. It rejects data belonging to another session.
func (s *EventStream) UpdateSnapshot(snapshot protocol.Snapshot) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return ErrEventStreamClosed
	}
	if snapshot.SessionID != s.snapshot.SessionID {
		return protocol.ErrSessionMismatch
	}
	snapshot.Seq = s.snapshot.Seq
	snapshot.SubagentTasks = s.snapshot.SubagentTasks
	// Hosts supply lifecycle/queue state; this stream owns the observed text.
	// An idle host refresh after completion must not erase the last Turn.
	if snapshot.Turn.RequestID == "" || snapshot.Turn.RequestID == s.snapshot.Turn.RequestID {
		if snapshot.Turn.RequestID == "" {
			snapshot.Turn = s.snapshot.Turn
		} else {
			if snapshot.Turn.InputText == "" {
				snapshot.Turn.InputText = s.snapshot.Turn.InputText
			}
			if snapshot.Turn.InputAt == "" {
				snapshot.Turn.InputAt = s.snapshot.Turn.InputAt
			}
			if snapshot.Turn.ReplyAt == "" {
				snapshot.Turn.ReplyAt = s.snapshot.Turn.ReplyAt
			}
			snapshot.Turn.Message = s.snapshot.Turn.Message
			snapshot.Turn.Display = protocol.CloneTurnDisplay(s.snapshot.Turn.Display)
			if snapshot.Turn.Status == protocol.TurnRunning || snapshot.Turn.Status == protocol.TurnWaiting {
				snapshot.Turn.Progress = cloneProgress(s.snapshot.Turn.Progress)
			}
		}
	}
	if snapshot.ProjectCwd == "" {
		snapshot.ProjectCwd = s.snapshot.ProjectCwd
	}
	if snapshot.CreatedAt == "" {
		snapshot.CreatedAt = s.snapshot.CreatedAt
	}
	if snapshot.SessionTitle == "" {
		snapshot.SessionTitle = s.snapshot.SessionTitle
	}
	if snapshot.LastActivityAt == "" {
		snapshot.LastActivityAt = s.snapshot.LastActivityAt
	}
	snapshot.SteeringRequests = s.snapshot.SteeringRequests
	s.snapshot = cloneSnapshot(snapshot)
	return nil
}

// Publish assigns the next sequence number, updates the snapshot projection and
// broadcasts the event to every current subscriber.
func (s *EventStream) Publish(event protocol.Event) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return ErrEventStreamClosed
	}
	if event.SessionID == "" {
		event.SessionID = s.snapshot.SessionID
	}
	if event.SessionID != s.snapshot.SessionID {
		return protocol.ErrSessionMismatch
	}
	now := time.Now().UTC()
	event.StampMessageTime(now)
	event.Block = s.toolDetails.Record(event.RequestID, event.Block)
	if event.Kind == protocol.EventTurnProgress && (event.RequestID != s.snapshot.Turn.RequestID || (s.snapshot.Turn.Status != protocol.TurnRunning && s.snapshot.Turn.Status != protocol.TurnWaiting)) {
		return nil
	}
	switch event.Kind {
	case protocol.EventTurnStarted:
		if s.snapshot.SessionTitle == "" {
			s.snapshot.SessionTitle = protocol.SessionTitleFromInput(event.Text)
			event.SessionTitle = s.snapshot.SessionTitle
		}
		fallthrough
	case protocol.EventTurnCompleted, protocol.EventTurnFailed, protocol.EventActionRequired, protocol.EventSessionFailed, protocol.EventSessionStopped:
		s.snapshot.LastActivityAt = now.Format(time.RFC3339Nano)
		event.LastActivityAt = s.snapshot.LastActivityAt
	}
	s.applySubagent(event)
	event.BackgroundChild = event.Block != nil && event.Block.ParentToolUseID != "" && event.RequestID != s.snapshot.Turn.RequestID
	event.LateTurnContent = s.snapshot.Turn.RequestID != "" && event.RequestID != s.snapshot.Turn.RequestID &&
		(event.Kind == protocol.EventTextDelta || event.Kind == protocol.EventContentBlock)
	if event.Kind != protocol.EventSubagentTask && !event.BackgroundChild && !event.LateTurnContent {
		s.snapshot = applyEvent(s.snapshot, event)
		s.snapshot.Turn.AppendDisplay(event)
	}
	s.snapshot.Seq++
	event.Seq = s.snapshot.Seq
	for id, events := range s.subscribers {
		select {
		case events <- event:
		default:
			delete(s.subscribers, id)
			close(events)
		}
	}
	return nil
}

// PublishSteerPending records an input the host has sent to Claude.
func (s *EventStream) PublishSteerPending(requestID string, source protocol.InputSource, text string) error {
	if utf8.RuneCountInString(text) > protocol.DefaultToolPreviewMaxRunes {
		text = protocol.TruncatePreview(text, protocol.DefaultToolPreviewMaxRunes-1)
	}
	return s.Publish(protocol.Event{Kind: protocol.EventInputSteerPending, RequestID: requestID, Source: source, Text: text})
}

// ToolDetail returns data observed by this stream for the subscribed session.
func (s *EventStream) ToolDetail(requestID, toolUseID string) (protocol.ToolDetail, bool) {
	return s.toolDetails.Get(requestID, toolUseID)
}

// PublishQueue atomically advances the snapshot and publishes the same FIFO
// view to subscribers, so a concurrent Subscribe cannot miss the update.
func (s *EventStream) PublishQueue(items []protocol.QueuedRequest) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return ErrEventStreamClosed
	}
	queue := append([]protocol.QueuedRequest{}, items...)
	s.snapshot.QueuedRequests = append([]protocol.QueuedRequest{}, queue...)
	s.snapshot.QueueDepth = len(queue)
	for _, item := range queue {
		removeSteeringRequest(&s.snapshot, item.RequestID)
	}
	s.snapshot.Seq++
	event := protocol.Event{Kind: protocol.EventQueueChanged, SessionID: s.snapshot.SessionID, Seq: s.snapshot.Seq, Queue: &queue}
	for id, events := range s.subscribers {
		select {
		case events <- event:
		default:
			delete(s.subscribers, id)
			close(events)
		}
	}
	return nil
}

// Close closes all subscriber channels. It is idempotent.
func (s *EventStream) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	s.closed = true
	for id, events := range s.subscribers {
		delete(s.subscribers, id)
		close(events)
	}
}

func (s *EventStream) unsubscribe(id uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if events, ok := s.subscribers[id]; ok {
		delete(s.subscribers, id)
		close(events)
	}
}

func contextError(ctx context.Context) error {
	if ctx == nil {
		return nil
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
		return nil
	}
}

func removeSteeringRequest(snapshot *protocol.Snapshot, requestID string) {
	snapshot.SteeringRequests = slices.DeleteFunc(snapshot.SteeringRequests, func(item protocol.QueuedRequest) bool {
		return item.RequestID == requestID
	})
}

func applyEvent(snapshot protocol.Snapshot, event protocol.Event) protocol.Snapshot {
	switch event.Kind {
	case protocol.EventInputSteerPending:
		snapshot.QueuedRequests = slices.DeleteFunc(snapshot.QueuedRequests, func(item protocol.QueuedRequest) bool {
			return item.RequestID == event.RequestID
		})
		snapshot.QueueDepth = len(snapshot.QueuedRequests)
		removeSteeringRequest(&snapshot, event.RequestID)
		if len(snapshot.SteeringRequests) == 32 {
			snapshot.SteeringRequests = snapshot.SteeringRequests[1:]
		}
		snapshot.SteeringRequests = append(snapshot.SteeringRequests, protocol.QueuedRequest{RequestID: event.RequestID, Source: event.Source, Preview: event.Text})
		return snapshot
	case protocol.EventInputSteered:
		removeSteeringRequest(&snapshot, event.RequestID)
		return snapshot
	case protocol.EventTurnStarted, protocol.EventTurnCompleted, protocol.EventTurnFailed, protocol.EventSessionFailed, protocol.EventSessionStopped:
		snapshot.SteeringRequests = nil
	}
	if event.Kind == protocol.EventSessionDiagnostic {
		return snapshot
	}
	if event.Kind == protocol.EventTurnProgress {
		snapshot.Turn.Progress = cloneProgress(event.Progress)
		return snapshot
	}
	if event.Kind == protocol.EventTurnStarted || event.Kind == protocol.EventTurnCompleted || event.Kind == protocol.EventTurnFailed || event.Kind == protocol.EventSessionStopped || event.Kind == protocol.EventSessionFailed {
		snapshot.Turn.Progress = nil
	}
	if event.SessionStatus != "" {
		snapshot.SessionStatus = event.SessionStatus
	}
	if event.TurnStatus != "" {
		snapshot.Turn.Status = event.TurnStatus
	}
	if event.RequestID != "" {
		snapshot.Turn.RequestID = event.RequestID
	}
	if event.Source != "" {
		snapshot.Turn.Source = event.Source
	}
	if event.Kind == protocol.EventTurnStarted {
		snapshot.Turn.Historical = false
		snapshot.Turn.InputText = protocol.CurrentInputText(event.Text)
		snapshot.Turn.Message = ""
		snapshot.Turn.Error = nil
	}
	if event.Kind == protocol.EventTextDelta {
		snapshot.Turn.Message += event.Text
		if len(snapshot.Turn.Message) > protocol.MaxPromptBytes {
			const suffix = "\n[正文过长，后续内容请在电脑端查看]"
			clipped := snapshot.Turn.Message[:protocol.MaxPromptBytes-len(suffix)]
			for !utf8.ValidString(clipped) {
				clipped = clipped[:len(clipped)-1]
			}
			snapshot.Turn.Message = clipped + suffix
		}
	}
	if event.Error != nil {
		snapshot.Turn.Error = cloneError(event.Error)
	}
	if event.PermissionMode.IsKnown() {
		snapshot.PermissionMode = event.PermissionMode
	}
	if event.Kind == protocol.EventActionRequired {
		snapshot.Turn.PendingAction = clonePendingAction(event.PendingAction)
	} else if event.Kind == protocol.EventActionResolved || event.Kind == protocol.EventTurnStarted || event.Kind == protocol.EventTurnCompleted || event.Kind == protocol.EventTurnFailed {
		snapshot.Turn.PendingAction = nil
	}
	return snapshot
}

func cloneSnapshot(snapshot protocol.Snapshot) protocol.Snapshot {
	snapshot.SteeringRequests = slices.Clone(snapshot.SteeringRequests)
	snapshot.SubagentTasks = slices.Clone(snapshot.SubagentTasks)
	for i := range snapshot.SubagentTasks {
		task := &snapshot.SubagentTasks[i]
		task.Blocks = slices.Clone(task.Blocks)
		for j := range task.Blocks {
			if result := task.Blocks[j].IsError; result != nil {
				task.Blocks[j].IsError = protocol.BoolPointer(*result)
			}
		}
	}
	snapshot.Turn.Display = protocol.CloneTurnDisplay(snapshot.Turn.Display)
	snapshot.Turn.Progress = cloneProgress(snapshot.Turn.Progress)
	snapshot.SessionError = cloneError(snapshot.SessionError)
	snapshot.Turn.Error = cloneError(snapshot.Turn.Error)
	snapshot.Turn.PendingAction = clonePendingAction(snapshot.Turn.PendingAction)
	snapshot.QueuedRequests = append([]protocol.QueuedRequest(nil), snapshot.QueuedRequests...)
	return snapshot
}

func cloneError(value *protocol.ErrorInfo) *protocol.ErrorInfo {
	if value == nil {
		return nil
	}
	copy := *value
	return &copy
}

func clonePendingAction(value *protocol.PendingAction) *protocol.PendingAction {
	if value == nil {
		return nil
	}
	copy := *value
	copy.Questions = append([]protocol.Question(nil), value.Questions...)
	return &copy
}

func cloneProgress(p *protocol.TurnProgress) *protocol.TurnProgress {
	if p == nil {
		return nil
	}
	copy := *p
	return &copy
}
