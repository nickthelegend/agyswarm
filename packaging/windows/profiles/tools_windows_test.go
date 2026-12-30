package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

// No user accounts, credentials or elevated permissions needed.
func TestToolsCache(t *testing.T) {
	home := filepath.Join(t.TempDir(), "profile with spaces")
	folder := filepath.Join(home, "tools-0123456789abcdef01234567")
	const sid = "S-1-5-21-1-2-3-1001"
	if err := os.MkdirAll(folder, 0700); err != nil {
		t.Fatal(err)
	}
	write := func(name, data string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(folder, name), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	sizes := make([]int64, len(toolNames))
	for i, name := range toolNames {
		write(name, "tool")
		sizes[i] = 4
	}
	cleanTools(home, sid, "")
	if !toolsComplete(folder, sizes) || useTools(folder, sid, sizes) != nil {
		t.Fatal("an unmarked directory must be left alone and never used")
	}
	write("agyswarm-tools.id", sid+" "+filepath.Base(folder))
	cleanTools(home, "different-sid", "")
	cleanTools(home, sid, folder)
	removeTools(folder, sid, sizes)
	first, second := useTools(folder, sid, sizes), useTools(folder, sid, sizes)
	if first == nil || second == nil {
		t.Fatal("expected two concurrent launches to share a complete cache")
	}
	defer first.Close()
	defer second.Close()
	first.Close()
	cleanTools(home, sid, "")
	if !toolsComplete(folder, sizes) {
		t.Fatal("cleanup removed files still in use by the other job")
	}
	second.Close()
	write("agy.exe", "x")
	if useTools(folder, sid, sizes) != nil {
		t.Fatal("accepted a truncated executable")
	}
	write("agy.exe", "tool")
	if err := os.Remove(filepath.Join(folder, "worker.mjs")); err != nil {
		t.Fatal(err)
	}
	if useTools(folder, sid, sizes) != nil {
		t.Fatal("accepted an interrupted cleanup")
	}
	removeTools(folder, sid, sizes)
	if _, err := os.Stat(folder); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("could not clear a damaged, inactive cache for a fresh copy")
	}
}
