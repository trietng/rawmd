package offlinefs

import (
	"bytes"
	"encoding/base64"
	"os"
	"strings"
	"testing"
)

func TestOfflineFSCRUDAndBinaryRoundTrip(t *testing.T) {
	root := t.TempDir()
	svc := NewService()

	if err := svc.TestDirectory(root); err != nil {
		t.Fatalf("TestDirectory failed: %v", err)
	}

	// Create nested directory and Unicode chapter file.
	if err := svc.Mkdir(root, "/arc-1/chapters"); err != nil {
		t.Fatalf("Mkdir failed: %v", err)
	}

	w1, err := svc.WriteText(root, "/arc-1/chapters/ch-01-élan.md", "# Chapter One\nHello!", "")
	if err != nil {
		t.Fatalf("WriteText failed: %v", err)
	}
	if w1.Version == "" {
		t.Fatalf("expected non-empty version")
	}

	r1, err := svc.ReadText(root, "/arc-1/chapters/ch-01-élan.md")
	if err != nil {
		t.Fatalf("ReadText failed: %v", err)
	}
	if r1.Content != "# Chapter One\nHello!" {
		t.Fatalf("unexpected content: %q", r1.Content)
	}

	// Optimistic concurrency conflict check.
	if _, err := svc.WriteText(root, "/arc-1/chapters/ch-01-élan.md", "Stale write", "wrong-version"); err == nil || !strings.Contains(err.Error(), "CONFLICT") {
		t.Fatalf("expected CONFLICT error, got %v", err)
	}

	// Matching version succeeds.
	if _, err := svc.WriteText(root, "/arc-1/chapters/ch-01-élan.md", "Updated content", r1.Version); err != nil {
		t.Fatalf("expected version-matched write to succeed, got %v", err)
	}

	// Binary image write/read round-trip (1x1 PNG header bytes).
	pngBytes := []byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x01}
	encoded := base64.StdEncoding.EncodeToString(pngBytes)
	if _, err := svc.WriteBytes(root, "/assets/map.png", encoded, ""); err != nil {
		t.Fatalf("WriteBytes failed: %v", err)
	}

	binRes, err := svc.ReadBytes(root, "/assets/map.png")
	if err != nil {
		t.Fatalf("ReadBytes failed: %v", err)
	}
	decoded, err := base64.StdEncoding.DecodeString(binRes.DataBase64)
	if err != nil {
		t.Fatalf("base64 decode failed: %v", err)
	}
	if !bytes.Equal(decoded, pngBytes) {
		t.Fatalf("binary mismatch")
	}
	if binRes.MimeType != "image/png" {
		t.Fatalf("expected image/png, got %q", binRes.MimeType)
	}

	// Rename file into another directory.
	if err := svc.Rename(root, "/arc-1/chapters/ch-01-élan.md", "/arc-1/ch-01-final.md"); err != nil {
		t.Fatalf("Rename failed: %v", err)
	}

	entries, err := svc.List(root, "/arc-1")
	if err != nil {
		t.Fatalf("List failed: %v", err)
	}
	if len(entries) != 2 {
		t.Fatalf("expected 2 entries in /arc-1, got %d", len(entries))
	}
	if entries[0].Kind != "directory" || entries[0].Name != "chapters" {
		t.Fatalf("expected directories sorted first, got %+v", entries[0])
	}
	if entries[1].Kind != "file" || entries[1].Name != "ch-01-final.md" {
		t.Fatalf("expected renamed file second, got %+v", entries[1])
	}

	// Delete file & verify Stat returns nil.
	if err := svc.Delete(root, "/arc-1/ch-01-final.md", false); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	st, err := svc.Stat(root, "/arc-1/ch-01-final.md")
	if err != nil || st != nil {
		t.Fatalf("expected nil stat after delete, got st=%+v err=%v", st, err)
	}
}

func TestPathTraversalRejected(t *testing.T) {
	root := t.TempDir()
	svc := NewService()

	badPaths := []string{
		"../outside.md",
		"/../../outside.md",
		"sub/../../outside.md",
		"bad\x00name.md",
	}

	for _, p := range badPaths {
		if _, err := svc.WriteText(root, p, "evil", ""); err == nil {
			t.Fatalf("expected WriteText(%q) to fail", p)
		}
		if _, err := svc.ReadText(root, p); err == nil {
			t.Fatalf("expected ReadText(%q) to fail", p)
		}
		if err := svc.Delete(root, p, true); err == nil {
			t.Fatalf("expected Delete(%q) to fail", p)
		}
	}

	// Deleting root itself must be forbidden.
	if err := svc.Delete(root, "/", true); err == nil {
		t.Fatalf("expected Delete(root, '/') to fail")
	}
}

func TestSymlinkEscapeAndContainmentGuards(t *testing.T) {
	root := t.TempDir()
	outsideDir := t.TempDir()
	svc := NewService()

	outsideFile := outsideDir + string(os.PathSeparator) + "secret.md"
	if err := os.WriteFile(outsideFile, []byte("TOP SECRET"), 0o644); err != nil {
		t.Fatal(err)
	}

	// Always verify containment helper directly (works on all OS privilege levels).
	if err := checkRelativeContainment(root, outsideDir); err == nil {
		t.Fatalf("expected checkRelativeContainment to reject outsideDir")
	}
	if err := checkRelativeContainment(root, outsideFile); err == nil {
		t.Fatalf("expected checkRelativeContainment to reject outsideFile")
	}

	// Attempt real symlink escape tests (may require elevated privileges on Windows).
	linkFile := root + string(os.PathSeparator) + "escape.md"
	if err := os.Symlink(outsideFile, linkFile); err != nil {
		t.Skipf("OS denied symlink creation in unprivileged test environment: %v", err)
	}

	if _, err := svc.ReadText(root, "/escape.md"); err == nil {
		t.Fatalf("expected ReadText via escaping symlink to fail")
	}
	if _, err := svc.WriteText(root, "/escape.md", "pwned", ""); err == nil {
		t.Fatalf("expected WriteText via escaping symlink to fail")
	}
	if hits, err := svc.SearchDirectory(root, "TOP SECRET", false, false, 10, nil); err != nil || len(hits) != 0 {
		t.Fatalf("expected SearchDirectory to skip escaping symlink, got hits=%+v err=%v", hits, err)
	}
}
