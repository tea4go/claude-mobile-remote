package pcremote

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCatalogHistory(t *testing.T) {
	cfg := t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", cfg)
	cwd, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(cfg, "projects", strings.NewReplacer("/", "-", "_", "-", ".", "-").Replace(cwd))
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	ids := []string{}
	for i := 0; i < 7; i++ {
		id := fmt.Sprintf("00000000-0000-0000-0000-%012d", i+1)
		ids = append(ids, id)
		file := filepath.Join(dir, id+".jsonl")
		reported := cwd
		if i == 6 {
			reported = filepath.Join(cwd, "mobile")
		}
		data := fmt.Sprintf("{\"type\":\"user\",\"uuid\":\"a\",\"cwd\":%q,\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"one\"},{\"type\":\"image\",\"source\":{\"type\":\"base64\",\"media_type\":\"image/gif\",\"data\":\"R0lGODlh\"}}]}}\n", reported) +
			"{\"type\":\"assistant\",\"parentUuid\":\"a\",\"uuid\":\"b\",\"message\":{\"role\":\"assistant\",\"model\":\"test-model\",\"provider\":\"test-service\",\"content\":[{\"type\":\"thinking\",\"thinking\":\"plan\"},{\"type\":\"text\",\"text\":\"two\"},{\"type\":\"tool_use\",\"name\":\"Agent\",\"id\":\"agent-1\",\"input\":{\"description\":\"Inspect\"}}]}}\n"
		if err := os.WriteFile(file, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		at := time.Unix(int64(i+1), 0)
		if err := os.Chtimes(file, at, at); err != nil {
			t.Fatal(err)
		}
	}
	c, err := ReadCatalog([]string{ids[0], "missing"})
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Directories) != 1 || len(c.Directories[0].Sessions) != 6 || c.Directories[0].Sessions[5].SessionID != ids[0] || len(c.Unresolved) != 1 || c.Unresolved[0] != "missing" {
		t.Fatalf("%+v", c)
	}
	p, err := c.History(cwd, ids[6], "", 1)
	if err != nil || len(p.Messages) != 1 || len(p.Messages[0].Blocks) != 2 || p.Messages[0].Blocks[0].Thinking != "plan" || len(p.Messages[0].TextBlockPositions) != 1 || p.Messages[0].TextBlockPositions[0] != [2]int{1, 3} || p.Messages[0].Blocks[1].TitleSummary != "Inspect" || p.Messages[0].Model != "test-model" || p.Messages[0].Provider != "test-service" || p.Messages[0].Text != "two" || p.Before != "b" {
		t.Fatalf("%+v %v", p, err)
	}
	p, err = c.History(cwd, ids[6], p.Before, 1)
	if err != nil || len(p.Messages) != 1 || p.Messages[0].Text != "one" || len(p.Messages[0].Attachments) != 1 || p.Before != "" {
		t.Fatalf("%+v %v", p, err)
	}
	if _, err = c.History(cwd, ids[1], "", 1); err == nil {
		t.Fatal("unexpected hidden session")
	}
}

type catalogStatusHost struct{}

func (catalogStatusHost) CreateSession(context.Context, string) (string, error) { return "", nil }
func (catalogStatusHost) CatalogLiveStatuses() map[string]map[string]string {
	return map[string]map[string]string{"/active": {"same": "needCheck"}}
}

func TestCatalogStatusUsesScopedRuntimeEvidence(t *testing.T) {
	catalog := Catalog{Directories: []Directory{
		{Path: "/active", Sessions: []Summary{{SessionID: "same", Status: "interrupted"}}},
		{Path: "/other", Sessions: []Summary{{SessionID: "same", Status: "complete"}}},
	}}
	(&Service{creator: catalogStatusHost{}}).applyCatalogLiveStatuses(&catalog)
	if first, second := catalog.Directories[0].Sessions[0].Status, catalog.Directories[1].Sessions[0].Status; first != "needCheck" || second != "complete" {
		t.Fatalf("statuses = %q, %q", first, second)
	}
}

type unindexedHost struct{ catalogStatusHost }

func (unindexedHost) OwnsLiveSession(dir, id string) bool { return dir == "/active" && id == "same" }

func TestActiveDesktopSessionBeforeTranscriptIndex(t *testing.T) {
	catalog := Catalog{}
	(&Service{creator: unindexedHost{}}).applyCatalogLiveStatuses(&catalog)
	if len(catalog.Directories) != 1 || len(catalog.Directories[0].Sessions) != 1 || catalog.Directories[0].Sessions[0].Status != "needCheck" {
		t.Fatalf("missing active session: %#v", catalog.Directories)
	}
}
