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
		if _, err := os.Stat(s.file); errors.Is(err, os.ErrNotExist) {
			_ = s.pending().moveRecord(s.file)
		}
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
	// Simulate an app exit after the administrator committed, before the
	// app promoted the durable pending record. Never expose it to launch.
	if err = s.moveRecord(s.pending().file); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err = loadAccount(home); !errors.Is(err, acctInvalid) {
		t.Fatal("Launched with a pending record")
	}
	release, err := s.claimSetup()
	if err != nil {
		t.Fatal(err)
	}
	_, conflict := s.recoverSetup(true)
	release()
	if !errors.Is(conflict, acctIPC) {
		t.Fatal("Recovery raced an administrator transaction")
	}
	if ready, err := s.recoverSetup(true); err != nil || !ready {
		t.Fatal("Did not recover a committed Windows user")
	}
	if recovered, err := s.read(); err != nil || recovered != id {
		t.Fatal("Recovery changed the original identity")
	}
	if err = os.WriteFile(other.file, record, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = other.read(); !errors.Is(err, acctInvalid) {
		t.Fatal("DPAPI accepted a copied record")
	}
	if _, err = other.recoverSetup(true); !errors.Is(err, acctInvalid) {
		t.Fatal("Recovery accepted a record from another profile")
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
	// Old builds could leave a final record after administrative rollback.
	if _, err = s.recoverSetup(false); !errors.Is(err, acctInvalid) {
		t.Fatal("Discarded a configured worker's record")
	}
	if ready, err := s.recoverSetup(true); err != nil || ready {
		t.Fatal("Could not retry interrupted legacy setup")
	}
	if err = os.WriteFile(s.pending().file, record, 0600); err != nil {
		t.Fatal(err)
	}
	if ready, err := s.recoverSetup(true); err != nil || ready {
		t.Fatal("Could not retry after administrator rollback")
	}
	archives, err := filepath.Glob(s.file + ".interrupted-*")
	if err != nil || len(archives) != 2 {
		t.Fatal("Interrupted records were not preserved")
	}
	for _, path := range archives {
		if b, err := os.ReadFile(path); err != nil || !bytes.Equal(b, record) {
			t.Fatal("Recovery changed the protected record")
		}
	}
	if err = os.WriteFile(s.file, record, 0600); err != nil {
		t.Fatal(err)
	}
	if err = removeAccount(home); err != nil {
		t.Fatal("Could not clean up a stale record")
	}
	if _, err = os.Stat(s.file); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("Test record still present")
	}
}
