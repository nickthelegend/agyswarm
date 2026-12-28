#!/usr/bin/env bash
# Cross-build with Bash, Node, unzip and NSIS 3.08+ (Ubuntu: apt-get install nsis unzip).
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Expected a numeric release version" >&2; exit 1; }
stage=$(mktemp -d)
trap 'rm -r -- "$stage"' EXIT
cp packaging/windows/setup.nsi packaging/windows/edition.nsh packaging/windows/AgySwarm.ico "$stage/"
if [[ $# == 0 ]]; then set -- x64 arm64; fi
for arch in "$@"; do
  case "$arch" in x64|arm64) ;; *) echo "Expected x64 or arm64" >&2; exit 1 ;; esac
  for edition in standalone wsl docker; do
    name="AgySwarm-$version-win-$arch-$edition"
    unzip -q "release/$name.zip" -d "$stage"
    (
      cd "$stage"
      node - "$name" "$arch" "$version" "$edition" <<'JS'
const fs = require('node:fs')
const [folder, arch, version, edition] = process.argv.slice(2)
process.chdir(folder)
const manifest = JSON.parse(fs.readFileSync('package.json'))
if (manifest.version !== version || manifest.agyswarmEdition !== edition)
  throw Error('Payload version or edition mismatch')
for (const file of ['AgySwarm.exe','Launch.cmd','dist/src/cli.js','dist/public/index.html','runtime/LICENSE','runtime/AgySwarmProfiles.exe','dist/src/windows-child.js','dist/src/skill-reader.mjs'])
  fs.accessSync(file)
const runtime = fs.readFileSync('runtime/node.exe')
if (runtime.readUInt16LE(runtime.readUInt32LE(60) + 4) !== (arch === 'x64' ? 0x8664 : 0xaa64))
  throw Error('Bundled Node architecture mismatch')
// Generate exact-file deletion instructions. Only remove empty directories.
const remove = []
function scan(path) {
  for (const item of fs.readdirSync(path || '.', {withFileTypes:true})) {
    if (!/^[a-zA-Z0-9._ -]+$/.test(item.name)) throw Error('Invalid package path')
    const file = path + item.name
    const target = '"$INSTDIR\\' + file.replaceAll('/', '\\') + '"'
    if (item.isDirectory()) {
      scan(file + '/')
      remove.push('RMDir ' + target)
    } else if (item.isFile()) remove.push('Delete ' + target)
    else throw Error('Invalid package entry')
  }
}
scan('')
fs.writeFileSync('../remove.nsh',remove.join('\n') + '\n')
JS
      makensis -V2 "-DVERSION=$version" "-DPAYLOAD=$name" "-DARCH=$arch" "-DEDITION=$edition" setup.nsi
    )
    mv "$stage/$name-Setup.exe" release/
    rm -r -- "$stage/$name"
    echo "Built release/$name-Setup.exe"
  done
done
