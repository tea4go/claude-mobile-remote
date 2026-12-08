package pcremote

import "sync"

// CatalogChanges fans out invalidations without blocking a host operation on a phone.
type CatalogChanges struct {
	mu        sync.Mutex
	listeners map[chan struct{}]struct{}
}

func (h *CatalogChanges) Notify() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for listener := range h.listeners {
		select {
		case listener <- struct{}{}:
		default:
		}
	}
}

func (h *CatalogChanges) subscribe() (<-chan struct{}, func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.listeners == nil {
		h.listeners = make(map[chan struct{}]struct{})
	}
	ch := make(chan struct{}, 1)
	h.listeners[ch] = struct{}{}
	return ch, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		delete(h.listeners, ch)
		close(ch)
	}
}
