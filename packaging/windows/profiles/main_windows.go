// The app invokes this helper without elevation. Only the narrowly scoped
// account transaction ever requests UAC. No project command runs in it.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

var workerPathID = regexp.MustCompile("^[a-f0-9]{16}$")

func main() {
	code, err := handle(os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		// Preserve CLI exit 1 for a genuine signed-out login --status.
		// A failure before the CLI ran is a local worker problem.
		if len(os.Args) > 1 && os.Args[1] == "worker" {
			os.Exit(125)
		}
		os.Exit(1)
	}
	os.Exit(code)
}

func handle(args []string) (int, error) {
	if len(args) > 0 && args[0] == "admin" {
		return 0, elevated(args[1:])
	}
	if len(args) < 2 {
		return 1, errors.New("Use the Windows profile controls in AgySwarm.")
	}
	home := filepath.Clean(args[1])
	if !filepath.IsAbs(home) || strings.HasPrefix(home, "\\\\") || !workerPathID.MatchString(filepath.Base(home)) || filepath.Base(filepath.Dir(home)) != "profiles" {
		return 1, errors.New("Select a local worker folder.")
	}
	if args[0] == "remove" && len(args) == 2 {
		_, sid, _, _ := loadAccount(home)
		if err := removeAccount(home); err != nil {
			return 1, err
		}
		if sid != "" {
			cleanTools(home, sid, "")
		}
		return 0, nil
	}
	if (args[0] == "create" || args[0] == "setup") && len(args) == 2 {
		if err := provision(home, args[0] == "setup"); err != nil {
			return 1, err
		}
		user, _, _, err := loadAccount(home)
		if err == nil {
			fmt.Println(user)
		}
		return 0, err
	}
	if args[0] != "worker" || len(args) < 5 {
		return 1, errors.New("Unknown Windows worker action.")
	}
	_, sid, _, err := loadAccount(home)
	if err != nil {
		return 1, err
	}
	lease, err := tools(home, sid, args[2])
	if err != nil {
		return 1, fmt.Errorf("Could not prepare the Windows worker tools: %w", err)
	}
	defer lease.Close()
	rt := filepath.Dir(lease.Name())
	// Avoid resolving worker scripts via private ancestor directories. The
	// bridge itself is created under a protected, read-only worker DACL.
	return runWorker(home, filepath.Join(rt, "node.exe"), rt, append([]string{"--preserve-symlinks", "--preserve-symlinks-main", "worker.mjs"}, args[3:]...))
}

// The only files the other SID needs to read from our profile are executables
// and the fixed worker script. Never grant it access to the app or checkout.
func tools(home, sid, cli string) (*os.File, error) {
	if !filepath.IsAbs(cli) || !strings.EqualFold(filepath.Ext(cli), ".exe") {
		return nil, errors.New("Select an Antigravity executable.")
	}
	self, err := os.Executable()
	if err != nil {
		return nil, err
	}
	runtime := filepath.Dir(self)
	src := []string{filepath.Join(runtime, "node.exe"), filepath.Join(filepath.Dir(runtime), "dist", "src", "windows-child.js"), cli, filepath.Join(filepath.Dir(runtime), "dist", "src", "skill-reader.mjs")}
	sizes := make([]int64, len(src))
	digest := sha256.New()
	fmt.Fprintln(digest, sid)
	for i, name := range src {
		stat, err := os.Stat(name)
		if err != nil || !stat.Mode().IsRegular() {
			return nil, errors.New("Reinstall the Windows app and CLI.")
		}
		sizes[i] = stat.Size()
		fmt.Fprintln(digest, name, stat.Size(), stat.ModTime().UnixNano())
		// Portable packages normalize timestamps, including scripts which
		// can change between releases without changing length.
		if i == 1 || i == 3 {
			data, err := os.ReadFile(name)
			if err != nil {
				return nil, err
			}
			digest.Write(data)
		}
	}
	target := filepath.Join(home, "tools-"+hex.EncodeToString(digest.Sum(nil)[:12]))
	if lease := useTools(target, sid, sizes); lease != nil {
		return lease, nil
	}
	// An interrupted cleanup can leave just part of a marked cache. Never
	// remove an unknown folder or a newly repaired cache from a racing launch.
	removeTools(target, sid, sizes)
	owner, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	acl, err := windows.SecurityDescriptorFromString("D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;" + owner.User.Sid.String() + ")(A;OICI;FRFX;;;" + sid + ")")
	if err != nil {
		return nil, err
	}
	sa := windows.SecurityAttributes{SecurityDescriptor: acl}
	sa.Length = uint32(unsafe.Sizeof(sa))
	temp := filepath.Join(home, ".tools-"+acctRandom(8))
	u, err := windows.UTF16PtrFromString(temp)
	if err != nil {
		return nil, err
	}
	if err = windows.CreateDirectory(u, &sa); err != nil {
		return nil, err
	}
	defer os.RemoveAll(temp)
	for i, name := range src {
		if err = copyTool(filepath.Join(temp, toolNames[i]), name); err != nil {
			return nil, err
		}
	}
	if err = os.WriteFile(filepath.Join(temp, "agyswarm-tools.id"), []byte(sid+" "+filepath.Base(target)), 0600); err != nil {
		return nil, err
	}
	// A concurrent launch may have completed the same copy first.
	err = os.Rename(temp, target)
	lease := useTools(target, sid, sizes)
	if lease == nil {
		if err != nil {
			return nil, err
		}
		return nil, errors.New("The Windows worker tools are incomplete. Retry setup.")
	}
	cleanTools(home, sid, target)
	return lease, nil
}

var cacheName = regexp.MustCompile("^tools-[a-f0-9]{24}$")
var toolNames = []string{"node.exe", "worker.mjs", "agy.exe", "skill-reader.mjs"}

// Keep a read-only handle for the entire job. Windows releases it even if
// this launcher is killed. Cleanup needs an exclusive open of the same marker.
func toolMarker(folder, sid string, share uint32) *os.File {
	stat, err := os.Lstat(folder)
	if err != nil || !stat.IsDir() || !cacheName.MatchString(filepath.Base(folder)) {
		return nil
	}
	marker := filepath.Join(folder, "agyswarm-tools.id")
	path, err := windows.UTF16PtrFromString(marker)
	if err != nil {
		return nil
	}
	h, err := windows.CreateFile(path, windows.GENERIC_READ, share, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil
	}
	f := os.NewFile(uintptr(h), marker)
	stat, err = f.Stat()
	if err != nil || !stat.Mode().IsRegular() || stat.Size() > 160 {
		f.Close()
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(f, 161))
	if err != nil || string(data) != sid+" "+filepath.Base(folder) {
		f.Close()
		return nil
	}
	return f
}

func toolsComplete(folder string, sizes []int64) bool {
	if len(sizes) != len(toolNames) {
		return false
	}
	for i, name := range toolNames {
		stat, err := os.Lstat(filepath.Join(folder, name))
		if err != nil || !stat.Mode().IsRegular() || stat.Size() != sizes[i] {
			return false
		}
	}
	return true
}

func useTools(folder, sid string, sizes []int64) *os.File {
	marker := toolMarker(folder, sid, windows.FILE_SHARE_READ)
	if marker != nil && !toolsComplete(folder, sizes) {
		marker.Close()
		return nil
	}
	return marker
}

// Remove only known files, never a whole directory or an active cache.
// Supplying expected sizes limits repairs to incomplete caches.
func removeTools(folder, sid string, sizes []int64) {
	marker := toolMarker(folder, sid, 0)
	if marker == nil {
		return
	}
	if toolsComplete(folder, sizes) {
		marker.Close()
		return
	}
	for _, name := range toolNames {
		if err := os.Remove(filepath.Join(folder, name)); err != nil && !os.IsNotExist(err) {
			marker.Close()
			return
		}
	}
	marker.Close()
	if os.Remove(marker.Name()) == nil {
		os.Remove(folder)
	}
}

func cleanTools(home, sid, keep string) {
	entries, err := os.ReadDir(home)
	if err != nil {
		return
	}
	for _, entry := range entries {
		folder := filepath.Join(home, entry.Name())
		if folder != keep && entry.IsDir() && cacheName.MatchString(entry.Name()) {
			removeTools(folder, sid, nil)
		}
	}
}

func copyTool(to, from string) error {
	src, err := os.Open(from)
	if err != nil {
		return err
	}
	defer src.Close()
	out, err := os.OpenFile(to, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, src)
	if e := out.Close(); err == nil {
		err = e
	}
	return err
}
