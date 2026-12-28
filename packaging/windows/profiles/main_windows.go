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
	if args[0] == "create" && len(args) == 2 {
		if err := provision(home); err != nil {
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
	rt, err := tools(home, sid, args[2])
	if err != nil {
		return 1, fmt.Errorf("Could not prepare the Windows worker tools: %w", err)
	}
	// Avoid resolving worker scripts via private ancestor directories. The
	// bridge itself is created under a protected, read-only worker DACL.
	return runWorker(home, filepath.Join(rt, "node.exe"), rt, append([]string{"--preserve-symlinks", "--preserve-symlinks-main", "worker.mjs"}, args[3:]...))
}

// The only files the other SID needs to read from our profile are executables
// and the fixed worker script. Never grant it access to the app or checkout.
func tools(home, sid, cli string) (string, error) {
	if !filepath.IsAbs(cli) || !strings.EqualFold(filepath.Ext(cli), ".exe") {
		return "", errors.New("Select an Antigravity executable.")
	}
	self, err := os.Executable()
	if err != nil {
		return "", err
	}
	runtime := filepath.Dir(self)
	src := []string{filepath.Join(runtime, "node.exe"), filepath.Join(filepath.Dir(runtime), "dist", "src", "windows-child.js"), cli, filepath.Join(filepath.Dir(runtime), "dist", "src", "skill-reader.mjs")}
	names := []string{"node.exe", "worker.mjs", "agy.exe", "skill-reader.mjs"}
	digest := sha256.New()
	fmt.Fprintln(digest, sid)
	for i, name := range src {
		stat, err := os.Stat(name)
		if err != nil || !stat.Mode().IsRegular() {
			return "", errors.New("Reinstall the Windows app and CLI.")
		}
		fmt.Fprintln(digest, name, stat.Size(), stat.ModTime().UnixNano())
		// Portable packages normalize timestamps, including scripts which
		// can change between releases without changing length.
		if i == 1 || i == 3 {
			data, err := os.ReadFile(name)
			if err != nil {
				return "", err
			}
			digest.Write(data)
		}
	}
	target := filepath.Join(home, "tools-"+hex.EncodeToString(digest.Sum(nil)[:12]))
	if stat, err := os.Lstat(target); err == nil && stat.IsDir() {
		return target, nil
	}
	owner, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return "", err
	}
	acl, err := windows.SecurityDescriptorFromString("D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;" + owner.User.Sid.String() + ")(A;OICI;FRFX;;;" + sid + ")")
	if err != nil {
		return "", err
	}
	sa := windows.SecurityAttributes{SecurityDescriptor: acl}
	sa.Length = uint32(unsafe.Sizeof(sa))
	temp := fmt.Sprintf("%s.new-%d", target, os.Getpid())
	u, err := windows.UTF16PtrFromString(temp)
	if err != nil {
		return "", err
	}
	if err = windows.CreateDirectory(u, &sa); err != nil {
		return "", err
	}
	defer os.RemoveAll(temp)
	for i, name := range src {
		if err = copyTool(filepath.Join(temp, names[i]), name); err != nil {
			return "", err
		}
	}
	if err = os.WriteFile(filepath.Join(temp, "agyswarm-tools.id"), []byte(sid+" "+filepath.Base(target)), 0600); err != nil {
		return "", err
	}
	if err = os.Rename(temp, target); err != nil {
		if stat, e := os.Lstat(target); e != nil || !stat.IsDir() {
			return "", err
		}
	}
	cleanTools(home, sid, target)
	return target, nil
}

// Remove only our known files in an identified tools cache. Never recursively
// delete a profile directory or follow a directory junction. An in-use file
// can be retried after the next release.
var cacheName = regexp.MustCompile("^tools-[a-f0-9]{24}$")

func cleanTools(home, sid, keep string) {
	entries, err := os.ReadDir(home)
	if err != nil {
		return
	}
	for _, entry := range entries {
		folder := filepath.Join(home, entry.Name())
		if folder == keep || !entry.IsDir() || !cacheName.MatchString(entry.Name()) {
			continue
		}
		marker := filepath.Join(folder, "agyswarm-tools.id")
		stat, err := os.Lstat(marker)
		if err != nil || !stat.Mode().IsRegular() || stat.Size() > 160 {
			continue
		}
		b, err := os.ReadFile(marker)
		if err != nil || string(b) != sid+" "+entry.Name() {
			continue
		}
		complete := true
		for _, name := range []string{"worker.mjs", "skill-reader.mjs", "agy.exe", "node.exe"} {
			if err = os.Remove(filepath.Join(folder, name)); err != nil && !os.IsNotExist(err) {
				complete = false
			}
		}
		if complete {
			os.Remove(marker)
			os.Remove(folder)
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
