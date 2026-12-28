// Test CLI compiled only on disposable Windows runners. All test users write
// the same generic test target with different, non-secret Windows usernames.
// No lookup of any real application credential or Google session.
package main

import (
	"fmt"
	"golang.org/x/sys/windows"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unsafe"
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
		var c *credential
		if r, _, _ := dll.NewProc("CredReadW").Call(uintptr(unsafe.Pointer(target)), 1, 0, uintptr(unsafe.Pointer(&c))); r == 0 {
			os.Exit(1)
		}
		if windows.UTF16PtrToString(c.User) != u {
			panic("wrong test user")
		}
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
		if !strings.Contains(args, "--no-server") {
			panic("missing worker mode")
		}
		body, _ := io.ReadAll(os.Stdin)
		if !strings.Contains(string(body), "Test worker edit") {
			panic("missing stdin")
		}
		root, _ := os.Getwd()
		if !strings.HasPrefix(strings.ToLower(root), strings.ToLower(filepath.Join(os.Getenv("USERPROFILE"), ".agyswarm-turn-"))) {
			panic("incorrect folder")
		}
		if data, err := os.ReadFile("original.txt"); err != nil || string(data) != "original" {
			panic("missing checkout")
		}
		if err := os.WriteFile("output.txt", []byte(u), 0600); err != nil {
			panic(err)
		}
		fmt.Printf("{\"event\":\"result\",\"result\":{\"status\":\"SUCCESS\",\"response\":\"%s\"}}\n", u)
	}
}
