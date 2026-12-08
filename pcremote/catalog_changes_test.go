package pcremote

import "testing"

func TestCatalogChangesCoalescePerSubscriber(t *testing.T) {
	var hub CatalogChanges
	first, stop := hub.subscribe()
	second, finish := hub.subscribe()
	defer finish()
	hub.Notify()
	hub.Notify()
	if len(first) != 1 || len(second) != 1 {
		t.Fatal("expected one invalidation per listener")
	}
	<-first
	stop()
	hub.Notify()
	if _, ok := <-first; ok {
		t.Fatal("removed subscriber received notification")
	}
}
