Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\AgySwarm"
Name "AgySwarm"
OutFile "${PAYLOAD}-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\AgySwarm"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 16
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "AgySwarm"
VIAddVersionKey "FileDescription" "AgySwarm ${ARCH} Setup"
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
FunctionEnd

Section "AgySwarm with bundled Node.js (${ARCH})" Core
  SectionIn RO
  SetRegView 64
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}/*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\AgySwarm.lnk" "$INSTDIR\AgySwarm.exe"
  WriteRegStr HKCU "${ARP}" "DisplayName" "AgySwarm"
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
