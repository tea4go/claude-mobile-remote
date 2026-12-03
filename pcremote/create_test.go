package pcremote

import (
	"context"
	"path/filepath"
	"testing"
)

type testCreator func(context.Context, string) (string, error)

func (f testCreator) CreateSession(ctx context.Context, dir string) (string, error) {
	return f(ctx, dir)
}

func TestCreateDeduplicatesByDevice(t *testing.T) {
	dir := t.TempDir()
	calls := 0
	creator := testCreator(func(_ context.Context, path string) (string, error) {
		if path != dir {
			t.Fatal("invalid path dispatched")
		}
		calls++
		return "session", nil
	})
	s, err := NewServiceWithCreator("pc", filepath.Join(dir, "devices"), creator)
	if err != nil {
		t.Fatal(err)
	}
	s.grants["first"] = "digest"
	s.grants["second"] = "digest"
	req := request{RequestID: "same", Directory: dir}
	get := func(device string, c Catalog) map[string]any {
		response := map[string]any{}
		s.create(context.Background(), device, req, c, response)
		return response
	}
	if result := get("first", Catalog{}); result["error"] != "directory_unavailable" {
		t.Fatal(result)
	}
	catalog := Catalog{Directories: []Directory{{Path: dir}}}
	for _, device := range []string{"first", "first", "second"} {
		if result := get(device, catalog); result["data"] != (createResult{Directory: dir, SessionID: "session"}) {
			t.Fatal(result)
		}
	}
	if calls != 2 {
		t.Fatalf("host called %d times", calls)
	}
	response := map[string]any{}
	s.createStatus("first", "same", response)
	if response["data"] != (createResult{Directory: dir, SessionID: "session"}) {
		t.Fatal(response)
	}
}
