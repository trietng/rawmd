package offlinefs

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWatchDirectoryDetectsExternalChangesAndIgnoresTempFiles(t *testing.T) {
	root := t.TempDir()
	svc := NewService()

	events := make(chan FileChangeEvent, 16)
	svc.emitFn = func(ev FileChangeEvent) {
		events <- ev
	}

	if err := svc.WatchDirectory("mount-1", root); err != nil {
		t.Fatalf("WatchDirectory failed: %v", err)
	}
	defer func() {
		_ = svc.ServiceShutdown()
	}()

	// Atomic temp file must be ignored.
	tmpFile := filepath.Join(root, ".rawmd-tmp-ignore")
	if err := os.WriteFile(tmpFile, []byte("tmp"), 0o644); err != nil {
		t.Fatalf("write tmp failed: %v", err)
	}

	// Real external chapter file must emit event.
	chapter := filepath.Join(root, "chapter-01.md")
	if err := os.WriteFile(chapter, []byte("# External Edit"), 0o644); err != nil {
		t.Fatalf("write chapter failed: %v", err)
	}

	select {
	case ev := <-events:
		if ev.MountID != "mount-1" {
			t.Fatalf("expected mount-1, got %q", ev.MountID)
		}
		if ev.Path != "/chapter-01.md" {
			t.Fatalf("expected /chapter-01.md, got %q", ev.Path)
		}
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for fsnotify FileChangeEvent")
	}

	if err := svc.UnwatchDirectory("mount-1"); err != nil {
		t.Fatalf("UnwatchDirectory failed: %v", err)
	}
}
