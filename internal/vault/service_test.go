package vault

import (
	"testing"

	"github.com/zalando/go-keyring"
)

type memoryKeyring struct {
	data map[string]string
}

func (m *memoryKeyring) Set(service, user, password string) error {
	m.data[service+"::"+user] = password
	return nil
}

func (m *memoryKeyring) Get(service, user string) (string, error) {
	v, ok := m.data[service+"::"+user]
	if !ok {
		return "", keyring.ErrNotFound
	}
	return v, nil
}

func (m *memoryKeyring) Delete(service, user string) error {
	k := service + "::" + user
	if _, ok := m.data[k]; !ok {
		return keyring.ErrNotFound
	}
	delete(m.data, k)
	return nil
}

func TestVaultServiceCRUD(t *testing.T) {
	svc := NewServiceWithBackend(&memoryKeyring{data: map[string]string{}})

	// Missing secret returns empty string, not error.
	if val, err := svc.GetSecret("mount-s3-1"); err != nil || val != "" {
		t.Fatalf("expected empty secret for missing key, got %q err=%v", val, err)
	}

	if err := svc.SetSecret("mount-s3-1", `{"secretAccessKey":"top-secret"}`); err != nil {
		t.Fatalf("SetSecret failed: %v", err)
	}

	got, err := svc.GetSecret("mount-s3-1")
	if err != nil || got != `{"secretAccessKey":"top-secret"}` {
		t.Fatalf("unexpected GetSecret result: %q err=%v", got, err)
	}

	if err := svc.DeleteSecret("mount-s3-1"); err != nil {
		t.Fatalf("DeleteSecret failed: %v", err)
	}

	if val, err := svc.GetSecret("mount-s3-1"); err != nil || val != "" {
		t.Fatalf("expected empty after delete, got %q err=%v", val, err)
	}
}
