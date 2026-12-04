package offlinefs

import (
	"errors"
	"io/fs"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"
)

// FileChangeEventName is the Wails v3 event emitted on external filesystem changes.
const FileChangeEventName = "offlinefs:changed"

// FileChangeEvent describes an external modification inside a mounted local folder.
type FileChangeEvent struct {
	MountID string `json:"mountId"`
	Path    string `json:"path"`
	Op      string `json:"op"`
}

type mountWatcher struct {
	watcher *fsnotify.Watcher
	stopCh  chan struct{}
	once    sync.Once
}

func (mw *mountWatcher) stop() {
	mw.once.Do(func() {
		close(mw.stopCh)
		_ = mw.watcher.Close()
	})
}

// ServiceShutdown closes all active fsnotify watchers when the Wails app exits.
func (s *Service) ServiceShutdown() error {
	s.watchMu.Lock()
	defer s.watchMu.Unlock()
	for id, mw := range s.watchers {
		mw.stop()
		delete(s.watchers, id)
	}
	return nil
}

// WatchDirectory starts watching rootDir (recursively) for external changes (Git, Syncthing, external editors).
func (s *Service) WatchDirectory(mountID, rootDir string) error {
	cleanID := strings.TrimSpace(mountID)
	if cleanID == "" {
		return errors.New("mountId is required")
	}

	cleanRoot, err := resolveRootDir(rootDir)
	if err != nil {
		return err
	}

	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		return err
	}

	if err := addWatchRecursive(watcher, cleanRoot); err != nil {
		_ = watcher.Close()
		return err
	}

	mw := &mountWatcher{
		watcher: watcher,
		stopCh:  make(chan struct{}),
	}

	s.watchMu.Lock()
	if s.watchers == nil {
		s.watchers = make(map[string]*mountWatcher)
	}
	if prev, exists := s.watchers[cleanID]; exists {
		prev.stop()
	}
	s.watchers[cleanID] = mw
	s.watchMu.Unlock()

	go s.runWatchLoop(cleanID, cleanRoot, mw)
	return nil
}

// UnwatchDirectory stops watching a mounted directory.
func (s *Service) UnwatchDirectory(mountID string) error {
	s.watchMu.Lock()
	defer s.watchMu.Unlock()
	if mw, ok := s.watchers[mountID]; ok {
		mw.stop()
		delete(s.watchers, mountID)
	}
	return nil
}

func (s *Service) runWatchLoop(mountID, cleanRoot string, mw *mountWatcher) {
	const debounceDelay = 180 * time.Millisecond
	var mu sync.Mutex
	timers := make(map[string]*time.Timer)

	cancelAll := func() {
		mu.Lock()
		defer mu.Unlock()
		for k, t := range timers {
			t.Stop()
			delete(timers, k)
		}
	}

	for {
		select {
		case <-mw.stopCh:
			cancelAll()
			return
		case event, ok := <-mw.watcher.Events:
			if !ok {
				cancelAll()
				return
			}
			base := filepath.Base(event.Name)
			if strings.HasPrefix(base, ".rawmd-tmp-") || base == ".git" {
				continue
			}

			// Watch newly created subdirectories automatically.
			if event.Op.Has(fsnotify.Create) {
				_ = addWatchRecursive(mw.watcher, event.Name)
			}

			rel, err := filepath.Rel(cleanRoot, event.Name)
			if err != nil || strings.HasPrefix(rel, "..") {
				continue
			}
			vPath := normalizeVirtualPath(filepath.ToSlash(rel))
			opStr := strings.ToLower(event.Op.String())

			mu.Lock()
			if prev, exists := timers[vPath]; exists {
				prev.Stop()
			}
			capturedPath := vPath
			capturedOp := opStr
			timers[vPath] = time.AfterFunc(debounceDelay, func() {
				mu.Lock()
				delete(timers, capturedPath)
				mu.Unlock()
				s.emitChange(FileChangeEvent{
					MountID: mountID,
					Path:    capturedPath,
					Op:      capturedOp,
				})
			})
			mu.Unlock()
		case _, ok := <-mw.watcher.Errors:
			if !ok {
				cancelAll()
				return
			}
		}
	}
}

func (s *Service) emitChange(ev FileChangeEvent) {
	if s.emitFn != nil {
		s.emitFn(ev)
	}
}

func addWatchRecursive(watcher *fsnotify.Watcher, root string) error {
	return filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if !d.IsDir() {
			return nil
		}
		name := d.Name()
		if name == ".git" || name == "node_modules" {
			return filepath.SkipDir
		}
		_ = watcher.Add(p)
		return nil
	})
}
