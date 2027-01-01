// Test CLI compiled only on disposable Windows runners. All test users write
// the same generic test target with different, non-secret Windows usernames.
// No lookup of any real application credential or Google session.
package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

type credential struct {
	Flags, Type     uint32
	Target, Comment *uint16
	When            windows.Filetime
	Size            uint32
	Blob            *byte
	Persist, Count  uint32
	Attributes      uintptr
	Alias, User     *uint16
}

func main() {
	u := os.Getenv("USERNAME")
	if !strings.HasPrefix(u, "Agy-") || os.Getenv("AGYSWARM_TEST_HOST") != "" {
		panic("unexpected logon")
	}
	args := strings.Join(os.Args[1:], " ")
	dll := windows.NewLazySystemDLL("advapi32.dll")
	target, _ := windows.UTF16PtrFromString("AgySwarm-CI-Only-Profile-Persistence")
	user, _ := windows.UTF16PtrFromString(u)
	requireMarker := func() {
		var c *credential
		if r, _, _ := dll.NewProc("CredReadW").Call(uintptr(unsafe.Pointer(target)), 1, 0, uintptr(unsafe.Pointer(&c))); r == 0 || c == nil {
			os.Exit(1)
		}
		defer dll.NewProc("CredFree").Call(uintptr(unsafe.Pointer(c)))
		if windows.UTF16PtrToString(c.User) != u || c.Blob == nil || c.Size != uint32(len("synthetic")) || string(unsafe.Slice(c.Blob, c.Size)) != "synthetic" {
			panic("wrong synthetic credential")
		}
	}
	switch args {
	case "--help":
		fmt.Println("  login   test\n  usage  test\n--input-format --output-format stream-json")
	case "login":
		marker := []byte("synthetic")
		c := credential{Type: 1, Target: target, User: user, Size: uint32(len(marker)), Blob: &marker[0], Persist: 2}
		if r, _, err := dll.NewProc("CredWriteW").Call(uintptr(unsafe.Pointer(&c)), 0); r == 0 {
			panic(err)
		}
		fmt.Println("https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=http%3A%2F%2Flocalhost%3A4587&state=synthetic")
	case "login --status":
		requireMarker()
		fmt.Println(u)
	case "logout":
		if r, _, err := dll.NewProc("CredDeleteW").Call(uintptr(unsafe.Pointer(target)), 1, 0); r == 0 {
			panic(err)
		}
	case "models":
		fmt.Println("qa-model")
	case "usage":
		fmt.Println(u)
	default:
		requireMarker()
		if !slices.Contains(os.Args[1:], "--no-server") {
			panic("missing worker mode")
		}
		body, err := io.ReadAll(os.Stdin)
		if err != nil {
			panic(err)
		}
		root, _ := os.Getwd()
		if !strings.HasPrefix(strings.ToLower(root), strings.ToLower(filepath.Join(os.Getenv("USERPROFILE"), ".agyswarm-turn-"))) {
			panic("incorrect folder")
		}
		if data, err := os.ReadFile("original.txt"); err != nil || string(data) != "original" {
			panic("missing checkout")
		}
		if strings.Contains(string(body), "Windows profile check.") {
			flags := os.Args[1:]
			mode := slices.Index(flags, "--mode")
			if mode < 0 || mode+1 >= len(flags) || flags[mode+1] != "plan" || slices.Contains(flags, "--dangerously-skip-permissions") || slices.Contains(flags, "--conversation") {
				panic("expected a fresh Plan turn")
			}
			fmt.Println(`{"event":"init"}`)
			time.Sleep(3 * time.Second)
			fmt.Println(`{"event":"result","result":{"status":"SUCCESS","response":"READY"}}`)
			return
		}
		if !strings.Contains(string(body), "Test worker edit") {
			panic("missing stdin")
		}
		if err := os.WriteFile("output.txt", []byte(u), 0600); err != nil {
			panic(err)
		}
		fmt.Printf("{\"event\":\"result\",\"result\":{\"status\":\"SUCCESS\",\"response\":\"%s\"}}\n", u)
	}
}
