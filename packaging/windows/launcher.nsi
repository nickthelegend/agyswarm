Unicode true
!include "edition.nsh"
Icon "AgySwarm.ico"
Name "AgySwarm ${EDITION_LABEL}"
OutFile "${PAYLOAD}/AgySwarm.exe"
RequestExecutionLevel user
SilentInstall silent
AutoCloseWindow true
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "AgySwarm"
VIAddVersionKey "FileDescription" "AgySwarm ${EDITION_LABEL} launcher"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "AgySwarm contributors"
!include "FileFunc.nsh"

Section
  SetOutPath "$EXEDIR"
  ${GetParameters} $0
  ; The NSIS launcher runs as a 32-bit process on either Windows host.
  ; CreateProcessW inherits no console or handles. Keep the command line
  ; in a mutable buffer and supply the absolute application path separately.
  StrCpy $1 '"$EXEDIR\runtime\node.exe" "$EXEDIR\dist\src\cli.js" --desktop $0'
  System::Call '*(&l4,p,p,p,i,i,i,i,i,i,i,i,&i2,&i2,p,p,p,p)p.r2' ; STARTUPINFO
  System::Call '*(p,p,i,i)p.r3' ; PROCESS_INFORMATION
  System::Call 'kernel32::CreateProcessW(w "$EXEDIR\runtime\node.exe", w r1, p 0, p 0, i 0, i 0x08000000, p 0, p 0, p r2, p r3)i.r4'
  StrCmp $4 0 failed
  System::Call '*$3(p.r5,p.r6)'
  System::Call 'kernel32::CloseHandle(p r5)'
  System::Call 'kernel32::CloseHandle(p r6)'
  Goto cleanup
  failed:
    MessageBox MB_ICONSTOP|MB_OK "Unable to start AgySwarm. Reinstall the app to restore the bundled runtime." /SD IDOK
    SetErrorLevel 1
  cleanup:
    System::Free $3
    System::Free $2
SectionEnd
