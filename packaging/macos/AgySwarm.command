#!/bin/sh
set -eu
# Include common Git, Docker Desktop, Homebrew and Antigravity locations even
# when Finder starts the bundled app with a minimal environment.
PATH="/opt/homebrew/bin:/usr/local/bin:/Applications/Docker.app/Contents/Resources/bin:$HOME/.docker/bin:$HOME/.local/bin:${PATH:-/usr/bin:/bin}"
export PATH
base=$(CDPATH= cd -P "$(dirname "$0")" && pwd)
exec "$base/app/Launch.command" "$@"
