package httpbridge

import (
	"bytes"
	"encoding/base64"
	"io"
	"net/http"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestHTTPBridgeSupportsCustomVerbsAndBinaryBodies(t *testing.T) {
	mockTransport := roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method != "PROPFIND" {
			t.Errorf("expected PROPFIND, got %s", r.Method)
		}
		if r.Header.Get("Depth") != "1" {
			t.Errorf("expected Depth=1 header, got %q", r.Header.Get("Depth"))
		}
		if r.Header.Get("Authorization") != "Basic dGVzdDp0ZXN0" {
			t.Errorf("expected Authorization header, got %q", r.Header.Get("Authorization"))
		}
		body, _ := io.ReadAll(r.Body)
		h := make(http.Header)
		h.Set("ETag", `"etag-123"`)
		h.Set("Content-Type", "application/xml")
		return &http.Response{
			StatusCode: http.StatusMultiStatus,
			Status:     "207 Multi-Status",
			Header:     h,
			Body:       io.NopCloser(bytes.NewReader(append([]byte("ECHO:"), body...))),
		}, nil
	})

	svc := NewServiceWithTransport(mockTransport)
	resp, err := svc.Send(RequestPayload{
		Method: "PROPFIND",
		URL:    "https://dav.example.com/books/",
		Headers: map[string]string{
			"Depth":         "1",
			"Authorization": "Basic dGVzdDp0ZXN0",
		},
		BodyBase64: base64.StdEncoding.EncodeToString([]byte("<propfind/>")),
	})
	if err != nil {
		t.Fatalf("Send failed: %v", err)
	}

	if resp.Status != http.StatusMultiStatus {
		t.Fatalf("expected 207, got %d", resp.Status)
	}
	if resp.Headers["etag"] != `"etag-123"` {
		t.Fatalf("expected etag header, got %q", resp.Headers["etag"])
	}
	decoded, err := base64.StdEncoding.DecodeString(resp.BodyBase64)
	if err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if string(decoded) != "ECHO:<propfind/>" {
		t.Fatalf("unexpected echoed body: %q", string(decoded))
	}
}

func TestHTTPBridgeRejectsNonHTTPSchemes(t *testing.T) {
	svc := NewService()
	if _, err := svc.Send(RequestPayload{Method: "GET", URL: "file:///etc/passwd"}); err == nil {
		t.Fatalf("expected file:// scheme to be rejected")
	}
}
