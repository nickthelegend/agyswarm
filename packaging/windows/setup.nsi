Unicode true
!include "edition.nsh"
!include "MUI2.nsh"
!include "x64.nsh"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\AgySwarm"
Name "AgySwarm ${EDITION_LABEL}"
OutFile "${PAYLOAD}-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\AgySwarm"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 16
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "AgySwarm"
VIAddVersionKey "FileDescription" "AgySwarm ${EDITION_LABEL} ${ARCH} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "AgySwarm contributors"

!define MUI_ICON "AgySwarm.ico"
!define MUI_UNICON "AgySwarm.ico"
!define MUI_ABORTWARNING
!define MUI_COMPONENTSPAGE_NODESC
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\AgySwarm.exe"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Check before touching any installed files. A running desktop process
; keeps its bundled Node executable mapped. Never stop it during an upgrade.
!macro RequireClosed
  IfFileExists "$INSTDIR\runtime\node.exe" 0 app_closed
  ; The process may already have exited while the image is still mapped.
  ; Retry brief locks without deleting or stopping a running application.
  StrCpy $2 20
  probe_runtime:
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\runtime\node.exe", i 0x40000000, i 0, p 0, i 3, i 0x80, p 0) p.r1'
  IntCmp $1 -1 wait_for_runtime
  System::Call 'kernel32::CloseHandle(p r1)'
  Goto app_closed
  wait_for_runtime:
    IntOp $2 $2 - 1
    IntCmp $2 0 app_busy
    Sleep 250
    Goto probe_runtime
  app_busy:
    SetErrorLevel 1
    MessageBox MB_ICONSTOP|MB_OK "Quit AgySwarm and try again. The bundled runtime is still in use or inaccessible." /SD IDOK
    Abort
  app_closed:
!macroend

Function .onInit
  SetShellVarContext current
!if "${ARCH}" == "arm64"
  ${IfNot} ${IsNativeARM64}
!else
  ${IfNot} ${IsNativeAMD64}
!endif
    MessageBox MB_ICONSTOP|MB_OK "Download the installer matching your Windows processor. This build is for ${ARCH}." /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  StrCmp $0 "$INSTDIR" ready
  StrCmp $0 "" +3
    MessageBox MB_ICONSTOP|MB_OK "Remove the existing AgySwarm installation before changing locations." /SD IDOK
    Abort
  IfFileExists "$INSTDIR\*.*" 0 ready
    MessageBox MB_ICONSTOP|MB_OK "The destination already contains files. Choose an unused installation path." /SD IDOK
    Abort
  ready:
  !insertmacro RequireClosed
FunctionEnd

Section "AgySwarm ${EDITION_LABEL} with bundled Node.js (${ARCH})" Core
  SectionIn RO
  SetRegView 64
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}/*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\AgySwarm.lnk" "$INSTDIR\AgySwarm.exe"
  WriteRegStr HKCU "${ARP}" "DisplayName" "AgySwarm ${EDITION_LABEL}"
  WriteRegStr HKCU "${ARP}" "Edition" "${EDITION}"
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\AgySwarm.exe"
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${ARP}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
SectionEnd

Section /o "Create a desktop shortcut"
  SetRegView 64
  IfFileExists "$DESKTOP\AgySwarm.lnk" +3 0
  CreateShortcut "$DESKTOP\AgySwarm.lnk" "$INSTDIR\AgySwarm.exe"
  WriteRegDWORD HKCU "${ARP}" "DesktopShortcut" 1
SectionEnd

Function un.onInit
  SetShellVarContext current
  SetRegView 64
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  StrCmp $0 "$INSTDIR" +3
    MessageBox MB_ICONSTOP|MB_OK "Run the uninstaller from the registered installation folder." /SD IDOK
    Abort
  !insertmacro RequireClosed
FunctionEnd

Section "Uninstall"
  SetRegView 64
  ReadRegDWORD $0 HKCU "${ARP}" "DesktopShortcut"
  StrCmp $0 1 0 +2
    Delete "$DESKTOP\AgySwarm.lnk"
  Delete "$SMPROGRAMS\AgySwarm.lnk"
  !include "remove.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${ARP}"
  SetOutPath "$TEMP"
  RMDir "$INSTDIR"
SectionEnd
