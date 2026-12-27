#!/bin/bash
# Run after scripts/portable.mjs. Pass arm64 or x64 to package only one ZIP.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo 'Build the DMGs on macOS with Xcode command-line tools.' >&2; exit 1; }
version=$(node -p 'require("./package.json").version')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo 'Expected a numeric release version.' >&2; exit 1; }
release=${AGYSWARM_RELEASE_DIR:-"$PWD/release"}
assets="$PWD/packaging/macos"
export NODE_DISABLE_COMPILE_CACHE=1
export COPYFILE_DISABLE=1

build_dmg() (
  case "$1" in
    arm64) cpu=arm64 ;;
    x64) cpu=x86_64 ;;
    *) echo 'Usage: bash scripts/macos.sh [arm64|x64]' >&2; exit 1 ;;
  esac
  stem="AgySwarm-$version-darwin-$1"
  zip="$release/$stem.zip"
  [[ -f "$zip" ]] || { echo "Missing $zip" >&2; exit 1; }
  work=$(mktemp -d "${TMPDIR:-/tmp}/AgySwarm package.XXXXXXXX")
  mount="$work/check"
  mounted=false
  cleanup() {
    if $mounted; then hdiutil detach -quiet "$mount" || return 1; fi
    node -e 'require("node:fs").rmSync(process.argv[1], {recursive: true, force: true})' "$work"
  }
  trap cleanup EXIT
  contents="$work/disk/AgySwarm.app/Contents"
  resources="$contents/Resources"
  mkdir -p "$resources" "$contents/MacOS" "$work/AgySwarm.iconset"
  unzip -qq "$zip" -d "$work/unpacked"
  mv "$work/unpacked/$stem" "$resources/app"
  [[ "$(node -p 'require(process.argv[1]).version' "$resources/app/package.json")" == "$version" ]]
  install -m 755 "$assets/AgySwarm.command" "$resources/"
  chmod 755 "$resources/app/Launch.command" "$resources/app/runtime/node"
  sed "s/>VERSION</>$version</g" "$assets/Info.plist" > "$contents/Info.plist"
  plutil -lint "$contents/Info.plist"

  xcrun clang -fobjc-arc -Os -framework AppKit "$assets/icon.m" -o "$work/icon"
  "$work/icon" "$work/AgySwarm.iconset"
  iconutil -c icns -o "$resources/AgySwarm.icns" "$work/AgySwarm.iconset"
  xcrun clang -arch "$cpu" -mmacosx-version-min=13.5 -fobjc-arc -Os -framework Foundation \
    "$assets/launcher.m" -o "$contents/MacOS/AgySwarm"

  # Preserve Node's upstream Developer ID signature. The launcher and disk
  # image are ad-hoc signed for integrity only, without claiming notarization.
  codesign --verify --strict "$resources/app/runtime/node"
  codesign --force --sign - --timestamp=none "$work/disk/AgySwarm.app"
  ln -s /Applications "$work/disk/Applications"
  dmg="$work/$stem.dmg"
  hdiutil create -quiet -volname AgySwarm -fs HFS+ -format UDZO \
    -srcfolder "$work/disk" "$dmg"
  codesign --sign - --timestamp=none "$dmg"
  codesign --verify --strict "$dmg"
  hdiutil verify -quiet "$dmg"

  # Verify the artifact as installed, without interacting with Finder or
  # opening Terminal, launching a server, or accessing a user's configuration.
  hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$mount" "$dmg"
  mounted=true
  [[ "$(readlink "$mount/Applications")" == /Applications ]]
  bundle="$mount/AgySwarm.app"
  payload="$bundle/Contents/Resources"
  codesign --verify --deep --strict "$bundle"
  codesign --verify --strict "$payload/app/runtime/node"
  for binary in "$bundle/Contents/MacOS/AgySwarm" "$payload/app/runtime/node"; do
    [[ -x "$binary" ]]
    xcrun lipo "$binary" -verify_arch "$cpu"
  done
  [[ -s "$payload/AgySwarm.icns" && -x "$payload/AgySwarm.command" && -x "$payload/app/Launch.command" ]]
  if [[ "$(uname -m)" == "$cpu" ]]; then
    mkdir "$work/home"
    HOME="$work/home" AGYSWARM_HOME="$work/home/data" "$payload/AgySwarm.command" --help > "$work/help"
    grep -q 'agyswarm doctor' "$work/help"
  fi
  hdiutil detach -quiet "$mount"
  mounted=false
  mv "$dmg" "$release/$stem.dmg"
  echo "Verified $stem.dmg ($cpu)"
)

if [[ $# == 0 ]]; then set -- arm64 x64; fi
for arch in "$@"; do build_dmg "$arch"; done
