# Package the already verified Node distribution as-is, even when cross-building.
%global debug_package %{nil}
%global _build_id_links none
%global __os_install_post %{nil}

Name: agyswarm
Version: %{app_version}
Release: 1
Summary: Local development board for Google Antigravity CLI
License: MIT
AutoReqProv: no
Requires: /bin/sh, coreutils, glibc >= 2.28, libstdc++, git >= 2.38, xdg-utils
Recommends: zenity

%description
Manage parallel Antigravity sessions, inspect changes and review coding tasks
in a local browser. The package includes its own Node.js runtime.

%install
mkdir -p "$RPM_BUILD_ROOT"
cp -a "%{payload}/." "$RPM_BUILD_ROOT/"

%files
%defattr(-,root,root,-)
/opt/agyswarm
/usr/bin/agyswarm
/usr/share/applications/agyswarm.desktop
/usr/share/icons/hicolor/scalable/apps/agyswarm.svg
