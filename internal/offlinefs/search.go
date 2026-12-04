package offlinefs

import (
	"bufio"
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"unicode/utf16"
)

// SearchHit represents a single text or regex match inside a local mounted directory.
type SearchHit struct {
	Path       string `json:"path"`
	Name       string `json:"name"`
	Line       int    `json:"line"`
	Col        int    `json:"col"`
	Preview    string `json:"preview"`
	MatchStart int    `json:"matchStart"`
	MatchEnd   int    `json:"matchEnd"`
}

const maxSearchableFileSize = 5 * 1024 * 1024 // 5 MiB

var binarySearchExtensions = map[string]struct{}{
	".png": {}, ".jpg": {}, ".jpeg": {}, ".gif": {}, ".webp": {}, ".avif": {},
	".ico": {}, ".zip": {}, ".pdf": {}, ".woff": {}, ".woff2": {}, ".ttf": {},
	".mp3": {}, ".mp4": {}, ".exe": {}, ".dll": {}, ".so": {}, ".dylib": {},
}

func isBinarySearchFile(name string) bool {
	ext := strings.ToLower(filepath.Ext(name))
	_, ok := binarySearchExtensions[ext]
	return ok
}

func utf16Len(s string) int {
	n := 0
	for _, r := range s {
		n += utf16.RuneLen(r)
	}
	return n
}

// SearchDirectory concurrently searches UTF-8 text files inside rootDir.
// Paths in excludePaths (e.g. currently open editor tabs) are skipped so the
// frontend's in-memory open-buffer results take precedence.
func (s *Service) SearchDirectory(
	rootDir string,
	query string,
	isRegex bool,
	caseSensitive bool,
	maxHits int,
	excludePaths []string,
) ([]SearchHit, error) {
	if query == "" {
		return []SearchHit{}, nil
	}
	cleanRoot, err := resolveRootDir(rootDir)
	if err != nil {
		return nil, err
	}
	if maxHits <= 0 {
		maxHits = 200
	}

	pattern := query
	if !isRegex {
		pattern = regexp.QuoteMeta(query)
	}
	if !caseSensitive {
		pattern = "(?i)" + pattern
	}
	re, err := regexp.Compile(pattern)
	if err != nil {
		return nil, errors.New("invalid regular expression: " + err.Error())
	}

	excluded := make(map[string]struct{}, len(excludePaths))
	for _, p := range excludePaths {
		norm := "/" + strings.TrimPrefix(path.Clean("/"+strings.ReplaceAll(p, "\\", "/")), "/")
		excluded[norm] = struct{}{}
	}

	type searchJob struct {
		fullPath string
		relPath  string
		name     string
	}

	var jobs []searchJob
	_ = filepath.WalkDir(cleanRoot, func(current string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if current != cleanRoot && (name == ".git" || name == "node_modules" || strings.HasPrefix(name, ".rawmd-tmp-")) {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.HasPrefix(name, ".rawmd-tmp-") || isBinarySearchFile(name) {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			// Ensure symlinks do not escape rootDir.
			resolved, err := filepath.EvalSymlinks(current)
			if err != nil || checkRelativeContainment(cleanRoot, resolved) != nil {
				return nil
			}
		}
		info, err := d.Info()
		if err != nil || info.Size() > maxSearchableFileSize {
			return nil
		}

		rel, err := filepath.Rel(cleanRoot, current)
		if err != nil {
			return nil
		}
		relSlash := "/" + strings.TrimPrefix(filepath.ToSlash(rel), "/")
		if _, skip := excluded[relSlash]; skip {
			return nil
		}
		jobs = append(jobs, searchJob{
			fullPath: current,
			relPath:  relSlash,
			name:     name,
		})
		return nil
	})

	if len(jobs) == 0 {
		return []SearchHit{}, nil
	}

	workers := runtime.NumCPU()
	if workers > 6 {
		workers = 6
	}
	if workers < 1 {
		workers = 1
	}
	if workers > len(jobs) {
		workers = len(jobs)
	}

	jobCh := make(chan searchJob, len(jobs))
	for _, j := range jobs {
		jobCh <- j
	}
	close(jobCh)

	var (
		mu       sync.Mutex
		allHits  []SearchHit
		hitCount atomic.Int64
		wg       sync.WaitGroup
	)

	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for job := range jobCh {
				if int(hitCount.Load()) >= maxHits {
					return
				}
				fileHits := scanFileForMatches(job.fullPath, job.relPath, job.name, re, maxHits-int(hitCount.Load()))
				if len(fileHits) == 0 {
					continue
				}
				mu.Lock()
				remaining := maxHits - len(allHits)
				if remaining > 0 {
					if len(fileHits) > remaining {
						fileHits = fileHits[:remaining]
					}
					allHits = append(allHits, fileHits...)
					hitCount.Store(int64(len(allHits)))
				}
				mu.Unlock()
			}
		}()
	}

	wg.Wait()

	sort.Slice(allHits, func(i, j int) bool {
		if allHits[i].Path != allHits[j].Path {
			return allHits[i].Path < allHits[j].Path
		}
		if allHits[i].Line != allHits[j].Line {
			return allHits[i].Line < allHits[j].Line
		}
		return allHits[i].Col < allHits[j].Col
	})

	if allHits == nil {
		return []SearchHit{}, nil
	}
	return allHits, nil
}

func scanFileForMatches(fullPath, relPath, name string, re *regexp.Regexp, limit int) []SearchHit {
	if limit <= 0 {
		return nil
	}
	data, err := os.ReadFile(fullPath)
	if err != nil {
		return nil
	}
	// Quick null-byte check to skip binary files with unknown extensions.
	sampleLen := len(data)
	if sampleLen > 8192 {
		sampleLen = 8192
	}
	if bytes.IndexByte(data[:sampleLen], 0) != -1 {
		return nil
	}

	var hits []SearchHit
	scanner := bufio.NewScanner(bytes.NewReader(data))
	scanner.Buffer(make([]byte, 0, 64*1024), maxSearchableFileSize)
	lineNum := 0

	for scanner.Scan() {
		lineNum++
		line := scanner.Text()
		matches := re.FindAllStringIndex(line, -1)
		if len(matches) == 0 {
			continue
		}
		for _, m := range matches {
			if m[1] <= m[0] {
				continue // skip zero-length regex matches
			}
			hits = append(hits, buildSearchHit(relPath, name, lineNum, line, m[0], m[1]))
			if len(hits) >= limit {
				return hits
			}
		}
	}
	return hits
}

func buildSearchHit(relPath, name string, lineNum int, line string, byteStart, byteEnd int) SearchHit {
	runes := []rune(line)
	// Map byte offsets to rune indexes.
	runeStart := len([]rune(line[:byteStart]))
	runeEnd := len([]rune(line[:byteEnd]))

	sliceStart := runeStart - 32
	if sliceStart < 0 {
		sliceStart = 0
	}
	sliceEnd := runeEnd + 56
	if sliceEnd > len(runes) {
		sliceEnd = len(runes)
	}

	prefix := ""
	if sliceStart > 0 {
		prefix = "…"
	}
	suffix := ""
	if sliceEnd < len(runes) {
		suffix = "…"
	}

	snippet := string(runes[sliceStart:sliceEnd])
	preview := prefix + snippet + suffix

	beforeMatchInSlice := string(runes[sliceStart:runeStart])
	matchedText := string(runes[runeStart:runeEnd])

	matchStart := utf16Len(prefix) + utf16Len(beforeMatchInSlice)
	matchEnd := matchStart + utf16Len(matchedText)
	col := utf16Len(line[:byteStart]) + 1

	return SearchHit{
		Path:       relPath,
		Name:       name,
		Line:       lineNum,
		Col:        col,
		Preview:    preview,
		MatchStart: matchStart,
		MatchEnd:   matchEnd,
	}
}
