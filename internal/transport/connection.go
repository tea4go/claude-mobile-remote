package transport

import (
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/tea4go/claude-mobile-remote/internal/channel"
	"github.com/tea4go/claude-mobile-remote/internal/pairing"
	"github.com/tea4go/claude-mobile-remote/protocol"
)

type connectionState uint8

const (
	stateConnected connectionState = iota
	stateAuthenticated
	stateSubscribed
	stateClosing
)

const (
	// 单条出站事件预算：最大合法 prompt + JSON envelope 余量。普通队列与
	// 提前缓存至少容纳两条该预算的事件，数量上限保持不变。
	outboundEventMaxBytes = protocol.MaxPromptBytes + 64*1024
	maxSnapshotBytes      = 12*protocol.MaxPromptBytes + 128*1024
	outboxMaxItems        = 64
	outboxMaxBytes        = 2 * outboundEventMaxBytes
	earlyMaxItems         = 32
	earlyMaxBytes         = 2 * outboundEventMaxBytes
	readLimitSlack        = 64 * 1024
)

type connection struct {
	server *Server
	socket *websocket.Conn

	context    context.Context
	cancel     context.CancelFunc
	done       chan struct{}
	once       sync.Once
	subMu      sync.Mutex
	probeMu    sync.Mutex
	probeTimer *time.Timer
	probeID    uint64

	state               connectionState
	version             int
	toolTitles          bool
	sessionID           string
	lease               *pairing.Lease
	subscriptionChannel *channel.Channel
	subscription        *channel.Subscription
	subscriptionDone    <-chan struct{}
	outbox              *outbox
	gate                *commandGate
	commandIDs          map[string]struct{}
	writerDone          chan struct{}
}

func newConnection(server *Server, socket *websocket.Conn) *connection {
	ctx, cancel := context.WithCancel(context.Background())
	queue := newOutbox(outboxMaxItems, outboxMaxBytes)
	return &connection{
		server:     server,
		socket:     socket,
		context:    ctx,
		cancel:     cancel,
		done:       make(chan struct{}),
		state:      stateConnected,
		version:    Version,
		outbox:     queue,
		gate:       newCommandGate(queue, earlyMaxItems, earlyMaxBytes),
		commandIDs: make(map[string]struct{}),
		writerDone: make(chan struct{}),
	}
}

func (c *connection) run() {
	defer close(c.done)
	defer c.cancelProbe()
	defer func() {
		c.server.setSubscribed(c, "")
		c.server.recordConnectionEvent(c.sessionID, "disconnected")
	}()
	c.socket.SetReadLimit(c.server.config.ReadLimit + readLimitSlack)
	_ = c.socket.SetReadDeadline(time.Now().Add(c.server.config.AuthTimeout))
	go c.writeLoop()
	go c.keepAlive()
	c.readLoop()
	if c.subscription != nil {
		c.subscription.Cancel()
	}
	if c.lease != nil {
		c.lease.Close()
	}
	c.cancel()
	c.outbox.Close()
	select {
	case <-c.writerDone:
	case <-time.After(c.server.config.CloseTimeout):
	}
	_ = c.socket.Close()
}

func (c *connection) readLoop() {
	for {
		messageType, data, err := c.socket.ReadMessage()
		if err != nil {
			var networkError net.Error
			if errors.As(err, &networkError) && networkError.Timeout() {
				code := "idle_timeout"
				if c.state == stateConnected {
					code = "auth_timeout"
				}
				if c.state == stateAuthenticated {
					code = "subscribe_timeout"
				}
				c.server.recordConnectionEvent(c.sessionID, code)
			}
			return
		}
		if int64(len(data)) > c.server.config.ReadLimit {
			c.fail(CodeMessageTooLarge, "message is too large")
			return
		}
		if messageType != websocket.TextMessage {
			c.fail(CodeInvalidMessage, "text messages are required")
			return
		}
		envelope, err := DecodeEnvelope(data)
		if err != nil {
			c.fail(CodeInvalidJSON, "invalid JSON message")
			return
		}
		if err := ValidateEnvelope(envelope); err != nil {
			var protocolErr *ProtocolError
			if errors.As(err, &protocolErr) {
				c.fail(protocolErr.Code, protocolErr.Message)
			} else {
				c.fail(CodeInvalidMessage, "invalid protocol message")
			}
			return
		}
		if c.state == stateConnected {
			c.version = envelope.Version
		} else if envelope.Version != c.version {
			c.fail(CodeUnsupportedVersion, "protocol version changed during connection")
			return
		}
		switch c.state {
		case stateConnected:
			if envelope.Type != TypeHello {
				c.fail(CodeInvalidState, "hello is required")
				return
			}
			if !c.handleHello(envelope) {
				return
			}
		case stateAuthenticated:
			if envelope.Type != TypeSubscribe || !c.handleSubscribe(envelope) {
				c.fail(CodeInvalidState, "invalid connection state")
				return
			}
		case stateSubscribed:
			if envelope.Type == TypeToolDetailGet && envelope.SessionID == c.sessionID {
				var payload ToolDetailRequestPayload
				if DecodePayload(envelope, &payload) != nil {
					return
				}
				result := ToolDetailResultPayload{ToolUseID: payload.ToolUseID}
				if detail, ok := c.subscriptionChannel.ToolDetail(c.sessionID, envelope.RequestID, payload.ToolUseID); ok && detail.Valid() {
					result.Detail = &detail
				}
				if c.enqueue(TypeToolDetailResult, envelope.CommandID, envelope.RequestID, 0, result) != nil {
					return
				}
				continue
			}
			if envelope.Type == TypePing && envelope.SessionID == c.sessionID {
				c.server.recordConnectionEvent(c.sessionID, "ping_received")
				if c.enqueue(TypePong, "", "", 0, struct{}{}) != nil {
					c.server.recordConnectionEvent(c.sessionID, "pong_queue_failed")
					return
				}
				continue
			}
			if envelope.Type == TypeImageGet && envelope.SessionID == c.sessionID {
				var payload ImageRequestPayload
				if DecodePayload(envelope, &payload) != nil {
					return
				}
				image, err := readStagedImage(filepath.Join(os.TempDir(), "cmr-attachments"), c.sessionID, payload.Ref)
				result := ImageResultPayload{Ref: payload.Ref}
				if err == nil {
					result.Image = &image
				}
				if c.enqueue(TypeImageResult, "", "", 0, result) != nil {
					return
				}
				continue
			}
			if envelope.Type == TypeUnsubscribe {
				if !c.handleUnsubscribe(envelope) {
					return
				}
				continue
			}
			if envelope.Type != TypeCommand {
				if envelope.Type == TypeCreateSession || envelope.Type == TypeStopSession {
					if !c.handleManagement(envelope) {
						return
					}
					continue
				}
				c.fail(CodeInvalidState, "message is not allowed while subscribed")
				return
			}
			if !c.handleCommand(envelope) {
				return
			}
		default:
			return
		}
	}
}

func (c *connection) handleManagement(envelope Envelope) bool {
	if envelope.SessionID != c.sessionID || c.subscription == nil {
		c.fail(CodeInvalidState, "invalid connection state")
		return false
	}
	result := ManagementResultPayload{}
	if c.server.isShuttingDown() || c.server.config.Management == nil {
		result.Code = CodeSessionUnavailable
		result.Message = "session unavailable"
	} else if envelope.Type == TypeCreateSession {
		created, err := c.server.config.Management.CreateSession(c.context, c.sessionID, envelope.CommandID)
		if err != nil {
			result.Code, result.Message = managementError(err)
		} else {
			result.Accepted = true
			result.Pairing = &created
		}
	} else {
		if err := c.server.config.Management.StopSession(c.context, c.sessionID); err != nil {
			result.Code, result.Message = managementError(err)
		} else {
			result.Accepted = true
		}
	}
	resultType := TypeCreateSessionResult
	if envelope.Type == TypeStopSession {
		resultType = TypeStopSessionResult
	}
	return c.enqueue(resultType, envelope.CommandID, "", 0, result) == nil
}

func managementError(err error) (string, string) {
	var protocolErr *ProtocolError
	if errors.As(err, &protocolErr) {
		return protocolErr.Code, protocolErr.Message
	}
	return CodeInternal, "management operation failed"
}

func (c *connection) handleUnsubscribe(envelope Envelope) bool {
	if envelope.SessionID != c.sessionID || c.subscription == nil {
		c.fail(CodeInvalidState, "invalid connection state")
		return false
	}
	c.subMu.Lock()
	pumpDone := c.subscriptionDone
	c.subscription.Cancel()
	c.subMu.Unlock()
	if pumpDone != nil {
		select {
		case <-pumpDone:
		case <-c.context.Done():
			return false
		}
	}
	c.subMu.Lock()
	c.subscriptionDone = nil
	c.subMu.Unlock()
	c.subscription = nil
	c.subscriptionChannel = nil
	c.server.setSubscribed(c, "")
	c.server.recordConnectionEvent(c.sessionID, "unsubscribed")
	c.socket.SetPongHandler(func(string) error { return nil })
	_ = c.socket.SetReadDeadline(time.Now().Add(4 * time.Second))
	c.state = stateAuthenticated
	return c.enqueue(TypeUnsubscribed, "", "", 0, struct{}{}) == nil
}

func (c *connection) handleCommand(envelope Envelope) bool {
	if envelope.SessionID != c.sessionID {
		c.fail(CodeInvalidState, "invalid connection state")
		return false
	}
	var payload CommandPayload
	if err := DecodePayload(envelope, &payload); err != nil {
		c.fail(CodeInvalidCommand, "invalid command")
		return true
	}
	if c.server.isShuttingDown() {
		return c.enqueue(TypeCommandResult, envelope.CommandID, "", 0, CommandResultPayload{
			Accepted: false,
			Code:     CodeSessionUnavailable,
			Message:  "session unavailable",
		}) == nil
	}
	if _, duplicate := c.commandIDs[envelope.CommandID]; duplicate {
		return c.enqueue(TypeCommandResult, envelope.CommandID, "", 0, CommandResultPayload{
			Accepted: false,
			Code:     CodeDuplicateCommandID,
			Message:  "duplicate command ID",
		}) == nil
	}
	c.commandIDs[envelope.CommandID] = struct{}{}
	if err := c.gate.Begin(envelope.CommandID); err != nil {
		c.shutdown()
		return false
	}

	requestID, refs, commandErr := c.dispatchCommand(payload)
	resultPayload := CommandResultPayload{Accepted: commandErr == nil}
	if c.version >= 10 && commandErr == nil {
		resultPayload.ImageRefs = refs
	}
	resultRequestID := requestID
	if commandErr != nil {
		resultRequestID = ""
		resultPayload.Code, resultPayload.Message = commandError(commandErr)
	}
	envelopeResult, err := NewEnvelope(TypeCommandResult, c.sessionID, envelope.CommandID, resultRequestID, 0, resultPayload)
	if err != nil {
		c.shutdown()
		return false
	}
	envelopeResult.Version = c.version
	encoded, err := EncodeEnvelope(envelopeResult)
	if err != nil || c.gate.Finish(encoded) != nil {
		c.shutdown()
		return false
	}
	return true
}

// dispatchCommand turns one validated command into exactly one Channel call and
// reports the request ID an accepted result has to acknowledge. Every branch
// goes through the Channel, so the transport never touches the SDK or the
// pending permission callback itself.
func (c *connection) dispatchCommand(payload CommandPayload) (string, []string, error) {
	switch payload.Kind {
	case CommandSendAttachments:
		prompt, paths, cleanup, err := stageAttachments(filepath.Join(os.TempDir(), "cmr-attachments"), payload.Text, payload.Attachments)
		if err != nil {
			return "", nil, err
		}
		var refs []string
		if c.version >= 10 {
			refs, err = registerStagedImages(c.sessionID, paths, payload.Attachments)
			if err != nil {
				cleanup()
				return "", nil, err
			}
		}
		requestID, err := c.subscriptionChannel.SubmitInput(c.context, protocol.Input{SessionID: c.sessionID, Source: protocol.InputMobile, Text: prompt, Display: &protocol.InputDisplay{Text: payload.Text, Attachments: payload.Attachments, StagedPaths: paths}})
		if err != nil {
			cleanup()
		}
		return requestID, refs, err
	case CommandSendText:
		id, err := c.subscriptionChannel.SubmitText(c.context, c.sessionID, payload.Text)
		return id, nil, err
	case CommandResolveAction:
		id, err := c.resolveAction(payload)
		return id, nil, err
	case CommandCancelTurn:
		return payload.RequestID, nil, c.subscriptionChannel.CancelTurn(c.context, c.sessionID, payload.RequestID)
	case CommandCancelQueued:
		return payload.RequestID, nil, c.subscriptionChannel.CancelQueued(c.context, c.sessionID, payload.RequestID)
	case CommandSteerQueued:
		return payload.RequestID, nil, c.subscriptionChannel.SteerQueued(c.context, c.sessionID, payload.RequestID)
	case CommandSetPermissionMode:
		return c.sessionID, nil, c.subscriptionChannel.SetPermissionMode(c.context, c.sessionID, payload.PermissionMode)
	default:
		return "", nil, protocolError(CodeInvalidCommand, "unknown command kind")
	}
}

// resolveAction matches the resolution against the action currently pending in
// the session before handing it to the Controller, as required by design §4.5.
// The Controller still re-checks atomically: this pass only keeps malformed or
// stale resolutions away from the permission callback, and it decides which
// request ID the acknowledgement carries.
func (c *connection) resolveAction(payload CommandPayload) (string, error) {
	snapshot, err := c.subscriptionChannel.Snapshot(c.context, c.sessionID)
	if err != nil {
		return "", err
	}
	action := snapshot.Turn.PendingAction
	if action == nil {
		return "", protocolError(CodeActionNotPending, "action is no longer pending")
	}
	if err := ValidateActionResolution(*action, c.server.config.ServiceConfig, payload); err != nil {
		return "", err
	}
	decision, answers := sessionResolution(payload)
	if err := c.subscriptionChannel.ResolveAction(c.context, c.sessionID, payload.ActionID, decision, answers); err != nil {
		return "", err
	}
	return action.RequestID, nil
}

// sessionResolution lifts the resolution out of the command payload. The types
// now come straight from protocol, so there is no enum translation left; it only
// deep-copies the answers so a later mutation of the payload cannot alias the
// slice handed to the Controller.
func sessionResolution(payload CommandPayload) (protocol.ActionDecision, []protocol.QuestionAnswer) {
	if payload.Decision != "" {
		return payload.Decision, nil
	}
	if len(payload.Answers) == 0 {
		return "", nil
	}
	answers := make([]protocol.QuestionAnswer, 0, len(payload.Answers))
	for _, answer := range payload.Answers {
		answers = append(answers, protocol.QuestionAnswer{
			QuestionID: answer.QuestionID,
			Values:     append([]string(nil), answer.Values...),
		})
	}
	return "", answers
}

func commandError(err error) (string, string) {
	// A ProtocolError already carries the exact §4.5 code decided upstream, so it
	// must win over the sentinel mapping below.
	var protocolErr *ProtocolError
	if errors.As(err, &protocolErr) {
		return protocolErr.Code, protocolErr.Message
	}
	switch {
	case errors.Is(err, protocol.ErrInvalidInput):
		return CodeInvalidCommand, "invalid command"
	case errors.Is(err, protocol.ErrQueueFull):
		return CodeQueueFull, "input queue full"
	case errors.Is(err, protocol.ErrActionNotPending):
		return CodeActionNotPending, "action is no longer pending"
	case errors.Is(err, protocol.ErrInvalidAction):
		return CodeInvalidAction, "invalid action resolution"
	case errors.Is(err, protocol.ErrInvalidAnswer):
		return CodeInvalidAnswer, "invalid answer"
	case errors.Is(err, protocol.ErrTurnNotCancellable):
		return CodeTurnNotCancellable, "turn cannot be cancelled"
	case errors.Is(err, protocol.ErrRequestNotQueued):
		return CodeRequestNotQueued, "request is not queued"
	case errors.Is(err, protocol.ErrSessionMismatch), errors.Is(err, protocol.ErrSessionUnavailable):
		return CodeSessionUnavailable, "session unavailable"
	default:
		return CodeInternal, "internal error"
	}
}

func (c *connection) handleHello(envelope Envelope) bool {
	var payload HelloPayload
	if DecodePayload(envelope, &payload) != nil {
		c.server.recordConnectionEvent(envelope.SessionID, "authentication_rejected")
		c.fail(CodeUnauthorized, "unauthorized")
		return false
	}
	lease, err := c.server.authenticator.Authenticate(envelope.SessionID, payload.PairToken)
	if err != nil {
		c.server.recordConnectionEvent(envelope.SessionID, "authentication_rejected")
		c.fail(CodeUnauthorized, "unauthorized")
		return false
	}
	c.lease = lease
	c.sessionID = envelope.SessionID
	c.state = stateAuthenticated
	c.server.recordConnectionEvent(c.sessionID, "authenticated")
	_ = c.socket.SetReadDeadline(time.Now().Add(4 * time.Second))
	go func() {
		select {
		case <-lease.Done():
			c.shutdown()
		case <-c.context.Done():
		}
	}()
	return c.enqueue(TypeHelloAck, "", "", 0, struct{}{}) == nil
}

func (c *connection) handleSubscribe(envelope Envelope) bool {
	if envelope.SessionID != c.sessionID {
		return false
	}
	sessionChannel, ok := c.server.registry.Get(envelope.SessionID)
	if !ok {
		return false
	}
	subscription, err := sessionChannel.OpenSubscription(c.context, outboxMaxItems)
	if err != nil {
		return false
	}
	c.subscriptionChannel = sessionChannel
	c.subscription = subscription
	c.state = stateSubscribed
	if err := c.enqueue(TypeSubscribed, "", "", 0, struct{}{}); err != nil {
		return false
	}
	snapshot := subscription.Snapshot
	if c.version < subagentVersion {
		snapshot.SubagentTasks = nil
	} else {
		snapshot.SubagentTasks = slices.Clone(snapshot.SubagentTasks)
		for i := range snapshot.SubagentTasks {
			task := &snapshot.SubagentTasks[i]
			task.Blocks = slices.Clone(task.Blocks)
			for j := range task.Blocks {
				task.Blocks[j] = *c.toolBlockForVersion(&task.Blocks[j])
			}
		}
	}
	if c.version < 11 && snapshot.Turn.Historical {
		snapshot.Turn = protocol.TurnSnapshot{Status: protocol.TurnIdle}
	}
	if c.version < steerPendingVersion {
		snapshot.SteeringRequests = nil
	}
	if c.version < messageTimeVersion {
		snapshot.Turn.InputAt = ""
		snapshot.Turn.ReplyAt = ""
	}
	if c.version < 9 {
		snapshot.Turn.Display = nil
	} else if display := snapshot.Turn.Display; display != nil {
		projected := &protocol.TurnDisplay{Items: make([]protocol.TurnDisplayItem, 0, len(display.Items)), Truncated: display.Truncated}
		for _, item := range display.Items {
			if item.Block != nil && item.Block.ParentToolUseID != "" && c.version < toolDetailVersion {
				continue
			}
			if c.version < toolDetailVersion {
				item.Model = ""
			}
			if c.version < messageTimeVersion {
				item.MessageAt = ""
			}
			item.Block = c.toolBlockForVersion(item.Block)
			projected.Items = append(projected.Items, item)
		}
		snapshot.Turn.Display = projected
	}
	snapshot.CanSteerQueue = c.version >= 8 && sessionChannel.CanSteerQueue()
	if c.version < 7 || (c.version < 11 && snapshot.Turn.Status != protocol.TurnRunning && snapshot.Turn.Status != protocol.TurnWaiting) {
		snapshot.Turn.InputText = ""
	}
	if c.version < 5 {
		snapshot.Turn.Progress = nil
	}
	if c.version == Version {
		snapshot.ProjectCwd = ""
		snapshot.SessionTitle = ""
		snapshot.CreatedAt = ""
		snapshot.LastActivityAt = ""
	}
	if err := c.enqueue(TypeSnapshot, "", "", snapshot.Seq, SnapshotPayload{
		ConnectionStatus: "subscribed",
		Snapshot:         snapshot,
	}); err != nil {
		return false
	}
	c.server.setSubscribed(c, c.sessionID)
	c.server.recordConnectionEvent(c.sessionID, "subscribed")
	if c.server.config.OnSubscribed != nil {
		go c.server.config.OnSubscribed(c.sessionID)
	}
	_ = c.socket.SetReadDeadline(time.Now().Add(c.server.config.IdleTimeout))
	c.socket.SetPongHandler(func(payload string) error {
		c.ackProbe(payload)
		return c.socket.SetReadDeadline(time.Now().Add(c.server.config.IdleTimeout))
	})
	pumpDone := make(chan struct{})
	c.subMu.Lock()
	c.subscriptionDone = pumpDone
	c.subMu.Unlock()
	go func() {
		defer close(pumpDone)
		c.forwardSubscription(subscription)
	}()
	return true
}

func (c *connection) forwardSubscription(subscription *channel.Subscription) {
	events := subscription.Events
	errorsChannel := subscription.Errors
	sourceClosed := false
	for events != nil || errorsChannel != nil {
		select {
		case <-c.context.Done():
			return
		case err, ok := <-errorsChannel:
			if !ok {
				errorsChannel = nil
				continue
			}
			if errors.Is(err, channel.ErrSubscriptionClosed) {
				// The source may have closed while validated events are still
				// buffered. Drain them before the server flushes the outbox.
				sourceClosed = true
				errorsChannel = nil
				continue
			}
			c.shutdown()
			return
		case event, ok := <-events:
			if !ok {
				events = nil
				continue
			}
			envelope, err := c.outboundEvent(event)
			if err != nil {
				c.shutdown()
				return
			}
			data, err := EncodeEnvelope(envelope)
			if err != nil {
				c.shutdown()
				return
			}
			var enqueueErr error
			if c.version >= 8 && len(event.Images) > 0 {
				fallback := event
				fallback.ImagesOmitted += len(fallback.Images)
				fallback.Images = nil
				fallbackEnvelope, fallbackErr := c.outboundEvent(fallback)
				if fallbackErr == nil {
					var fallbackData []byte
					fallbackData, fallbackErr = EncodeEnvelope(fallbackEnvelope)
					if fallbackErr == nil {
						enqueueErr = c.gate.EnqueueDisplayEvent(data, fallbackData)
					}
				}
				if fallbackErr != nil {
					enqueueErr = fallbackErr
				}
			} else {
				enqueueErr = c.gate.EnqueueEvent(data)
			}
			if enqueueErr != nil {
				c.shutdown()
				return
			}
		}
	}
	if sourceClosed && !c.server.isShuttingDown() {
		c.outbox.Close()
		select {
		case <-c.writerDone:
		case <-time.After(c.server.config.CloseTimeout):
		}
		c.shutdown()
	}
}

// outboundEvent maps one domain event onto the wire message that carries it.
// The unsupported notice owns a separate envelope type (B2 §4.2), so it is
// translated here rather than pushed through validateEvent, which refuses it as
// an ordinary event by design; only the fixed code travels, never the event's
// session fields. Every other kind keeps the outbound semantics check: an
// illegal event is an internal error and only closes this connection.
func (c *connection) outboundEvent(event protocol.Event) (Envelope, error) {
	if c.version < 8 {
		event.Images = nil
		event.ImagesOmitted = 0
	}
	if (c.version < 8 && event.Kind == protocol.EventQueueChanged) || (c.version < 12 && event.Kind == protocol.EventInputSteered) ||
		(c.version < steerPendingVersion && event.Kind == protocol.EventInputSteerPending) {
		if err := validateEvent(event); err != nil {
			return Envelope{}, err
		}
		event = protocol.Event{Kind: protocol.EventUnsupported, Seq: event.Seq, Code: protocol.UnsupportedUnknownSubtype}
	}
	if c.version < 5 && (event.Kind == protocol.EventTurnProgress || event.Kind == protocol.EventSessionDiagnostic) {
		if err := validateEvent(event); err != nil {
			return Envelope{}, err
		}
		event = protocol.Event{Kind: protocol.EventUnsupported, Seq: event.Seq, RequestID: event.RequestID, Code: protocol.UnsupportedUnknownSubtype}
	}
	if (c.version < subagentVersion && (event.Kind == protocol.EventSubagentTask || event.BackgroundChild || event.LateTurnContent)) ||
		(c.version < toolDetailVersion && event.Block != nil && event.Block.ParentToolUseID != "") {
		if err := validateEvent(event); err != nil {
			return Envelope{}, err
		}
		event = protocol.Event{Kind: protocol.EventUnsupported, Seq: event.Seq, RequestID: event.RequestID, Code: protocol.UnsupportedUnknownSubtype}
	}
	if event.Kind == protocol.EventUnsupported {
		if !event.Code.IsKnown() {
			return Envelope{}, ErrInvalidMessage
		}
		envelope, err := NewEnvelope(TypeUnsupported, c.sessionID, "", event.RequestID, event.Seq, UnsupportedPayload{Code: event.Code})
		envelope.Version = c.version
		return envelope, err
	}
	if err := validateEvent(event); err != nil {
		return Envelope{}, err
	}
	event.Block = c.toolBlockForVersion(event.Block)
	if c.version < toolDetailVersion {
		event.Model = ""
	}
	if c.version < messageTimeVersion {
		event.MessageAt = ""
	}
	if c.version == Version {
		event.SessionTitle = ""
		event.LastActivityAt = ""
	}
	envelope, err := NewEnvelope(TypeEvent, c.sessionID, "", event.RequestID, event.Seq, EventPayload{Event: event})
	envelope.Version = c.version
	return envelope, err
}

func (c *connection) toolBlockForVersion(block *protocol.ContentBlock) *protocol.ContentBlock {
	version := c.version
	if block == nil {
		return nil
	}
	copy := *block
	if version < toolDetailVersion || !c.toolTitles {
		copy.TitleSummary = ""
	}
	if version < 4 || version >= toolDetailVersion {
		copy.Output = ""
		copy.Truncated = false
	}
	if version < toolDetailVersion {
		copy.DetailAvailable = false
		copy.ParentToolUseID = ""
	}
	return &copy
}

func (c *connection) enqueue(messageType MessageType, commandID, requestID string, seq uint64, payload any) error {
	envelope, err := NewEnvelope(messageType, c.sessionID, commandID, requestID, seq, payload)
	if err != nil {
		return err
	}
	envelope.Version = c.version
	data, err := EncodeEnvelope(envelope)
	if err != nil {
		return err
	}
	if messageType == TypeSnapshot || messageType == TypeImageResult || messageType == TypeToolDetailResult {
		return c.outbox.EnqueueSnapshot(data)
	}
	if messageType == TypePong {
		return c.outbox.enqueue(data, false, envelope.SessionID)
	}
	return c.outbox.Enqueue(data)
}

func (c *connection) fail(code, message string) {
	_ = c.enqueue(TypeError, "", "", 0, newErrorPayload(code, message))
}

func (c *connection) writeLoop() {
	defer close(c.writerDone)
	for {
		item, ok := c.outbox.Next()
		if !ok {
			return
		}
		err := c.socket.WriteMessage(websocket.TextMessage, item.data)
		if item.pongSession != "" {
			code := "pong_written"
			if err != nil {
				code = "pong_write_failed"
			}
			c.server.recordConnectionEvent(item.pongSession, code)
		}
		if err != nil {
			return
		}
	}
}

func (c *connection) keepAlive() {
	ticker := time.NewTicker(c.server.config.HeartbeatInterval)
	defer ticker.Stop()
	for {
		select {
		case <-c.context.Done():
			return
		case <-ticker.C:
			if err := c.socket.WriteControl(websocket.PingMessage, nil, time.Now().Add(time.Second)); err != nil {
				c.shutdown()
				return
			}
		}
	}
}

func (c *connection) shutdown() {
	c.once.Do(func() {
		c.cancel()
		_ = c.socket.Close()
	})
}

func (c *connection) gracefulShutdown(ctx context.Context) error {
	c.subMu.Lock()
	pumpDone := c.subscriptionDone
	c.subMu.Unlock()
	if pumpDone != nil {
		select {
		case <-pumpDone:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	c.outbox.Close()
	select {
	case <-c.writerDone:
	case <-ctx.Done():
		return ctx.Err()
	}
	c.once.Do(func() {
		c.cancel()
		_ = c.socket.Close()
	})
	return nil
}
