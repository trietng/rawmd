package config

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDesktopConfigServiceLifecycle(t *testing.T) {
	base := filepath.Join(t.TempDir(), ".rawmd")
	svc := NewServiceWithBaseDir(base)

	paths, err := svc.GetPaths()
	if err != nil {
		t.Fatalf("GetPaths failed: %v", err)
	}

	if paths.BaseDir != base {
		t.Fatalf("expected BaseDir %q, got %q", base, paths.BaseDir)
	}
	if paths.StorageDir != filepath.Join(base, "storage") {
		t.Fatalf("expected StorageDir %q, got %q", filepath.Join(base, "storage"), paths.StorageDir)
	}
	if info, err := os.Stat(paths.StorageDir); err != nil || !info.IsDir() {
		t.Fatalf("expected ~/.rawmd/storage directory to be created, err=%v", err)
	}
	if paths.ExportsDir != filepath.Join(base, "exports") {
		t.Fatalf("expected ExportsDir %q, got %q", filepath.Join(base, "exports"), paths.ExportsDir)
	}
	if info, err := os.Stat(paths.ExportsDir); err != nil || !info.IsDir() {
		t.Fatalf("expected ~/.rawmd/exports directory to be created, err=%v", err)
	}

	// Empty initially.
	if raw, err := svc.LoadSettings(); err != nil || raw != "" {
		t.Fatalf("expected empty initial settings, got %q err=%v", raw, err)
	}

	// Persist and reload formatted JSON.
	if err := svc.SaveSettings(`{"theme":"sepia","fontSize":16}`); err != nil {
		t.Fatalf("SaveSettings failed: %v", err)
	}
	loadedSettings, err := svc.LoadSettings()
	if err != nil || !strings.Contains(loadedSettings, `"theme": "sepia"`) {
		t.Fatalf("unexpected loaded settings: %q err=%v", loadedSettings, err)
	}

	if err := svc.SaveMounts(`[{"id":"m1","kind":"offline"}]`); err != nil {
		t.Fatalf("SaveMounts failed: %v", err)
	}
	loadedMounts, err := svc.LoadMounts()
	if err != nil || !strings.Contains(loadedMounts, `"offline"`) {
		t.Fatalf("unexpected loaded mounts: %q err=%v", loadedMounts, err)
	}

	// Invalid JSON rejected.
	if err := svc.SaveSettings(`not-json`); err == nil {
		t.Fatalf("expected SaveSettings to reject invalid JSON")
	}
}

func TestWriteExportDefaultAndCustomDir(t *testing.T) {
	base := filepath.Join(t.TempDir(), ".rawmd")
	svc := NewServiceWithBaseDir(base)

	payload := base64.StdEncoding.EncodeToString([]byte("# Chapter 1\n"))

	// Default location (~/.rawmd/exports) + traversal stripping.
	savedDefault, err := svc.WriteExport("", "../../evil/chapter-01.md", payload)
	if err != nil {
		t.Fatalf("WriteExport default failed: %v", err)
	}
	expectedDefault := filepath.Join(base, "exports", "chapter-01.md")
	if savedDefault != expectedDefault {
		t.Fatalf("expected %q, got %q", expectedDefault, savedDefault)
	}
	gotBytes, err := os.ReadFile(savedDefault)
	if err != nil || string(gotBytes) != "# Chapter 1\n" {
		t.Fatalf("unexpected exported contents: %q err=%v", string(gotBytes), err)
	}

	// Custom export directory + incremental duplicate numbering.
	customDir := filepath.Join(t.TempDir(), "my-exports")
	savedFirst, err := svc.WriteExport(customDir, "local-workspace_chapters.zip", payload)
	if err != nil {
		t.Fatalf("WriteExport custom failed: %v", err)
	}
	if savedFirst != filepath.Join(customDir, "local-workspace_chapters.zip") {
		t.Fatalf("expected custom path, got %q", savedFirst)
	}

	savedDup1, err := svc.WriteExport(customDir, "local-workspace_chapters.zip", payload)
	if err != nil {
		t.Fatalf("WriteExport duplicate 1 failed: %v", err)
	}
	if savedDup1 != filepath.Join(customDir, "local-workspace_chapters (1).zip") {
		t.Fatalf("expected (1) suffix, got %q", savedDup1)
	}

	savedDup2, err := svc.WriteExport(customDir, "local-workspace_chapters.zip", payload)
	if err != nil {
		t.Fatalf("WriteExport duplicate 2 failed: %v", err)
	}
	if savedDup2 != filepath.Join(customDir, "local-workspace_chapters (2).zip") {
		t.Fatalf("expected (2) suffix, got %q", savedDup2)
	}

	// Compound dialect extension preserved when deduplicating.
	if _, err := svc.WriteExport(customDir, "notes.gfm.md", payload); err != nil {
		t.Fatalf("WriteExport compound 1 failed: %v", err)
	}
	savedCompoundDup, err := svc.WriteExport(customDir, "notes.gfm.md", payload)
	if err != nil {
		t.Fatalf("WriteExport compound duplicate failed: %v", err)
	}
	if savedCompoundDup != filepath.Join(customDir, "notes (1).gfm.md") {
		t.Fatalf("expected compound (1) suffix, got %q", savedCompoundDup)
	}

	if _, err := svc.WriteExport(customDir, "vault.obsidian.md", payload); err != nil {
		t.Fatalf("WriteExport obsidian 1 failed: %v", err)
	}
	savedObsDup, err := svc.WriteExport(customDir, "vault.obsidian.md", payload)
	if err != nil {
		t.Fatalf("WriteExport obsidian duplicate failed: %v", err)
	}
	if savedObsDup != filepath.Join(customDir, "vault (1).obsidian.md") {
		t.Fatalf("expected obsidian compound (1) suffix, got %q", savedObsDup)
	}

	if _, err := svc.WriteExport(customDir, "chapter-01.rr.html", payload); err != nil {
		t.Fatalf("WriteExport rr.html 1 failed: %v", err)
	}
	savedRRDup, err := svc.WriteExport(customDir, "chapter-01.rr.html", payload)
	if err != nil {
		t.Fatalf("WriteExport rr.html duplicate failed: %v", err)
	}
	if savedRRDup != filepath.Join(customDir, "chapter-01 (1).rr.html") {
		t.Fatalf("expected rr.html compound (1) suffix, got %q", savedRRDup)
	}

	// Reject empty / invalid filename.
	if _, err := svc.WriteExport("", "..", payload); err == nil {
		t.Fatalf("expected error on invalid filename")
	}
}
