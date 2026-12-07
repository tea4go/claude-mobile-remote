package pcremote

import (
	"context"
	"os"
	"slices"
	"sort"
	"time"
)

// SessionCreator uses the desktop host's session manager to create a session.
type SessionCreator interface {
	CreateSession(context.Context, string) (string, error)
}

type createKey struct {
	device, request string
}

type createResult struct {
	Directory string `json:"directory"`
	SessionID string `json:"sessionId,omitempty"`
	Error     string `json:"-"`
	indexed   bool
	createdAt int64
}

func (s *Service) createStatus(device, id string, r map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	result, ok := s.creations[createKey{device, id}]
	switch {
	case !ok:
		r["error"] = "create_unknown"
	case result.Error != "":
		r["error"] = result.Error
	case result.SessionID == "":
		r["error"] = "create_pending"
	default:
		r["data"] = result
	}
}

func (s *Service) create(ctx context.Context, device string, req request, catalog Catalog, r map[string]any, browsedDirectory string) {
	if s.creator == nil {
		r["error"] = "create_unavailable"
		return
	}
	key := createKey{device, req.RequestID}
	s.mu.Lock()
	_, exists := s.creations[key]
	s.mu.Unlock()
	if exists {
		s.createStatus(device, req.RequestID, r)
		return
	}
	listed := false
	for _, dir := range catalog.Directories {
		if dir.Path == req.Directory {
			listed = true
			break
		}
	}
	if !listed && (browsedDirectory == "" || browsedDirectory != req.Directory || !canCreateInBrowsedDirectory(req.Directory)) {
		r["error"] = "directory_unavailable"
		return
	}
	info, err := os.Stat(req.Directory)
	if err != nil || !info.IsDir() {
		r["error"] = "directory_unavailable"
		return
	}
	s.mu.Lock()
	if _, active := s.grants[device]; !active || s.closed {
		s.mu.Unlock()
		r["error"] = "authorization_failed"
		return
	}
	_, exists = s.creations[key]
	if !exists {
		s.creations[key] = createResult{Directory: req.Directory}
	}
	s.mu.Unlock()
	if exists {
		s.createStatus(device, req.RequestID, r)
		return
	}
	id, err := s.creator.CreateSession(context.WithoutCancel(ctx), req.Directory)
	result := createResult{Directory: req.Directory, SessionID: id, createdAt: time.Now().UnixMilli()}
	if err != nil || id == "" {
		result.Error = "create_failed"
	}
	s.mu.Lock()
	s.creations[key] = result
	s.mu.Unlock()
	s.createStatus(device, req.RequestID, r)
}

// includeCreated fills gaps while the host has not yet written a transcript.
func (s *Service) includeCreated(device string, catalog *Catalog) {
	s.mu.Lock()
	defer s.mu.Unlock()
	pending := make(map[string]createResult)
	for key, result := range s.creations {
		if key.device != device || result.Error != "" || result.SessionID == "" || result.indexed {
			continue
		}
		if _, found := catalog.locations[result.SessionID]; found {
			result.indexed = true
			s.creations[key] = result
			continue
		}
		pending[result.SessionID] = result
	}
	unresolved := catalog.Unresolved[:0]
	for _, id := range catalog.Unresolved {
		result, ok := pending[id]
		path := result.Directory
		if !ok {
			unresolved = append(unresolved, id)
			continue
		}
		if owner, ok := s.creator.(LiveOwnership); ok && !owner.OwnsLiveSession(path, id) {
			continue
		}
		index := slices.IndexFunc(catalog.Directories, func(dir Directory) bool { return dir.Path == path })
		if index < 0 {
			catalog.Directories = append(catalog.Directories, Directory{Path: path})
			index = len(catalog.Directories) - 1
		}
		dir := &catalog.Directories[index]
		dir.Sessions = append(dir.Sessions, Summary{SessionID: id, Title: "新会话", LastModified: result.createdAt})
		if catalog.drafts == nil {
			catalog.drafts = make(map[string]string)
		}
		catalog.drafts[id] = path
	}
	catalog.Unresolved = unresolved
	sort.Slice(catalog.Directories, func(i, j int) bool { return catalog.Directories[i].Path < catalog.Directories[j].Path })
}
