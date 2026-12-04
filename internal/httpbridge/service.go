package httpbridge

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	defaultTimeout    = 30 * time.Second
	maxResponseBytes  = 50 * 1024 * 1024 // 50 MiB safety cap
)

// RequestPayload describes an outbound HTTP request sent from the frontend over Wails IPC.
type RequestPayload struct {
	Method     string            `json:"method"`
	URL        string            `json:"url"`
	Headers    map[string]string `json:"headers,omitempty"`
	BodyBase64 string            `json:"bodyBase64,omitempty"`
	TimeoutMs  int               `json:"timeoutMs,omitempty"`
}

// ResponsePayload carries the HTTP status, lowercase headers, and base64-encoded body back to JS.
type ResponsePayload struct {
	Status     int               `json:"status"`
	StatusText string            `json:"statusText"`
	Headers    map[string]string `json:"headers"`
	BodyBase64 string            `json:"bodyBase64"`
}

// Service performs CORS-free HTTP requests for S3-compatible storage and WebDAV on desktop builds.
type Service struct {
	client *http.Client
}

// NewService creates a new HTTPBridgeService with safe redirect and timeout defaults.
func NewService() *Service {
	return NewServiceWithTransport(nil)
}

// NewServiceWithTransport creates an HTTPBridgeService using a custom RoundTripper (useful for tests).
func NewServiceWithTransport(transport http.RoundTripper) *Service {
	return &Service{
		client: &http.Client{
			Transport: transport,
			Timeout:   defaultTimeout,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 5 {
					return errors.New("stopped after 5 redirects")
				}
				// Never leak Authorization headers across different hosts on redirect.
				if len(via) > 0 && !strings.EqualFold(req.URL.Host, via[0].URL.Host) {
					req.Header.Del("Authorization")
				}
				return nil
			},
		},
	}
}

// Send executes an arbitrary HTTP method (including WebDAV verbs like PROPFIND, MKCOL, MOVE).
func (s *Service) Send(payload RequestPayload) (ResponsePayload, error) {
	method := strings.ToUpper(strings.TrimSpace(payload.Method))
	if method == "" {
		method = http.MethodGet
	}

	parsedURL, err := url.Parse(strings.TrimSpace(payload.URL))
	if err != nil {
		return ResponsePayload{}, fmt.Errorf("invalid url: %w", err)
	}
	if parsedURL.Scheme != "http" && parsedURL.Scheme != "https" {
		return ResponsePayload{}, fmt.Errorf("unsupported url scheme %q: only http and https are allowed", parsedURL.Scheme)
	}

	var bodyReader io.Reader
	var bodyLen int64
	if payload.BodyBase64 != "" {
		rawBody, err := base64.StdEncoding.DecodeString(payload.BodyBase64)
		if err != nil {
			return ResponsePayload{}, fmt.Errorf("invalid request body base64: %w", err)
		}
		bodyReader = bytes.NewReader(rawBody)
		bodyLen = int64(len(rawBody))
	}

	req, err := http.NewRequest(method, parsedURL.String(), bodyReader)
	if err != nil {
		return ResponsePayload{}, err
	}
	if bodyLen > 0 {
		req.ContentLength = bodyLen
	}

	for k, v := range payload.Headers {
		if strings.EqualFold(k, "Host") {
			req.Host = v
			continue
		}
		req.Header.Set(k, v)
	}

	client := s.client
	if payload.TimeoutMs > 0 {
		c := *s.client
		c.Timeout = time.Duration(payload.TimeoutMs) * time.Millisecond
		client = &c
	}

	resp, err := client.Do(req)
	if err != nil {
		return ResponsePayload{}, err
	}
	defer resp.Body.Close()

	limited := io.LimitReader(resp.Body, maxResponseBytes+1)
	respBytes, err := io.ReadAll(limited)
	if err != nil {
		return ResponsePayload{}, err
	}
	if len(respBytes) > maxResponseBytes {
		return ResponsePayload{}, errors.New("response body exceeded 50 MiB limit")
	}

	headers := make(map[string]string, len(resp.Header))
	for k, vals := range resp.Header {
		headers[strings.ToLower(k)] = strings.Join(vals, ", ")
	}

	return ResponsePayload{
		Status:     resp.StatusCode,
		StatusText: resp.Status,
		Headers:    headers,
		BodyBase64: base64.StdEncoding.EncodeToString(respBytes),
	}, nil
}
