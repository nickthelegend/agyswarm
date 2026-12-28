// Windows starts this helper once per invocation. It owns exactly one child job
// and has no interactive shell or long-lived broker for other workers.
package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	launchAdvapi = windows.NewLazySystemDLL("advapi32.dll")
	launchLogon  = launchAdvapi.NewProc("LogonUserW")
	launchCreate = launchAdvapi.NewProc("CreateProcessWithLogonW")
)

// Check only the provisioned account. Querying another user's process token
// after creation can require debug privileges. A normal local logon lets us
// verify the SID and reject even a UAC-filtered Administrators membership.
func launchCheckAccount(user, domain, secret *uint16, sid string) error {
	const interactive, defaultProvider = 2, 0
	var token windows.Token
	ok, _, err := launchLogon.Call(
		uintptr(unsafe.Pointer(user)), uintptr(unsafe.Pointer(domain)), uintptr(unsafe.Pointer(secret)),
		interactive, defaultProvider, uintptr(unsafe.Pointer(&token)),
	)
	if ok == 0 {
		return fmt.Errorf("Windows could not sign in the local worker: %w", err)
	}
	defer token.Close()
	identity, err := token.GetTokenUser()
	if err != nil || identity.User.Sid.String() != sid {
		return errors.New("The local worker identity has changed.")
	}
	var elevated, size uint32
	err = windows.GetTokenInformation(token, windows.TokenElevation, (*byte)(unsafe.Pointer(&elevated)), 4, &size)
	if err != nil || size != 4 || elevated != 0 {
		return errors.New("The worker must run with a standard Windows account.")
	}
	groups, err := token.GetTokenGroups()
	if err != nil {
		return errors.New("Could not verify the Windows worker's groups.")
	}
	for _, group := range groups.AllGroups() {
		if group.Sid.IsWellKnown(windows.WinBuiltinAdministratorsSid) {
			return errors.New("The worker account cannot belong to Administrators.")
		}
	}
	return nil
}

// Keep the local secret out of argv, the environment, the pipes and errors.
// LOGON_WITH_PROFILE + a NULL environment asks Windows for the target user's
// profile and environment, including HKCU and its own credential storage.
func launchSuspended(home, cli, cwd string, args []string, si *windows.StartupInfo) (windows.ProcessInformation, error) {
	var pi windows.ProcessInformation
	if cwd == "" {
		cwd = filepath.Dir(cli)
	}
	if !filepath.IsAbs(cli) || !strings.EqualFold(filepath.Ext(cli), ".exe") ||
		!filepath.IsAbs(cwd) || strings.ContainsRune(cli, '"') {
		return pi, errors.New("Expected an absolute Windows worker executable and working directory.")
	}
	app, err := windows.UTF16PtrFromString(cli)
	if err != nil {
		return pi, errors.New("Invalid Windows worker executable.")
	}
	dir, err := windows.UTF16PtrFromString(cwd)
	if err != nil {
		return pi, errors.New("Invalid Windows worker folder.")
	}
	// CreateProcessWithLogonW requires a writable command line and has a
	// 1024-character limit. All prompts and file data travel over stdin.
	line, err := windows.UTF16FromString(windows.ComposeCommandLine(append([]string{cli}, args...)))
	if err != nil || len(line) > 1024 {
		return pi, errors.New("Invalid or overly long Windows worker arguments.")
	}
	name, sid, password, err := loadAccount(home)
	if err != nil {
		return pi, err
	}
	user, err := windows.UTF16PtrFromString(name)
	if err != nil || name == "" || strings.ContainsAny(name, "\\/@") {
		return pi, errors.New("Expected a local Windows worker account.")
	}
	domain, _ := windows.UTF16PtrFromString(".")
	secret, err := windows.UTF16FromString(password)
	if err != nil || len(secret) < 2 {
		return pi, errors.New("The local worker sign-in is unavailable.")
	}
	defer clear(secret)
	if err = launchCheckAccount(user, domain, &secret[0], sid); err != nil {
		return pi, err
	}
	const withProfile = 1
	ok, _, err := launchCreate.Call(
		uintptr(unsafe.Pointer(user)), uintptr(unsafe.Pointer(domain)), uintptr(unsafe.Pointer(&secret[0])),
		withProfile, uintptr(unsafe.Pointer(app)), uintptr(unsafe.Pointer(&line[0])),
		windows.CREATE_NO_WINDOW|windows.CREATE_SUSPENDED, 0, uintptr(unsafe.Pointer(dir)),
		uintptr(unsafe.Pointer(si)), uintptr(unsafe.Pointer(&pi)),
	)
	if ok == 0 {
		return pi, fmt.Errorf("Windows could not launch the local worker. Check Secondary Logon and file access: %w", err)
	}
	return pi, nil
}

// Use dedicated anonymous pipes. No caller-owned file, console or socket
// handle crosses the user boundary. Only the worker's three ends inherit.
func launchPipe(input bool) (parent, child *os.File, err error) {
	parent, child, err = os.Pipe()
	if err != nil {
		return nil, nil, err
	}
	if input {
		parent, child = child, parent
	}
	const inherit = windows.HANDLE_FLAG_INHERIT
	err = windows.SetHandleInformation(windows.Handle(parent.Fd()), inherit, 0)
	if err == nil {
		err = windows.SetHandleInformation(windows.Handle(child.Fd()), inherit, inherit)
	}
	if err != nil {
		parent.Close()
		child.Close()
		return nil, nil, fmt.Errorf("Could not isolate the worker pipes: %w", err)
	}
	return parent, child, nil
}

// Watch the actual launching process, not just stdin EOF (a normal end of
// headless input). A process handle stays bound even if Windows reuses a PID.
func launchParent() (windows.Handle, error) {
	const access = windows.SYNCHRONIZE | windows.PROCESS_QUERY_LIMITED_INFORMATION
	pid := os.Getppid()
	if pid <= 0 {
		return 0, errors.New("The worker launcher is unavailable.")
	}
	parent, err := windows.OpenProcess(access, false, uint32(pid))
	if err != nil {
		return 0, fmt.Errorf("Could not monitor the worker launcher: %w", err)
	}
	var born, started, end, kernel, user windows.Filetime
	if windows.GetProcessTimes(parent, &born, &end, &kernel, &user) != nil ||
		windows.GetProcessTimes(windows.CurrentProcess(), &started, &end, &kernel, &user) != nil ||
		born.Nanoseconds() > started.Nanoseconds() {
		windows.CloseHandle(parent)
		return 0, errors.New("The worker launcher is no longer available.")
	}
	return parent, nil
}

// Assign the worker before its first instruction. Closing the last job handle
// kills outstanding descendants, including when the helper is forcibly stopped.
func launchWait(parent windows.Handle, home, cli, cwd string, args []string, si *windows.StartupInfo) (int, error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 1, fmt.Errorf("Could not create the worker job: %w", err)
	}
	defer windows.CloseHandle(job)
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		return 1, fmt.Errorf("Could not supervise the worker job: %w", err)
	}
	pi, err := launchSuspended(home, cli, cwd, args, si)
	if err != nil {
		return 1, err
	}
	defer windows.CloseHandle(pi.Process)
	defer windows.CloseHandle(pi.Thread)
	if err := windows.AssignProcessToJobObject(job, pi.Process); err != nil {
		windows.TerminateProcess(pi.Process, 1)
		return 1, fmt.Errorf("Could not attach the worker to its job: %w", err)
	}
	if state, err := windows.WaitForSingleObject(parent, 0); err != nil || state != uint32(windows.WAIT_TIMEOUT) {
		return 1, errors.New("The worker launcher stopped.")
	}
	if _, err := windows.ResumeThread(pi.Thread); err != nil {
		return 1, fmt.Errorf("Could not start the worker thread: %w", err)
	}
	state, err := windows.WaitForMultipleObjects([]windows.Handle{pi.Process, parent}, false, windows.INFINITE)
	if err != nil {
		return 1, fmt.Errorf("Could not monitor the Windows worker: %w", err)
	}
	if state != windows.WAIT_OBJECT_0 {
		return 1, errors.New("The worker launcher stopped.")
	}
	var code uint32
	if err = windows.GetExitCodeProcess(pi.Process, &code); err != nil {
		return 1, fmt.Errorf("Could not read the Windows worker exit code: %w", err)
	}
	return int(code), nil
}

func runWorker(home, cli, cwd string, args []string) (int, error) {
	parent, err := launchParent()
	if err != nil {
		return 1, err
	}
	defer windows.CloseHandle(parent)
	input, stdin, err := launchPipe(true)
	if err != nil {
		return 1, err
	}
	defer input.Close()
	defer stdin.Close()
	output, stdout, err := launchPipe(false)
	if err != nil {
		return 1, err
	}
	defer output.Close()
	defer stdout.Close()
	diagnostics, stderr, err := launchPipe(false)
	if err != nil {
		return 1, err
	}
	defer diagnostics.Close()
	defer stderr.Close()
	si := windows.StartupInfo{
		Flags:      windows.STARTF_USESTDHANDLES | windows.STARTF_USESHOWWINDOW,
		ShowWindow: windows.SW_HIDE,
		StdInput:   windows.Handle(stdin.Fd()),
		StdOutput:  windows.Handle(stdout.Fd()),
		StdErr:     windows.Handle(stderr.Fd()),
	}
	si.Cb = uint32(unsafe.Sizeof(si))
	// Concurrent byte streams avoid deadlocking on large output or binary input.
	// The caller can leave stdin open during login. Never wait on it at exit.
	go func() {
		io.Copy(input, os.Stdin)
		input.Close()
	}()
	drained := make(chan error, 2)
	copyOutput := func(to, from *os.File) {
		_, err := io.Copy(to, from)
		from.Close()
		drained <- err
	}
	go copyOutput(os.Stdout, output)
	go copyOutput(os.Stderr, diagnostics)
	code, err := launchWait(parent, home, cli, cwd, args, &si)
	stdin.Close()
	stdout.Close()
	stderr.Close()
	if err != nil {
		return 1, err
	}
	timer := time.NewTimer(10 * time.Second)
	defer timer.Stop()
	for range 2 {
		select {
		case err := <-drained:
			if err != nil {
				return 1, errors.New("Could not forward Windows worker output.")
			}
		case <-timer.C:
			return 1, errors.New("Timed out forwarding Windows worker output.")
		}
	}
	return code, nil
}
