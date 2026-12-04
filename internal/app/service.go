package app

import "runtime"

// PlatformInfo describes the active desktop runtime environment.
type PlatformInfo struct {
	Runtime string `json:"runtime"`
	OS      string `json:"os"`
	Arch    string `json:"arch"`
	Version string `json:"version"`
}

// Service exposes core desktop runtime metadata to the rawmd frontend.
type Service struct {
	version string
}

// NewService creates a new core app service instance.
func NewService(version string) *Service {
	return &Service{version: version}
}

// GetPlatformInfo returns metadata about the desktop WebView environment.
func (s *Service) GetPlatformInfo() PlatformInfo {
	return PlatformInfo{
		Runtime: "wails3",
		OS:      runtime.GOOS,
		Arch:    runtime.GOARCH,
		Version: s.version,
	}
}
