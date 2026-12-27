Unicode true
Icon "AgySwarm.ico"
Name "AgySwarm"
OutFile "${PAYLOAD}/AgySwarm.exe"
RequestExecutionLevel user
SilentInstall silent
AutoCloseWindow true
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "AgySwarm"
VIAddVersionKey "FileDescription" "AgySwarm launcher"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "AgySwarm contributors"
!include "FileFunc.nsh"

Section
  SetOutPath "$EXEDIR"
  ${GetParameters} $0
  Exec '"$EXEDIR\runtime\node.exe" "$EXEDIR\dist\src\cli.js" $0'
  IfErrors 0 +3
    MessageBox MB_ICONSTOP|MB_OK "Unable to start AgySwarm. Reinstall the app to restore the bundled runtime." /SD IDOK
    SetErrorLevel 1
SectionEnd
