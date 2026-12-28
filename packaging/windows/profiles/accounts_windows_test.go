package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"golang.org/x/sys/windows"
)

func acctHosted() bool {
	return runtime.GOOS == "windows" && os.Getenv("GITHUB_ACTIONS") == "true" &&
		os.Getenv("RUNNER_ENVIRONMENT") == "github-hosted" && os.Getenv("RUNNER_OS") == "Windows"
}

// ShellExecuteExW reopens this exact test executable. Use the normal elevated
// entry point, including its peer checks. Nothing here ships in the helper.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == "admin" {
		if !acctHosted() || elevated(os.Args[2:]) != nil {
			os.Exit(1)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func TestAccountIPC(t *testing.T) {
	if !acctHosted() {
		t.Skip("Only a disposable GitHub-hosted Windows runner may create test accounts")
	}
	if !windows.GetCurrentProcessToken().IsElevated() {
		t.Fatal("This test requires an elevated hosted Windows runner")
	}
	root := t.TempDir()
	fresh := func() (string, acctScope) {
		home := filepath.Join(root, "profiles", acctRandom(8))
		if err := os.MkdirAll(home, 0700); err != nil {
			t.Fatal(err)
		}
		scope, done, err := acctOpen(home)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(done)
		if _, err = scope.read(); !errors.Is(err, os.ErrNotExist) {
			t.Fatal("Expected an empty temporary profile")
		}
		return home, scope
	}
	home, s := fresh()
	otherHome, other := fresh()
	// If the pipe fails after local storage succeeds, use the direct
	// administrator path to remove this test's account before deleting files.
	t.Cleanup(func() {
		if err := removeAccount(home); err != nil {
			t.Errorf("Test account cleanup failed: %v", err)
		}
	})

	if err := s.transactIPC("create", acctIdentity{}); err != nil {
		t.Fatalf("Create via administrator pipe failed: %v", err)
	}
	id, err := s.read()
	if err != nil || s.verify(id) != nil || id.authenticate() != nil {
		t.Fatal("Could not verify provisioned standard user")
	}
	user, sid, password, err := loadAccount(home)
	if err != nil || id != (acctIdentity{user, sid, password}) {
		t.Fatal("DPAPI reload did not preserve the account")
	}
	if other.verify(id) == nil {
		t.Fatal("Management marker accepted a different profile")
	}
	record, err := os.ReadFile(s.file)
	if err != nil || bytes.Contains(record, []byte(password)) {
		t.Fatal("Expected a protected record")
	}
	if err = os.WriteFile(other.file, record, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = other.read(); !errors.Is(err, acctInvalid) {
		t.Fatal("DPAPI accepted a copied record")
	}
	if _, _, _, err = loadAccount(otherHome); !errors.Is(err, acctInvalid) {
		t.Fatal("Loaded a copied record")
	}
	if err = other.transactIPC("remove", id); !errors.Is(err, acctInvalid) {
		t.Fatal("Removal must reject a different management marker")
	}
	if err = s.verify(id); err != nil {
		t.Fatal("The rejected removal changed the account")
	}
	if err = s.transactIPC("remove", id); err != nil {
		t.Fatalf("Remove via administrator pipe failed: %v", err)
	}
	if _, err = s.lookup(id.User); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("Expected test account to be gone")
	}
	if err = removeAccount(home); err != nil {
		t.Fatal("Could not clean up a stale record")
	}
	if _, err = os.Stat(s.file); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("Test record still present")
	}
}
