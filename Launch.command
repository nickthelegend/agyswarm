#!/bin/sh
set -eu
base=$(CDPATH= cd -P "$(dirname "$0")" && pwd)
app="$base/dist/src/cli.js"
if [ ! -f "$app" ]; then
  echo 'Build AgySwarm first with npm ci and npm run build.' >&2
  exit 1
fi
runtime="$base/runtime/node"
if [ ! -f "$runtime" ]; then
  runtime=$(command -v node) || {
    echo 'Install Node.js 22.18+ or use the portable AgySwarm download.' >&2
    exit 1
  }
fi
exec "$runtime" "$app" "$@"
