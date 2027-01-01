// A local worker's Windows account belongs to one AgySwarm profile.
// The normal process handles DPAPI and files. The elevated process never
// receives a file path, command, group name or caller-selected new username.
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	acctInvalid  = errors.New("Cannot verify this worker. Use its original Windows login and profile folder.")
	acctDenied   = errors.New("Windows did not approve the worker account change. Retry and confirm the administrator prompt.")
	acctFailed   = errors.New("Could not create the standard Windows worker. Check local account and password policies.")
	acctIPC      = errors.New("Could not confirm the Windows account transaction. Check the worker before retrying.")
	acctRollback = errors.New("Windows could not roll back a new worker. Check the AgySwarm accounts in Windows Settings.")
	acctStorage  = errors.New("Could not save the protected worker account. Check permissions on the profile folder.")
	acctName     = regexp.MustCompile(`^Agy-[0-9a-f]{16}$`)
	acctHex      = regexp.MustCompile(`^[0-9a-f]{64}$`)
	acctSID      = regexp.MustCompile(`^S-1-5-21-[0-9]{1,10}-[0-9]{1,10}-[0-9]{1,10}-[1-9][0-9]{3,9}$`)
	acctSAM      = windows.NewLazySystemDLL("netapi32.dll")
	acctAdd      = acctSAM.NewProc("NetUserAdd")
	acctDel      = acctSAM.NewProc("NetUserDel")
	acctGroup    = acctSAM.NewProc("NetLocalGroupAddMembers")
	acctRunAs    = windows.NewLazySystemDLL("shell32.dll").NewProc("ShellExecuteExW")
)

type acctIdentity struct {
	User, SID, Password string
}

type acctScope struct {
	owner, binding, file string
}

func acctRandom(size int) string {
	b := make([]byte, size)
	rand.Read(b)
	defer clear(b)
	return hex.EncodeToString(b)
}

func acctHash(text string) string {
	digest := sha256.Sum256([]byte(text))
	return hex.EncodeToString(digest[:])
}

func acctSecurity(sddl string) (*windows.SecurityAttributes, error) {
	sd, err := windows.SecurityDescriptorFromString(sddl)
	if err != nil {
		return nil, acctInvalid
	}
	sa := &windows.SecurityAttributes{SecurityDescriptor: sd}
	sa.Length = uint32(unsafe.Sizeof(*sa))
	return sa, nil
}

// Hold the resolved directory open without FILE_SHARE_DELETE for the whole
// transaction. A junction, network path or copied record cannot select a peer.
func acctOpen(home string) (acctScope, func(), error) {
	var scope acctScope
	// A domain controller has no private local SAM. Never modify domain accounts.
	if windows.RtlGetVersion().ProductType == 2 {
		return scope, nil, acctDenied
	}
	owner, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil || !filepath.IsAbs(home) || len(filepath.VolumeName(home)) != 2 {
		return scope, nil, acctInvalid
	}
	name, err := windows.UTF16PtrFromString(home)
	if err != nil {
		return scope, nil, acctInvalid
	}
	h, err := windows.CreateFile(name, windows.FILE_READ_ATTRIBUTES, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return scope, nil, acctInvalid
	}
	closeDir := func() { windows.CloseHandle(h) }
	var info windows.ByHandleFileInformation
	path := make([]uint16, 32768)
	n, err := windows.GetFinalPathNameByHandle(h, &path[0], uint32(len(path)), 0)
	if err != nil || n == 0 || n >= uint32(len(path)) || windows.GetFileInformationByHandle(h, &info) != nil ||
		info.FileAttributes&(windows.FILE_ATTRIBUTE_DIRECTORY|windows.FILE_ATTRIBUTE_REPARSE_POINT) != windows.FILE_ATTRIBUTE_DIRECTORY {
		closeDir()
		return scope, nil, acctInvalid
	}
	canonical := strings.TrimPrefix(windows.UTF16ToString(path[:n]), `\\?\`)
	drive := filepath.VolumeName(canonical)
	if len(drive) != 2 || windows.GetDriveType(windows.StringToUTF16Ptr(drive+`\`)) != 3 {
		closeDir()
		return scope, nil, acctInvalid
	}
	scope.owner = owner.User.Sid.String()
	scope.binding = acctHash("AgySwarm profile v1\x00" + strings.ToLower(canonical))
	scope.file = filepath.Join(canonical, "windows-account.dpapi")
	return scope, closeDir, nil
}

// The description uses the administrator-controlled usri23_comment field,
// not the editable user comment. It contains no Windows profile path.
func (s acctScope) marker(user string) string {
	return "AgySwarm managed worker v1 " + acctHash(s.owner+"\x00"+s.binding+"\x00"+user)
}

// The optional entropy binds the encrypted payload to both Windows SIDs
// and the profile directory. Never set CRYPTPROTECT_LOCAL_MACHINE.
func (s acctScope) crypt(input []byte, sid string, protect bool) ([]byte, error) {
	if len(input) == 0 || len(input) > 16384 || !acctSID.MatchString(sid) {
		return nil, acctInvalid
	}
	binding := sha256.Sum256([]byte("AgySwarm local account v1\x00" + s.owner + "\x00" + s.binding + "\x00" + sid))
	data := windows.DataBlob{Size: uint32(len(input)), Data: &input[0]}
	entropy := windows.DataBlob{Size: uint32(len(binding)), Data: &binding[0]}
	var out windows.DataBlob
	var err error
	if protect {
		err = windows.CryptProtectData(&data, nil, &entropy, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptUnprotectData(&data, nil, &entropy, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	if err != nil || out.Data == nil {
		return nil, acctInvalid
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	bytes := unsafe.Slice(out.Data, out.Size)
	defer clear(bytes)
	if len(bytes) == 0 || len(bytes) > 16384 {
		return nil, acctInvalid
	}
	return append([]byte(nil), bytes...), nil
}

type acctEnvelope struct {
	SID    string
	Sealed []byte
}

// A setup retry may start while the previous elevated helper is still
// rolling back. Keep a kernel object alive through that decision, including
// when UAC runs as a different administrator. Never wait on an existing
// object. Closing the last handle (even on process exit) releases the claim.
func (s acctScope) claimSetup() (func(), error) {
	name := "Global\\AgySwarm-setup-" + acctHash(s.owner+"\x00"+s.binding)
	h, err := windows.CreateMutex(nil, false, windows.StringToUTF16Ptr(name))
	if err != nil {
		if h != 0 {
			windows.CloseHandle(h)
		}
		return nil, acctIPC
	}
	return func() { windows.CloseHandle(h) }, nil
}

// The pending copy has the same protected scope as the final record, but
// launch and sign-in can only read the final name. Never replace a record.
func (s acctScope) pending() acctScope {
	s.file += ".pending"
	return s
}

func (s acctScope) moveRecord(to string) error {
	if windows.MoveFileEx(windows.StringToUTF16Ptr(s.file), windows.StringToUTF16Ptr(to), windows.MOVEFILE_WRITE_THROUGH) != nil {
		return acctStorage
	}
	return nil
}

func (s acctScope) store(id acctIdentity) error {
	if err := s.verify(id); err != nil {
		return acctInvalid
	}
	plain, err := json.Marshal(id)
	if err != nil {
		return acctStorage
	}
	defer clear(plain)
	sealed, err := s.crypt(plain, id.SID, true)
	if err != nil {
		return acctStorage
	}
	// Create with a protected, owner-only DACL. Windows ignores Unix 0600.
	sa, err := acctSecurity("D:P(A;;FA;;;" + s.owner + ")")
	if err != nil {
		return acctStorage
	}
	temp := s.file + "." + acctRandom(12) + ".tmp"
	h, err := windows.CreateFile(windows.StringToUTF16Ptr(temp), windows.GENERIC_WRITE, 0, sa, windows.CREATE_NEW, windows.FILE_FLAG_WRITE_THROUGH, 0)
	if err != nil {
		return acctStorage
	}
	f := os.NewFile(uintptr(h), temp)
	defer os.Remove(temp)
	err = json.NewEncoder(f).Encode(acctEnvelope{id.SID, sealed})
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err != nil || e != nil {
		return acctStorage
	}
	// No REPLACE_EXISTING. A second provisioning request must roll back.
	if windows.MoveFileEx(windows.StringToUTF16Ptr(temp), windows.StringToUTF16Ptr(s.file), windows.MOVEFILE_WRITE_THROUGH) != nil {
		return acctStorage
	}
	return nil
}

func (s acctScope) read() (acctIdentity, error) {
	var id acctIdentity
	h, err := windows.CreateFile(windows.StringToUTF16Ptr(s.file), windows.GENERIC_READ, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err == windows.ERROR_FILE_NOT_FOUND {
		return id, os.ErrNotExist
	}
	if err != nil {
		return id, acctInvalid
	}
	f := os.NewFile(uintptr(h), s.file)
	defer f.Close()
	var info windows.ByHandleFileInformation
	if windows.GetFileInformationByHandle(h, &info) != nil || info.FileAttributes&(windows.FILE_ATTRIBUTE_DIRECTORY|windows.FILE_ATTRIBUTE_REPARSE_POINT) != 0 ||
		info.NumberOfLinks != 1 || info.FileSizeHigh != 0 || info.FileSizeLow > 32768 {
		return id, acctInvalid
	}
	b, err := io.ReadAll(io.LimitReader(f, 32769))
	var env acctEnvelope
	if err != nil || len(b) != int(info.FileSizeLow) || json.Unmarshal(b, &env) != nil {
		return id, acctInvalid
	}
	plain, err := s.crypt(env.Sealed, env.SID, false)
	if err != nil {
		return id, acctInvalid
	}
	defer clear(plain)
	if json.Unmarshal(plain, &id) != nil || id.SID != env.SID || !id.valid() {
		return acctIdentity{}, acctInvalid
	}
	return id, nil
}

func (id acctIdentity) valid() bool {
	return acctName.MatchString(id.User) && acctSID.MatchString(id.SID) &&
		strings.HasPrefix(id.Password, "Aw7!") && acctHex.MatchString(id.Password[4:])
}

// NetUserGetInfo with a nil server queries the local machine, never a
// same-named domain user. Layouts match USER_INFO_23 and USER_INFO_1.
type acctInfo23 struct {
	Name, FullName, Comment *uint16
	Flags                   uint32
	SID                     *windows.SID
}
type acctInfo1 struct {
	Name, Password *uint16
	Age, Privilege uint32
	Home, Comment  *uint16
	Flags          uint32
	Script         *uint16
}

func (s acctScope) lookup(user string) (string, error) {
	if !acctName.MatchString(user) {
		return "", acctInvalid
	}
	var raw *byte
	err := windows.NetUserGetInfo(nil, windows.StringToUTF16Ptr(user), 23, &raw)
	if err == windows.Errno(2221) {
		return "", os.ErrNotExist
	} // NERR_UserNotFound
	if err != nil || raw == nil {
		return "", acctInvalid
	}
	defer windows.NetApiBufferFree(raw)
	info := (*acctInfo23)(unsafe.Pointer(raw))
	if windows.UTF16PtrToString(info.Name) != user || windows.UTF16PtrToString(info.Comment) != s.marker(user) ||
		info.SID == nil || !info.SID.IsValid() || !acctSID.MatchString(info.SID.String()) {
		return "", acctInvalid
	}
	return info.SID.String(), nil
}

func (s acctScope) verify(id acctIdentity) error {
	if !id.valid() {
		return acctInvalid
	}
	sid, err := s.lookup(id.User)
	if err != nil {
		return err
	}
	if sid != id.SID {
		return acctInvalid
	}
	return nil
}

func loadAccount(home string) (user, sid, password string, err error) {
	s, done, err := acctOpen(home)
	if err != nil {
		return "", "", "", err
	}
	defer done()
	id, err := s.read()
	if err != nil || s.verify(id) != nil {
		return "", "", "", acctInvalid
	}
	return id.User, id.SID, id.Password, nil
}

func (s acctScope) addUsersGroup(id acctIdentity) error {
	group, err := windows.CreateWellKnownSid(windows.WinBuiltinUsersSid)
	if err != nil {
		return acctFailed
	}
	name, _, _, err := group.LookupAccount("")
	if err != nil {
		return acctFailed
	}
	member, err := windows.StringToSid(id.SID)
	if err != nil {
		return acctFailed
	}
	// LOCALGROUP_MEMBERS_INFO_0 contains only a PSID.
	status, _, _ := acctGroup.Call(0, uintptr(unsafe.Pointer(windows.StringToUTF16Ptr(name))), 0, uintptr(unsafe.Pointer(&member)), 1)
	if status != 0 && status != uintptr(windows.ERROR_MEMBER_IN_ALIAS) {
		return acctFailed
	}
	return nil
}

// Use the same checks as launch, including filtered administrator tokens.
func (id acctIdentity) authenticate() error {
	password := windows.StringToUTF16(id.Password)
	defer clear(password)
	if launchCheckAccount(windows.StringToUTF16Ptr(id.User), windows.StringToUTF16Ptr("."), &password[0], id.SID) != nil {
		return acctInvalid
	}
	return nil
}

// Authenticate only an exact managed account. A reused name, an account
// promoted to administrator, or a changed password must never be deleted.
func (s acctScope) remove(id acctIdentity) error {
	release, err := s.claimSetup()
	if err != nil {
		return err
	}
	defer release()
	if s.verify(id) != nil || id.authenticate() != nil {
		return acctInvalid
	}
	return s.deleteVerified(id)
}

func (s acctScope) deleteVerified(id acctIdentity) error {
	if s.verify(id) != nil {
		return acctInvalid
	}
	status, _, _ := acctDel.Call(0, uintptr(unsafe.Pointer(windows.StringToUTF16Ptr(id.User))))
	if status != 0 {
		return acctDenied
	}
	return nil
}

func (s acctScope) create(commit func(acctIdentity) error) (err error) {
	release, err := s.claimSetup()
	if err != nil {
		return err
	}
	defer release()
	for range 4 {
		id := acctIdentity{User: "Agy-" + acctRandom(8), Password: "Aw7!" + acctRandom(32)}
		password := windows.StringToUTF16(id.Password)
		// USER_PRIV_USER, UF_SCRIPT | UF_NORMAL_ACCOUNT | UF_DONT_EXPIRE_PASSWD.
		info := acctInfo1{Name: windows.StringToUTF16Ptr(id.User), Password: &password[0], Privilege: 1,
			Comment: windows.StringToUTF16Ptr(s.marker(id.User)), Flags: 0x0001 | 0x0200 | 0x10000}
		status, _, _ := acctAdd.Call(0, 1, uintptr(unsafe.Pointer(&info)), 0)
		clear(password)
		if status == 2224 {
			continue
		} // NERR_UserExists
		if status != 0 {
			return acctFailed
		}
		id.SID, err = s.lookup(id.User)
		if err != nil {
			return acctRollback
		}
		// Only an account just created by this invocation can be rolled back.
		defer func() {
			if err != nil && s.deleteVerified(id) != nil {
				err = acctRollback
			}
		}()
		if err = s.addUsersGroup(id); err != nil {
			return err
		}
		if id.authenticate() != nil {
			return acctFailed
		}
		return commit(id)
	}
	return acctFailed
}

// The parent creates a local, single-use named pipe *before* invoking UAC.
// The child may run as a different (administrator) identity. Both endpoints
// authenticate the process at the other end, not just the random pipe name.
const acctPipePrefix = `\\.\pipe\AgySwarm-account-`

type acctPacket struct {
	Binding string
	Account acctIdentity
	Failure string
}

func acctReceive(f *os.File) (acctPacket, error) {
	var m acctPacket
	if json.NewDecoder(io.LimitReader(f, 4096)).Decode(&m) != nil {
		return acctPacket{}, acctIPC
	}
	return m, nil
}

type acctShellInfo struct {
	Size, Mask                        uint32
	Window                            windows.Handle
	Verb, File, Parameters, Directory *uint16
	Show                              int32
	Instance, IDList                  uintptr
	Class                             *uint16
	ClassKey                          uintptr
	HotKey                            uint32
	Icon                              uintptr
	Process                           windows.Handle
}

func acctElevate(action, channel string) (windows.Handle, error) {
	exe, err := os.Executable()
	if err != nil {
		return 0, acctDenied
	}
	system, err := windows.GetSystemDirectory()
	if err != nil {
		return 0, acctDenied
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err = windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED|windows.COINIT_DISABLE_OLE1DDE); err == nil {
		defer windows.CoUninitialize()
	}
	// SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI.
	// The approval dialog is still required. All arguments are app-generated.
	info := acctShellInfo{Mask: 0x40 | 0x100 | 0x400, Verb: windows.StringToUTF16Ptr("runas"),
		File: windows.StringToUTF16Ptr(exe), Directory: windows.StringToUTF16Ptr(system),
		Parameters: windows.StringToUTF16Ptr("admin " + action + " " + channel + " " + strconv.Itoa(os.Getpid())),
		Show:       windows.SW_HIDE}
	info.Size = uint32(unsafe.Sizeof(info))
	ok, _, _ := acctRunAs.Call(uintptr(unsafe.Pointer(&info)))
	if ok == 0 || info.Process == 0 {
		return 0, acctDenied
	}
	return info.Process, nil
}

func acctConnect(pipe, process windows.Handle) error {
	event, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return acctIPC
	}
	defer windows.CloseHandle(event)
	op := windows.Overlapped{HEvent: event}
	switch windows.ConnectNamedPipe(pipe, &op) {
	case nil, windows.ERROR_PIPE_CONNECTED:
	case windows.ERROR_IO_PENDING:
		var n uint32
		result, e := windows.WaitForMultipleObjects([]windows.Handle{event, process}, false, 30000)
		if e != nil || result != windows.WAIT_OBJECT_0 {
			windows.CancelIoEx(pipe, &op)
			windows.GetOverlappedResult(pipe, &op, &n, true)
			return acctIPC
		}
		if windows.GetOverlappedResult(pipe, &op, &n, true) != nil {
			return acctIPC
		}
	default:
		return acctIPC
	}
	pid, err := windows.GetProcessId(process)
	var actual uint32
	if err != nil || windows.GetNamedPipeClientProcessId(pipe, &actual) != nil || actual != pid {
		return acctIPC
	}
	return nil
}

func (s acctScope) transact(action string, id acctIdentity) error {
	if action != "create" && action != "remove" {
		return acctInvalid
	}
	if windows.GetCurrentProcessToken().IsElevated() {
		if action == "create" {
			return s.create(s.store)
		}
		return s.remove(id)
	}
	return s.transactIPC(action, id)
}

func (s acctScope) transactIPC(action string, id acctIdentity) error {
	if action != "create" && action != "remove" {
		return acctInvalid
	}
	channel := acctRandom(32)
	sa, err := acctSecurity("O:" + s.owner + "D:P(A;;GA;;;" + s.owner + ")(A;;GRGW;;;BA)")
	if err != nil {
		return err
	}
	pipe, err := windows.CreateNamedPipe(windows.StringToUTF16Ptr(acctPipePrefix+channel),
		windows.PIPE_ACCESS_DUPLEX|windows.FILE_FLAG_FIRST_PIPE_INSTANCE|windows.FILE_FLAG_OVERLAPPED,
		windows.PIPE_REJECT_REMOTE_CLIENTS, 1, 8192, 8192, 0, sa)
	if err != nil {
		return acctIPC
	}
	// Connect before handing the overlapped handle to Go's IO completion port.
	process, err := acctElevate(action, channel)
	if err != nil {
		windows.CloseHandle(pipe)
		return err
	}
	defer windows.CloseHandle(process)
	if acctConnect(pipe, process) != nil {
		windows.CloseHandle(pipe)
		return acctIPC
	}
	f := os.NewFile(uintptr(pipe), "worker account channel")
	defer f.Close()
	if f.SetDeadline(time.Now().Add(time.Minute)) != nil {
		return acctIPC
	}
	if json.NewEncoder(f).Encode(acctPacket{Binding: s.binding, Account: id}) != nil {
		return acctIPC
	}
	reply, err := acctReceive(f)
	if err != nil {
		return err
	}
	if reply.Failure != "" {
		for _, known := range []error{acctFailed, acctInvalid, acctDenied, acctRollback} {
			if reply.Failure == known.Error() {
				return known
			}
		}
		return acctIPC
	}
	if action == "create" {
		// The elevated process waits for this acknowledgement. Disconnecting
		// (including parent exit) before it arrives rolls back the new account.
		if _, err = s.read(); !errors.Is(err, os.ErrNotExist) {
			return acctInvalid
		}
		if err = s.pending().store(reply.Account); err != nil {
			return err
		}
		if _, err = f.Write([]byte{1}); err != nil {
			return acctIPC
		}
	}
	event, err := windows.WaitForSingleObject(process, 30000)
	var code uint32
	if err != nil || event != windows.WAIT_OBJECT_0 || windows.GetExitCodeProcess(process, &code) != nil || code != 0 {
		return acctIPC
	}
	if action == "create" {
		return s.pending().moveRecord(s.file)
	}
	return nil
}

// Identify the requesting login from the actual parent token, including
// over-the-shoulder UAC. Never trust an owner SID supplied on the command line.
func acctRequester(pipe windows.Handle, expected uint32) (string, error) {
	var pid uint32
	if windows.GetNamedPipeServerProcessId(pipe, &pid) != nil || pid != expected {
		return "", acctIPC
	}
	process, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return "", acctIPC
	}
	defer windows.CloseHandle(process)
	self, err := os.Executable()
	name := make([]uint16, 32768)
	size := uint32(len(name))
	if err != nil || windows.QueryFullProcessImageName(process, 0, &name[0], &size) != nil ||
		!strings.EqualFold(windows.UTF16ToString(name[:size]), self) {
		return "", acctIPC
	}
	var token windows.Token
	if windows.OpenProcessToken(process, windows.TOKEN_QUERY, &token) != nil {
		// With a different admin's credentials the parent token may be
		// inaccessible. Use the kernel-enforced owner of its authenticated
		// local pipe, without requesting debug privileges.
		sd, err := windows.GetSecurityInfo(pipe, windows.SE_KERNEL_OBJECT, windows.OWNER_SECURITY_INFORMATION)
		if err != nil {
			return "", acctIPC
		}
		sid, _, err := sd.Owner()
		if err != nil || sid == nil || !sid.IsValid() {
			return "", acctIPC
		}
		return sid.String(), nil
	}
	defer token.Close()
	owner, err := token.GetTokenUser()
	if err != nil {
		return "", acctIPC
	}
	return owner.User.Sid.String(), nil
}

func elevated(args []string) error {
	if windows.RtlGetVersion().ProductType == 2 || len(args) != 3 || (args[0] != "create" && args[0] != "remove") || !acctHex.MatchString(args[1]) || !windows.GetCurrentProcessToken().IsElevated() {
		return acctDenied
	}
	pid, err := strconv.ParseUint(args[2], 10, 32)
	if err != nil || pid == 0 {
		return acctDenied
	}
	// Never lend the admin token to a named pipe server.
	pipe, err := windows.CreateFile(windows.StringToUTF16Ptr(acctPipePrefix+args[1]), windows.GENERIC_READ|windows.GENERIC_WRITE, 0, nil,
		windows.OPEN_EXISTING, windows.FILE_FLAG_OVERLAPPED|windows.SECURITY_SQOS_PRESENT|windows.SECURITY_ANONYMOUS, 0)
	if err != nil {
		return acctIPC
	}
	f := os.NewFile(uintptr(pipe), "worker account channel")
	defer f.Close()
	owner, err := acctRequester(pipe, uint32(pid))
	if err != nil || f.SetDeadline(time.Now().Add(time.Minute)) != nil {
		return acctIPC
	}
	req, err := acctReceive(f)
	if err != nil || !acctHex.MatchString(req.Binding) {
		return acctIPC
	}
	scope := acctScope{owner: owner, binding: req.Binding}
	encoder := json.NewEncoder(f)
	if args[0] == "create" {
		if req.Account != (acctIdentity{}) {
			return acctInvalid
		}
		err = scope.create(func(id acctIdentity) error {
			if encoder.Encode(acctPacket{Account: id}) != nil {
				return acctIPC
			}
			var ack [1]byte
			if _, e := io.ReadFull(f, ack[:]); e != nil || ack[0] != 1 {
				return acctIPC
			}
			return nil
		})
	} else {
		err = scope.remove(req.Account)
		if err == nil && encoder.Encode(acctPacket{}) != nil {
			return acctIPC
		}
	}
	if err != nil {
		_ = encoder.Encode(acctPacket{Failure: err.Error()})
	}
	return err
}

// Only Setup for a worker without a Windows username can repair a legacy
// transaction that wrote the final record before acknowledgement. Preserve
// that encrypted record and require a conclusive local NERR_UserNotFound.
// A bad binding, different SID or unavailable account service fails closed.
func (s acctScope) recoverSetup(unconfigured bool) (bool, error) {
	release, err := s.claimSetup()
	if err != nil {
		return false, err
	}
	defer release()
	existing, err := s.read()
	if err == nil {
		err = s.verify(existing)
		if err == nil {
			if unconfigured && existing.authenticate() != nil {
				return false, acctInvalid
			}
			return true, nil
		}
		if !unconfigured || !errors.Is(err, os.ErrNotExist) {
			return false, acctInvalid
		}
		if err = s.moveRecord(s.file + ".interrupted-" + acctRandom(12)); err != nil {
			return false, err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return false, err
	}

	pending := s.pending()
	id, err := pending.read()
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	err = s.verify(id)
	if errors.Is(err, os.ErrNotExist) {
		// The administrator rolled back. Keep the sealed copy for recovery.
		return false, pending.moveRecord(s.file + ".interrupted-" + acctRandom(12))
	}
	if err != nil || id.authenticate() != nil {
		return false, acctInvalid
	}
	// The helper committed before the app stopped. Reuse that same user.
	return true, pending.moveRecord(s.file)
}

func provision(home string, unconfigured bool) error {
	s, done, err := acctOpen(home)
	if err != nil {
		return err
	}
	defer done()
	ready, err := s.recoverSetup(unconfigured)
	if err != nil || ready {
		return err
	}
	return s.transact("create", acctIdentity{})
}

func removeAccount(home string) error {
	s, done, err := acctOpen(home)
	if err != nil {
		return err
	}
	defer done()
	id, err := s.read()
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if err = s.verify(id); err == nil {
		if err = s.transact("remove", id); err != nil {
			return err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return acctInvalid
	}
	// Also recovers an interrupted transaction where the SAM account was
	// removed but its local record was left behind. Never remove profile data.
	if os.Remove(s.file) != nil {
		return acctStorage
	}
	return nil
}
