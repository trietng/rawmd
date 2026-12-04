package vault

import (
	"errors"
	"strings"

	"github.com/zalando/go-keyring"
)

const keyringServiceName = "dev.rawmd.app"

// Backend abstracts OS keychain operations so unit tests stay isolated from the host keychain.
type Backend interface {
	Set(service, user, password string) error
	Get(service, user string) (string, error)
	Delete(service, user string) error
}

type osKeyringBackend struct{}

func (osKeyringBackend) Set(service, user, password string) error {
	return keyring.Set(service, user, password)
}

func (osKeyringBackend) Get(service, user string) (string, error) {
	return keyring.Get(service, user)
}

func (osKeyringBackend) Delete(service, user string) error {
	return keyring.Delete(service, user)
}

// Service stores remote mount credentials (S3 secret keys, WebDAV passwords) in the OS keychain.
type Service struct {
	backend Backend
}

// NewService creates a VaultService backed by the OS native credential manager.
func NewService() *Service {
	return &Service{backend: osKeyringBackend{}}
}

// NewServiceWithBackend creates a VaultService with a custom backend (for testing).
func NewServiceWithBackend(backend Backend) *Service {
	return &Service{backend: backend}
}

// SetSecret persists a secret value under key in the OS keychain.
func (s *Service) SetSecret(key, value string) error {
	cleanKey := strings.TrimSpace(key)
	if cleanKey == "" {
		return errors.New("secret key cannot be empty")
	}
	return s.backend.Set(keyringServiceName, cleanKey, value)
}

// GetSecret retrieves a secret from the OS keychain, returning "" if not found.
func (s *Service) GetSecret(key string) (string, error) {
	cleanKey := strings.TrimSpace(key)
	if cleanKey == "" {
		return "", errors.New("secret key cannot be empty")
	}
	val, err := s.backend.Get(keyringServiceName, cleanKey)
	if err != nil {
		if errors.Is(err, keyring.ErrNotFound) {
			return "", nil
		}
		return "", err
	}
	return val, nil
}

// DeleteSecret removes a secret from the OS keychain (ignoring missing entries).
func (s *Service) DeleteSecret(key string) error {
	cleanKey := strings.TrimSpace(key)
	if cleanKey == "" {
		return errors.New("secret key cannot be empty")
	}
	err := s.backend.Delete(keyringServiceName, cleanKey)
	if errors.Is(err, keyring.ErrNotFound) {
		return nil
	}
	return err
}
