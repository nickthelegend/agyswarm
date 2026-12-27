#!/usr/bin/env bash
# Run on Ubuntu after scripts/portable.mjs. Either target can be built on either CPU.
# apt-get install rpm rpm2cpio cpio desktop-file-utils binutils unzip dpkg-dev
set -euo pipefail
export LC_ALL=C
umask 022
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid release version: $version" >&2; exit 1; }
targets=("$@")
if (( ! ${#targets[@]} )); then targets=(x64 arm64); fi
desktop-file-validate packaging/linux/agyswarm.desktop
stage=$(mktemp -d /tmp/agyswarm-linux.XXXXXXXX)
trap 'rm -r -- "$stage"' EXIT

check_app() {
  local app=$1 launcher=$2 machine
  for file in Launch.command agyswarm runtime/node dist/src/cli.js docker/agyswarm-profile docker/smoke.sh; do
    test -x "$app/$file"
  done
  for file in package.json runtime/LICENSE dist/public/index.html dist/public/app.js dist/public/app.css LICENSE THIRD_PARTY_NOTICES.md; do
    test -s "$app/$file"
  done
  machine=$(readelf -h "$app/runtime/node" | awk '/Machine:/ { print $NF }')
  [[ $machine == "$elf" ]] || { echo "Expected $elf runtime, found $machine" >&2; exit 1; }
  if [[ $(uname -m) == "$rpm_arch" ]]; then
    "$launcher" --help | grep -F 'agyswarm --demo'
  fi
}

check_installed() {
  local extracted=$1
  diff -r --no-dereference "$payload" "$extracted"
  test -L "$extracted/usr/bin/agyswarm"
  check_app "$extracted/opt/agyswarm" "$extracted/usr/bin/agyswarm"
  desktop-file-validate "$extracted/usr/share/applications/agyswarm.desktop"
}

for arch in "${targets[@]}"; do
  case "$arch" in
    x64)   deb_arch=amd64; rpm_arch=x86_64; elf=X86-64 ;;
    arm64) deb_arch=arm64; rpm_arch=aarch64; elf=AArch64 ;;
    *) echo "Usage: bash scripts/linux.sh [x64|arm64]" >&2; exit 1 ;;
  esac
  name="AgySwarm-$version-linux-$arch"
  out="$PWD/release/$name"
  work="$stage/$arch"
  app="$work/$name"
  payload="$work/payload"
  mkdir -p "$work"
  unzip -q "$out.zip" -d "$work"
  test "$(node -p "require('$app/package.json').version")" = "$version"
  install -m 755 packaging/linux/agyswarm "$app/agyswarm"
  chmod 755 "$app/Launch.command" "$app/runtime/node" "$app/dist/src/cli.js" \
    "$app/docker/agyswarm-profile" "$app/docker/smoke.sh"

  # Portable tarball. The top-level folder and executable can be moved together.
  tar --sort=name --mtime="@${SOURCE_DATE_EPOCH:-946684800}" --numeric-owner --owner=0 --group=0 \
    -czf "$work/$name.tar.gz" -C "$work" "$name"
  mkdir "$work/tar-check"
  tar -xzf "$work/$name.tar.gz" -C "$work/tar-check"
  diff -r --no-dereference "$app" "$work/tar-check/$name"
  check_app "$work/tar-check/$name" "$work/tar-check/$name/agyswarm"

  # Both package formats install identical files. A relative link also works
  # in the verification directories without touching the host's /usr or /opt.
  mkdir -p "$payload/opt" "$payload/usr/bin"
  mv "$app" "$payload/opt/agyswarm"
  ln -s ../../opt/agyswarm/agyswarm "$payload/usr/bin/agyswarm"
  install -Dm644 packaging/linux/agyswarm.desktop "$payload/usr/share/applications/agyswarm.desktop"
  install -Dm644 packaging/linux/agyswarm.svg "$payload/usr/share/icons/hicolor/scalable/apps/agyswarm.svg"

  mkdir "$payload/DEBIAN"
  cat > "$payload/DEBIAN/control" <<CONTROL
Package: agyswarm
Version: $version
Architecture: $deb_arch
Section: devel
Priority: optional
Maintainer: AgySwarm contributors <noreply@users.noreply.github.com>
Depends: libc6 (>= 2.28), libstdc++6, coreutils, git (>= 2.38), xdg-utils
Recommends: zenity, x-terminal-emulator
Description: Local development board for Google Antigravity CLI
 Manage parallel sessions and review coding tasks in a local browser.
 This package includes its own Node.js runtime.
CONTROL
  dpkg-deb --root-owner-group -Zgzip -z6 --build "$payload" "$work/$name.deb"
  mv "$payload/DEBIAN" "$work/control"
  test "$(dpkg-deb -f "$work/$name.deb" Package)" = agyswarm
  test "$(dpkg-deb -f "$work/$name.deb" Version)" = "$version"
  test "$(dpkg-deb -f "$work/$name.deb" Architecture)" = "$deb_arch"
  dpkg-deb -x "$work/$name.deb" "$work/deb-check"
  check_installed "$work/deb-check"

  mkdir -p "$work"/rpm/{BUILD,BUILDROOT,RPMS,SOURCES,SPECS,SRPMS}
  rpmbuild -bb --target "$rpm_arch" --define "_topdir $work/rpm" \
    --define "app_version $version" --define "payload $payload" packaging/linux/agyswarm.spec
  mv "$work/rpm/RPMS/$rpm_arch/agyswarm-$version-1.$rpm_arch.rpm" "$work/$name.rpm"
  test "$(rpm -qp --qf '%{NAME} %{VERSION} %{ARCH}' "$work/$name.rpm")" = "agyswarm $version $rpm_arch"
  mkdir "$work/rpm-check"
  (cd "$work/rpm-check" && rpm2cpio "$work/$name.rpm" | cpio --quiet --no-absolute-filenames -idm)
  check_installed "$work/rpm-check"

  mv "$work/$name".{deb,rpm,tar.gz} release/
  echo "Verified $name (.deb, .rpm, .tar.gz)"
done
