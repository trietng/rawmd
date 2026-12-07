package config

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// DesktopPaths reports the canonical ~/.rawmd/ layout on desktop.
type DesktopPaths struct {
	BaseDir      string `json:"baseDir"`
	StorageDir   string `json:"storageDir"`
	ExportsDir   string `json:"exportsDir"`
	SettingsFile string `json:"settingsFile"`
	MountsFile   string `json:"mountsFile"`
}

// Service manages desktop configuration and default storage under ~/.rawmd/.
type Service struct {
	baseDirOverride string
}

// NewService creates a config service rooted at ~/.rawmd/.
func NewService() *Service {
	return &Service{}
}

// NewServiceWithBaseDir creates a config service rooted at a custom directory (for tests).
func NewServiceWithBaseDir(baseDir string) *Service {
	return &Service{baseDirOverride: baseDir}
}

// GetPaths resolves and ensures ~/.rawmd/, ~/.rawmd/storage/, and ~/.rawmd/exports/ exist.
func (s *Service) GetPaths() (DesktopPaths, error) {
	baseDir, err := s.resolveBaseDir()
	if err != nil {
		return DesktopPaths{}, err
	}

	storageDir := filepath.Join(baseDir, "storage")
	if err := os.MkdirAll(storageDir, 0o755); err != nil {
		return DesktopPaths{}, err
	}

	exportsDir := filepath.Join(baseDir, "exports")
	if err := os.MkdirAll(exportsDir, 0o755); err != nil {
		return DesktopPaths{}, err
	}

	return DesktopPaths{
		BaseDir:      baseDir,
		StorageDir:   storageDir,
		ExportsDir:   exportsDir,
		SettingsFile: filepath.Join(baseDir, "settings.json"),
		MountsFile:   filepath.Join(baseDir, "mounts.json"),
	}, nil
}

// LoadSettings returns the raw JSON contents of ~/.rawmd/settings.json, or "" if absent.
func (s *Service) LoadSettings() (string, error) {
	paths, err := s.GetPaths()
	if err != nil {
		return "", err
	}
	return readOptionalFile(paths.SettingsFile)
}

// SaveSettings atomically persists formatted JSON to ~/.rawmd/settings.json.
func (s *Service) SaveSettings(rawJSON string) error {
	paths, err := s.GetPaths()
	if err != nil {
		return err
	}
	return atomicWriteJSON(paths.SettingsFile, rawJSON)
}

// LoadMounts returns the raw JSON contents of ~/.rawmd/mounts.json, or "" if absent.
func (s *Service) LoadMounts() (string, error) {
	paths, err := s.GetPaths()
	if err != nil {
		return "", err
	}
	return readOptionalFile(paths.MountsFile)
}

// SaveMounts atomically persists formatted JSON to ~/.rawmd/mounts.json.
func (s *Service) SaveMounts(rawJSON string) error {
	paths, err := s.GetPaths()
	if err != nil {
		return err
	}
	return atomicWriteJSON(paths.MountsFile, rawJSON)
}

// WriteExport atomically writes a base64-encoded exported file or ZIP archive into
// exportDir (defaulting to ~/.rawmd/exports when exportDir is empty) and returns the saved path.
func (s *Service) WriteExport(exportDir, fileName, dataBase64 string) (string, error) {
	paths, err := s.GetPaths()
	if err != nil {
		return "", err
	}

	targetDir := strings.TrimSpace(exportDir)
	if targetDir == "" {
		targetDir = paths.ExportsDir
	} else if strings.HasPrefix(targetDir, "~/") || strings.HasPrefix(targetDir, "~\\") {
		if home, herr := os.UserHomeDir(); herr == nil {
			targetDir = filepath.Join(home, targetDir[2:])
		}
	}
	targetDir = filepath.Clean(targetDir)

	cleanName := filepath.Base(strings.ReplaceAll(strings.TrimSpace(fileName), "\\", "/"))
	if cleanName == "" || cleanName == "." || cleanName == ".." || cleanName == string(filepath.Separator) {
		return "", errors.New("invalid export filename")
	}

	rawBytes, err := base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		return "", err
	}

	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		return "", err
	}

	targetPath, err := resolveUniqueExportPath(targetDir, cleanName)
	if err != nil {
		return "", err
	}
	if err := atomicWriteBytes(targetPath, rawBytes); err != nil {
		return "", err
	}
	return targetPath, nil
}

func splitExportName(fileName string) (string, string) {
	lower := strings.ToLower(fileName)
	for _, compound := range []string{
		".gfm.md",
		".reddit.md",
		".obsidian.md",
		".discord.md",
		".pandoc.md",
		".rr.html",
		".rr.htm",
	} {
		if strings.HasSuffix(lower, compound) && len(fileName) > len(compound) {
			cut := len(fileName) - len(compound)
			return fileName[:cut], fileName[cut:]
		}
	}
	ext := filepath.Ext(fileName)
	if ext != "" && len(fileName) > len(ext) {
		return fileName[:len(fileName)-len(ext)], ext
	}
	return fileName, ""
}

func resolveUniqueExportPath(targetDir, cleanName string) (string, error) {
	candidate := filepath.Join(targetDir, cleanName)
	if _, err := os.Stat(candidate); errors.Is(err, os.ErrNotExist) {
		return candidate, nil
	} else if err != nil {
		return "", err
	}

	stem, ext := splitExportName(cleanName)
	for n := 1; n < 100_000; n++ {
		next := filepath.Join(targetDir, fmt.Sprintf("%s (%d)%s", stem, n, ext))
		if _, err := os.Stat(next); errors.Is(err, os.ErrNotExist) {
			return next, nil
		} else if err != nil {
			return "", err
		}
	}
	return "", errors.New("could not allocate unique export filename")
}

func (s *Service) resolveBaseDir() (string, error) {
	if s.baseDirOverride != "" {
		return s.baseDirOverride, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".rawmd"), nil
}

func readOptionalFile(path string) (string, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", nil
		}
		return "", err
	}
	return string(raw), nil
}

func atomicWriteJSON(targetPath, rawJSON string) error {
	var pretty bytes.Buffer
	if err := json.Indent(&pretty, []byte(rawJSON), "", "  "); err != nil {
		return err
	}
	pretty.WriteByte('\n')
	return atomicWriteBytes(targetPath, pretty.Bytes())
}

func atomicWriteBytes(targetPath string, data []byte) error {
	dir := filepath.Dir(targetPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}

	tmp, err := os.CreateTemp(dir, ".rawmd-cfg-*")
	if err != nil {
		return err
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
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}

	if err := os.Rename(tmpPath, targetPath); err != nil {
		return err
	}
	cleanup = false
	return nil
}
