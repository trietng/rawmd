package offlinefs

import (
	"encoding/base64"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

// FileEntry mirrors the frontend VFS FileEntry contract.
type FileEntry struct {
	Path     string `json:"path"`
	Name     string `json:"name"`
	Kind     string `json:"kind"` // "file" | "directory"
	Size     int64  `json:"size"`
	Mtime    int64  `json:"mtime"` // Unix milliseconds
	Version  string `json:"version"`
	MimeType string `json:"mimeType,omitempty"`
}

// ReadTextResult is returned by ReadText.
type ReadTextResult struct {
	Content string `json:"content"`
	Version string `json:"version"`
	Mtime   int64  `json:"mtime"`
}

// ReadBytesResult is returned by ReadBytes using base64 transport for compact IPC.
type ReadBytesResult struct {
	DataBase64 string `json:"dataBase64"`
	MimeType   string `json:"mimeType"`
	Version    string `json:"version"`
	Mtime      int64  `json:"mtime"`
}

// WriteResult is returned by WriteText and WriteBytes.
type WriteResult struct {
	Version string `json:"version"`
	Mtime   int64  `json:"mtime"`
}

// Service provides scoped, crash-safe local OS filesystem operations for Wails desktop builds.
type Service struct {
	watchMu   sync.Mutex
	watchers  map[string]*mountWatcher
	pickDirFn func(title, initialDir string) (string, error)
	emitFn    func(FileChangeEvent)
}

// NewService creates a new OfflineFSService instance with no platform UI hooks (suitable for unit tests).
func NewService() *Service {
	return &Service{
		watchers: make(map[string]*mountWatcher),
	}
}

// NewServiceWithHooks creates an OfflineFSService wired to desktop folder-picker and event-emitter hooks.
func NewServiceWithHooks(
	pickDirFn func(title, initialDir string) (string, error),
	emitFn func(FileChangeEvent),
) *Service {
	return &Service{
		watchers:  make(map[string]*mountWatcher),
		pickDirFn: pickDirFn,
		emitFn:    emitFn,
	}
}

// PickDirectory opens the native OS folder chooser starting at initialDir (defaulting to ~/.rawmd/storage).
func (s *Service) PickDirectory(title, initialDir string) (string, error) {
	if title == "" {
		title = "Select folder to mount in rawmd"
	}
	if s.pickDirFn == nil {
		return "", errors.New("folder picker is not configured")
	}
	if initialDir == "" {
		if home, err := os.UserHomeDir(); err == nil {
			defaultStorage := filepath.Join(home, ".rawmd", "storage")
			_ = os.MkdirAll(defaultStorage, 0o755)
			initialDir = defaultStorage
		}
	}
	return s.pickDirFn(title, initialDir)
}

// TestDirectory verifies that rootDir exists and is a readable directory.
func (s *Service) TestDirectory(rootDir string) error {
	cleanRoot, err := resolveRootDir(rootDir)
	if err != nil {
		return err
	}
	f, err := os.Open(cleanRoot)
	if err != nil {
		return fmt.Errorf("cannot open directory: %w", err)
	}
	return f.Close()
}

// List returns direct children of relDir inside rootDir, sorted directories-first.
func (s *Service) List(rootDir, relDir string) ([]FileEntry, error) {
	cleanRoot, targetDir, err := resolveScopedPath(rootDir, relDir, false)
	if err != nil {
		return nil, err
	}

	dirEntries, err := os.ReadDir(targetDir)
	if err != nil {
		return nil, err
	}

	normPrefix := normalizeVirtualPath(relDir)
	entries := make([]FileEntry, 0, len(dirEntries))

	for _, de := range dirEntries {
		name := de.Name()
		if strings.HasPrefix(name, ".rawmd-tmp-") {
			continue
		}

		fullPath := filepath.Join(targetDir, name)
		// Skip entries whose symlink resolves outside the mounted root.
		if _, err := ensureInsideRoot(cleanRoot, fullPath, true); err != nil {
			continue
		}

		info, err := de.Info()
		if err != nil {
			continue
		}

		kind := "file"
		mimeType := ""
		if info.IsDir() {
			kind = "directory"
		} else {
			mimeType = detectMimeType(name, nil)
		}

		vPath := joinVirtualPath(normPrefix, name)
		entries = append(entries, FileEntry{
			Path:     vPath,
			Name:     name,
			Kind:     kind,
			Size:     info.Size(),
			Mtime:    info.ModTime().UnixMilli(),
			Version:  versionFromFileInfo(info),
			MimeType: mimeType,
		})
	}

	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Kind != entries[j].Kind {
			return entries[i].Kind == "directory"
		}
		return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
	})

	return entries, nil
}

// Stat returns metadata for a path inside rootDir, or nil if it does not exist.
func (s *Service) Stat(rootDir, relPath string) (*FileEntry, error) {
	_, target, err := resolveScopedPath(rootDir, relPath, false)
	if err != nil {
		return nil, err
	}

	info, err := os.Stat(target)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}

	kind := "file"
	mimeType := ""
	if info.IsDir() {
		kind = "directory"
	} else {
		mimeType = detectMimeType(info.Name(), nil)
	}

	vPath := normalizeVirtualPath(relPath)
	name := info.Name()
	if vPath == "/" {
		name = filepath.Base(rootDir)
	}

	return &FileEntry{
		Path:     vPath,
		Name:     name,
		Kind:     kind,
		Size:     info.Size(),
		Mtime:    info.ModTime().UnixMilli(),
		Version:  versionFromFileInfo(info),
		MimeType: mimeType,
	}, nil
}

// ReadText reads a UTF-8 text file inside rootDir.
func (s *Service) ReadText(rootDir, relPath string) (ReadTextResult, error) {
	_, target, err := resolveScopedPath(rootDir, relPath, true)
	if err != nil {
		return ReadTextResult{}, err
	}

	info, err := os.Stat(target)
	if err != nil {
		return ReadTextResult{}, err
	}
	if info.IsDir() {
		return ReadTextResult{}, errors.New("cannot read directory as text file")
	}

	raw, err := os.ReadFile(target)
	if err != nil {
		return ReadTextResult{}, err
	}

	return ReadTextResult{
		Content: string(raw),
		Version: versionFromFileInfo(info),
		Mtime:   info.ModTime().UnixMilli(),
	}, nil
}

// WriteText atomically writes UTF-8 content to a file inside rootDir.
func (s *Service) WriteText(rootDir, relPath, content, expectedVersion string) (WriteResult, error) {
	_, target, err := resolveScopedPath(rootDir, relPath, true)
	if err != nil {
		return WriteResult{}, err
	}
	return atomicWriteFile(target, []byte(content), expectedVersion)
}

// ReadBytes reads binary data (e.g. images) inside rootDir and returns base64 + MIME type.
func (s *Service) ReadBytes(rootDir, relPath string) (ReadBytesResult, error) {
	_, target, err := resolveScopedPath(rootDir, relPath, true)
	if err != nil {
		return ReadBytesResult{}, err
	}

	info, err := os.Stat(target)
	if err != nil {
		return ReadBytesResult{}, err
	}
	if info.IsDir() {
		return ReadBytesResult{}, errors.New("cannot read directory as binary file")
	}

	raw, err := os.ReadFile(target)
	if err != nil {
		return ReadBytesResult{}, err
	}

	return ReadBytesResult{
		DataBase64: base64.StdEncoding.EncodeToString(raw),
		MimeType:   detectMimeType(info.Name(), raw),
		Version:    versionFromFileInfo(info),
		Mtime:      info.ModTime().UnixMilli(),
	}, nil
}

// WriteBytes decodes base64 data and atomically writes binary content to a file inside rootDir.
func (s *Service) WriteBytes(rootDir, relPath, dataBase64, expectedVersion string) (WriteResult, error) {
	_, target, err := resolveScopedPath(rootDir, relPath, true)
	if err != nil {
		return WriteResult{}, err
	}

	raw, err := base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		return WriteResult{}, fmt.Errorf("invalid base64 payload: %w", err)
	}

	return atomicWriteFile(target, raw, expectedVersion)
}

// Delete removes a file or directory inside rootDir (never rootDir itself).
func (s *Service) Delete(rootDir, relPath string, recursive bool) error {
	_, target, err := resolveScopedPath(rootDir, relPath, true)
	if err != nil {
		return err
	}
	if recursive {
		return os.RemoveAll(target)
	}
	return os.Remove(target)
}

// Rename moves or renames a file or directory inside rootDir.
func (s *Service) Rename(rootDir, oldRelPath, newRelPath string) error {
	_, src, err := resolveScopedPath(rootDir, oldRelPath, true)
	if err != nil {
		return err
	}
	_, dst, err := resolveScopedPath(rootDir, newRelPath, true)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	return os.Rename(src, dst)
}

// Mkdir creates a directory (and any missing parents) inside rootDir.
func (s *Service) Mkdir(rootDir, relPath string) error {
	_, target, err := resolveScopedPath(rootDir, relPath, true)
	if err != nil {
		return err
	}
	return os.MkdirAll(target, 0o755)
}

func resolveRootDir(rootDir string) (string, error) {
	if strings.TrimSpace(rootDir) == "" {
		return "", errors.New("root directory is required")
	}
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return "", err
	}
	resolvedRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		return "", fmt.Errorf("invalid root directory: %w", err)
	}
	info, err := os.Stat(resolvedRoot)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", errors.New("mount path is not a directory")
	}
	return resolvedRoot, nil
}

func resolveScopedPath(rootDir, relPath string, disallowRoot bool) (string, string, error) {
	cleanRoot, err := resolveRootDir(rootDir)
	if err != nil {
		return "", "", err
	}

	if strings.ContainsRune(relPath, '\x00') {
		return "", "", errors.New("invalid path: contains null byte")
	}

	trimmed := strings.TrimSpace(relPath)
	trimmed = strings.ReplaceAll(trimmed, "\\", "/")
	trimmed = strings.TrimPrefix(trimmed, "/")

	cleanedRel := filepath.Clean(filepath.FromSlash(trimmed))
	if cleanedRel == "." || cleanedRel == "" {
		if disallowRoot {
			return "", "", errors.New("operation is not allowed on mount root directory")
		}
		return cleanRoot, cleanRoot, nil
	}

	if filepath.IsAbs(cleanedRel) || cleanedRel == ".." || strings.HasPrefix(cleanedRel, ".."+string(os.PathSeparator)) {
		return "", "", errors.New("path traversal outside mounted directory is forbidden")
	}

	candidate := filepath.Join(cleanRoot, cleanedRel)
	resolved, err := ensureInsideRoot(cleanRoot, candidate, false)
	if err != nil {
		return "", "", err
	}
	return cleanRoot, resolved, nil
}

func ensureInsideRoot(cleanRoot, candidate string, mustExist bool) (string, error) {
	if err := checkRelativeContainment(cleanRoot, candidate); err != nil {
		return "", err
	}

	// If candidate exists, verify its symlink-resolved path stays inside cleanRoot.
	if resolved, err := filepath.EvalSymlinks(candidate); err == nil {
		if err := checkRelativeContainment(cleanRoot, resolved); err != nil {
			return "", err
		}
		return resolved, nil
	} else if mustExist {
		return "", err
	}

	// Otherwise, walk up to the nearest existing ancestor and verify it stays inside cleanRoot.
	ancestor := filepath.Dir(candidate)
	for {
		if resolvedAncestor, err := filepath.EvalSymlinks(ancestor); err == nil {
			if err := checkRelativeContainment(cleanRoot, resolvedAncestor); err != nil {
				return "", err
			}
			break
		}
		parent := filepath.Dir(ancestor)
		if parent == ancestor {
			break
		}
		ancestor = parent
	}

	return candidate, nil
}

func checkRelativeContainment(cleanRoot, target string) error {
	rel, err := filepath.Rel(cleanRoot, target)
	if err != nil {
		return errors.New("path traversal outside mounted directory is forbidden")
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
		return errors.New("path traversal outside mounted directory is forbidden")
	}
	return nil
}

func atomicWriteFile(target string, data []byte, expectedVersion string) (WriteResult, error) {
	if expectedVersion != "" {
		if existing, err := os.Stat(target); err == nil {
			actualVersion := versionFromFileInfo(existing)
			if actualVersion != expectedVersion {
				return WriteResult{}, fmt.Errorf("CONFLICT: file version mismatch (expected %s, actual %s)", expectedVersion, actualVersion)
			}
		}
	}

	dir := filepath.Dir(target)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return WriteResult{}, err
	}

	tmp, err := os.CreateTemp(dir, ".rawmd-tmp-*")
	if err != nil {
		return WriteResult{}, err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return WriteResult{}, err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return WriteResult{}, err
	}
	if err := tmp.Close(); err != nil {
		return WriteResult{}, err
	}

	if err := os.Rename(tmpPath, target); err != nil {
		return WriteResult{}, err
	}
	cleanup = false

	info, err := os.Stat(target)
	if err != nil {
		return WriteResult{}, err
	}

	return WriteResult{
		Version: versionFromFileInfo(info),
		Mtime:   info.ModTime().UnixMilli(),
	}, nil
}

func versionFromFileInfo(info os.FileInfo) string {
	return fmt.Sprintf("%d:%d", info.ModTime().UnixNano(), info.Size())
}

func normalizeVirtualPath(p string) string {
	cleaned := path.Clean("/" + strings.ReplaceAll(strings.TrimSpace(p), "\\", "/"))
	return cleaned
}

func joinVirtualPath(dir, name string) string {
	if dir == "/" || dir == "" {
		return "/" + name
	}
	return strings.TrimRight(dir, "/") + "/" + name
}

func detectMimeType(filename string, sample []byte) string {
	ext := strings.ToLower(filepath.Ext(filename))
	switch ext {
	case ".md":
		return "text/markdown; charset=utf-8"
	case ".html", ".htm":
		return "text/html; charset=utf-8"
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	case ".svg":
		return "image/svg+xml"
	}
	if byExt := mime.TypeByExtension(ext); byExt != "" {
		return byExt
	}
	if len(sample) > 0 {
		return http.DetectContentType(sample)
	}
	return "application/octet-stream"
}
