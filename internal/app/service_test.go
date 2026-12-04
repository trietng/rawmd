package app

import (
	"runtime"
	"testing"
)

func TestGetPlatformInfo(t *testing.T) {
	svc := NewService("0.1.0")
	info := svc.GetPlatformInfo()

	if info.Runtime != "wails3" {
		t.Fatalf("expected runtime wails3, got %q", info.Runtime)
	}
	if info.OS != runtime.GOOS {
		t.Fatalf("expected OS %q, got %q", runtime.GOOS, info.OS)
	}
	if info.Arch != runtime.GOARCH {
		t.Fatalf("expected Arch %q, got %q", runtime.GOARCH, info.Arch)
	}
	if info.Version != "0.1.0" {
		t.Fatalf("expected version 0.1.0, got %q", info.Version)
	}
}
