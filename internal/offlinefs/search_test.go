package offlinefs

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSearchDirectoryFindsMultipleMatchesSkipsBinaryAndExcluded(t *testing.T) {
	root := t.TempDir()
	svc := NewService()

	if err := os.MkdirAll(filepath.Join(root, "arc-1"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(
		filepath.Join(root, "arc-1", "ch01.md"),
		[]byte("# Chapter 1\nObsidian blade and obsidian shield.\n"),
		0o644,
	); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(
		filepath.Join(root, "arc-1", "ch02.rr.html"),
		[]byte("<h1>Chapter 2</h1>\n<p>The obsidian spire rose.</p>\n"),
		0o644,
	); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(
		filepath.Join(root, "cover.png"),
		[]byte("\x89PNG\r\n\x1a\nobsidian"),
		0o644,
	); err != nil {
		t.Fatal(err)
	}

	// Case-insensitive search returns BOTH occurrences on ch01 line 2 + 1 on ch02
	hits, err := svc.SearchDirectory(root, "obsidian", false, false, 100, nil)
	if err != nil {
		t.Fatalf("SearchDirectory failed: %v", err)
	}
	if len(hits) != 3 {
		t.Fatalf("expected 3 hits (2 on ch01 line 2 + 1 on ch02), got %d: %+v", len(hits), hits)
	}
	if hits[0].Path != "/arc-1/ch01.md" || hits[0].Line != 2 || hits[0].Col != 1 {
		t.Fatalf("unexpected first hit: %+v", hits[0])
	}
	if hits[1].Path != "/arc-1/ch01.md" || hits[1].Line != 2 || hits[1].Col != 20 {
		t.Fatalf("unexpected second hit on same line: %+v", hits[1])
	}

	// Exclude open file path
	filtered, err := svc.SearchDirectory(root, "obsidian", false, false, 100, []string{"/arc-1/ch01.md"})
	if err != nil {
		t.Fatalf("SearchDirectory with exclude failed: %v", err)
	}
	if len(filtered) != 1 || filtered[0].Path != "/arc-1/ch02.rr.html" {
		t.Fatalf("expected only ch02 after excluding ch01, got %+v", filtered)
	}

	// Regex + case-sensitive
	rxHits, err := svc.SearchDirectory(root, "Chapter \\d+", true, true, 100, nil)
	if err != nil {
		t.Fatalf("SearchDirectory regex failed: %v", err)
	}
	if len(rxHits) != 2 {
		t.Fatalf("expected 2 regex hits, got %d", len(rxHits))
	}

	// Invalid regex returns an error
	if _, err := svc.SearchDirectory(root, "[unclosed", true, false, 100, nil); err == nil {
		t.Fatalf("expected error for invalid regex")
	}
}
