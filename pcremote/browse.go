package pcremote

import (
	"errors"
	"io"
	"os"
	"path/filepath"
)

// DirectoryBrowsingHost opts a session creator into browsing the PC filesystem.
type DirectoryBrowsingHost interface {
	AllowDirectoryBrowsing() bool
}

type directoryEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

type directoryListing struct {
	CurrentPath string           `json:"currentPath"`
	ParentPath  string           `json:"parentPath"`
	Entries     []directoryEntry `json:"entries"`
}

func resolveDirectory(path string) (string, error) {
	if !filepath.IsAbs(path) {
		return "", errors.New("absolute directory required")
	}
	return filepath.EvalSymlinks(path)
}

func browseDirectory(path string) (directoryListing, error) {
	if path == "" {
		var err error
		path, err = os.UserHomeDir()
		if err != nil {
			return directoryListing{}, err
		}
	}
	current, err := resolveDirectory(path)
	if err != nil {
		return directoryListing{}, err
	}
	entries, err := os.ReadDir(current)
	if err != nil {
		return directoryListing{}, err
	}
	listing := directoryListing{CurrentPath: current, Entries: make([]directoryEntry, 0)}
	if parent := filepath.Dir(current); parent != current {
		listing.ParentPath = parent
	}
	for _, entry := range entries {
		child := filepath.Join(current, entry.Name())
		isDir := entry.IsDir()
		if entry.Type()&os.ModeSymlink != 0 {
			info, err := os.Stat(child)
			isDir = err == nil && info.IsDir()
		}
		if isDir {
			listing.Entries = append(listing.Entries, directoryEntry{Name: entry.Name(), Path: child})
		}
	}
	return listing, nil
}

func canCreateInBrowsedDirectory(path string) bool {
	current, err := resolveDirectory(path)
	if err != nil || current != path {
		return false
	}
	dir, err := os.Open(path)
	if err != nil {
		return false
	}
	defer dir.Close()
	_, err = dir.ReadDir(1)
	return err == nil || errors.Is(err, io.EOF)
}
