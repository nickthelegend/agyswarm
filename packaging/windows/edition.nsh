; All editions share the install directory, shortcuts, profile data and uninstall key.
!if "${EDITION}" == "standalone"
  !define EDITION_LABEL "Standalone"
!else if "${EDITION}" == "wsl"
  !define EDITION_LABEL "WSL"
!else if "${EDITION}" == "docker"
  !define EDITION_LABEL "Docker"
!else
  !error "Unsupported Windows edition"
!endif
