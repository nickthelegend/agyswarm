// Linux guest entry point, passed literally to /bin/bash -c. Arguments, including
// paths and prompts, are never interpolated into shell source. Remembered sessions use a
// dedicated encrypted collection unlocked via a pipe from the host. This separates logins, not OS access by the same UID.
export const privateScript = String.raw`
set +x
privateWorker() {
  set -euo pipefail
  umask 077
  fail() { printf '%s\n' "$1" >&2; exit 1; }
  [[ $# -ge 6 && "$HOME" = /* ]] || fail 'Invalid private worker invocation.'
  local action=$1 hash=$2 nonce=$3 binary=$4 work=$5 job=$6
  shift 6
  local hex='^[0-9a-f]{32}$'
  [[ $hash =~ $hex && $nonce =~ $hex && ($job = - || $job =~ $hex) ]] ||
    fail 'Invalid private worker identifiers.'
  [[ $binary = /* && -x "$binary" && -f "$binary" ]] || fail 'Install the Linux Antigravity CLI.'
  local profile="$HOME/.local/share/agyswarm/private/$hash"
  # EXIT traps can run after the calling function has returned.
  run="/tmp/agyswarm.$UID.$nonce"
  ready="$run/ready-$hash"
  export USER="$(id -un)" SHELL=/bin/bash
  export LOGNAME="$USER"
  export XDG_RUNTIME_DIR="$run" DBUS_SESSION_BUS_ADDRESS="unix:path=$run/bus"
  export GNOME_KEYRING_CONTROL="$run/keyring" AGY_CLI_DISABLE_AUTO_UPDATE=true

  directories() {
    export HOME="$1" USERPROFILE="$1"
    export XDG_CONFIG_HOME="$HOME/.config" XDG_CACHE_HOME="$HOME/.cache"
    export XDG_DATA_HOME="$HOME/.local/share" XDG_STATE_HOME="$HOME/.local/state"
    export TMPDIR="$run/tmp" TMP="$run/tmp" TEMP="$run/tmp"
    mkdir -p -- "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME" "$TMPDIR"
    cd -- "$HOME"
    unset OLDPWD
  }
  privateDir() {
    [[ -d "$1" && ! -L "$1" && -O "$1" && $(stat -c %a -- "$1") = 700 ]]
  }
  # Only check the private collection's lock flag. Do not activate a service
  # on an unrelated bus, enumerate stored items, or read a credential.
  unlocked() {
    [[ -S "$run/bus" && -O "$run/bus" ]] &&
    dbus-send --session --print-reply --reply-timeout=1000 \
      --dest=org.freedesktop.DBus /org/freedesktop/DBus \
      org.freedesktop.DBus.NameHasOwner string:org.freedesktop.secrets 2>/dev/null |
      grep -Eq 'boolean +true' &&
    dbus-send --session --print-reply --reply-timeout=1000 \
      --dest=org.freedesktop.secrets /org/freedesktop/secrets/aliases/default \
      org.freedesktop.DBus.Properties.Get string:org.freedesktop.Secret.Collection string:Locked \
      2>/dev/null | grep -Eq 'boolean +false'
  }
  cleanup() {
    trap - EXIT INT HUP TERM
    set +e
    rm -f -- "$ready"
    # Signal only this shell's own live jobs. No recorded PIDs survive a crash.
    local child
    for child in $(jobs -pr); do kill -TERM "$child" 2>/dev/null; done
    wait
    cd /
    rm -rf -- "$run"
  }

  if [[ $action = start || $action = remember || $action = restore ]]; then
    for tool in dbus-daemon dbus-send gnome-keyring-daemon flock setsid; do
      command -v "$tool" >/dev/null || fail "Install $tool in the Linux environment."
    done
    mkdir -p -- "$profile"
    privateDir "$profile" || fail 'The private worker needs its own Linux home with mode 0700.'
    exec 9<"$profile"
    flock --exclusive --nonblock 9 || fail 'This private worker is already running.'
    mkdir -m 700 -- "$run" || fail 'Choose a fresh private session.'
    trap cleanup EXIT
    trap 'exit 0' INT TERM HUP
    # A different daemon home per profile keeps persistent Secret Service
    # data separate from the CLI home. Never use the desktop collection.
    local locker="$HOME/.local/share/agyswarm/lockers/$hash"
    if [[ $action = start ]]; then
      directories "$run/daemon"
    else
      if [[ $action = restore ]]; then
        [[ -f "$locker/.local/share/keyrings/login.keyring" ]] || fail 'Saved keyring unavailable.'
      fi
      mkdir -p -- "$locker"
      privateDir "$locker" || fail 'Invalid private keyring home.'
      directories "$locker"
    fi
    mkdir -m 700 -- "$GNOME_KEYRING_CONTROL" "$run/open"
    cat > "$run/open/xdg-open" <<'OPENER'
#!/bin/sh
case "$1" in
  https://*) printf 'AGYSWARM_OPEN %s\n' "$1" > "$AGYSWARM_OPEN_PIPE" ;;
  *) exit 1 ;;
esac
OPENER
    chmod 700 "$run/open/xdg-open"
    dbus-daemon --session --nofork --nopidfile --address="$DBUS_SESSION_BUS_ADDRESS" \
      </dev/null 9<&- >/dev/null 2>&1 &
    local i
    for ((i=0;i<100;i++)); do
      [[ -S "$run/bus" ]] && break
      sleep 0.05
    done
    [[ -S "$run/bus" ]] || fail 'Could not start a private D-Bus session.'
    # The app sends only its own local unlock material. No sign-in data
    # crosses this pipe. Keep the same stdin open for lifetime supervision.
    if [[ $action = start ]]; then
      pass=$(od -An -v -N32 -tx1 /dev/urandom | tr -d ' \n')
    else
      IFS= read -r -t 15 pass && [[ $pass =~ ^[a-f0-9]{64}$ ]] || fail 'Could not unlock the saved keyring.'
    fi
    gnome-keyring-daemon --foreground --unlock --components=secrets \
      --control-directory="$GNOME_KEYRING_CONTROL" 9<&- >/dev/null 2>&1 \
      < <(printf '%s' "$pass") &
    unset pass
    for ((i=0;i<100;i++)); do
      if unlocked; then
        : > "$ready"
        printf '%s\n' AGYSWARM_READY
        # EOF on the owning app's pipe, or either daemon exiting, ends the session.
        exec 8<&0
        cat <&8 8<&- 9<&- >/dev/null &
        wait -n || exit 1
        exit 0
      fi
      sleep 0.08
    done
    fail 'Could not unlock the private Linux keyring.'
  fi

  privateDir "$run" && [[ -f "$ready" && ! -L "$ready" ]] ||
    fail 'Start this private worker first.'
  if [[ $action = cancel ]]; then
    [[ $job != - ]] || exit 0
    # A cancellation may race the CLI launch. Leave a marker for the live
    # session. The supervisor signals its own group, never a PID from disk.
    : > "$run/stop-$job"
    for ((i=0;i<80;i++)); do
      [[ -d "$run/task-$job" ]] || exit 0
      sleep 0.05
    done
    fail 'The private task did not stop.'
  fi
  [[ $action = cli || $action = skills ]] || fail 'Unknown private worker action.'
  privateDir "$profile" && unlocked || fail 'Private worker is locked. Reconnect it.'
  directories "$profile"
  if [[ $action = skills ]]; then
    # Only the fixed internal profile skill scanner is sent by the adapter.
    [[ $# = 1 && $work = - && $job = - ]] || fail 'Invalid private skill scan.'
    exec /bin/bash --noprofile --norc -p -c "$1"
  fi
  if [[ $work != - ]]; then
    if [[ $work =~ ^[A-Za-z]:[\\/] ]]; then
      work=$(wslpath -u "$work") || fail 'Cannot translate this Windows checkout.'
    fi
    [[ $work = /* ]] && cd -- "$work" || fail 'Choose an absolute Linux checkout path.'
    unset OLDPWD
    # Trust this one mounted checkout only, even if its Linux UID differs.
    export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$PWD"
  fi
  if [[ $job = - && !( $# = 1 && $1 = login ) ]]; then
    exec "$binary" "$@"
  fi

  # Run a cancellable command as its own Linux process group. No terminal is
  # needed. The CLI retains its original stdin for the streaming protocol.
  supervise() {
    set -euo pipefail
    local run=$1 ready=$2 id=$3
    shift 3
    local task="$run/task-$id"
    if [[ $id = - ]]; then
      task=$(mktemp -d "$run/open.XXXXXXXX")
    else
      mkdir -- "$task"
    fi
    [[ -e "$ready" && ! -e "$run/stop-$id" ]] || { rmdir "$task"; exit 130; }
    local forward='' rc=0
    if [[ $# = 2 && $2 = login ]]; then
      # agy can redirect xdg-open's stdout to /dev/null. Keep a dedicated
      # reader alive until the CLI exits. cat preserves long, split URLs.
      # agy checks DISPLAY to choose browser login. The private xdg-open
      # shim sends the URL to the dashboard without connecting to an X server.
      export DISPLAY=:0 BROWSER="$run/open/xdg-open" PATH="$run/open:$PATH"
      [[ -x "$BROWSER" ]] || { rmdir "$task"; exit 1; }
      export AGYSWARM_OPEN_PIPE="$task/browser"
      mkfifo -m 600 "$AGYSWARM_OPEN_PIPE"
      cat <"$AGYSWARM_OPEN_PIPE" &
      forward=$!
      exec 6>"$AGYSWARM_OPEN_PIPE"
    fi
    mkfifo -m 600 "$task/wake"
    exec 7<>"$task/wake"
    (
      trap '' TERM INT HUP
      while [[ -f "$ready" && ! -e "$run/stop-$id" ]]; do
        if IFS= read -r -t 0.15 <&7; then exit 0; fi
      done
      kill -TERM -- "-$$"
      sleep 1
      rm -rf -- "$task"
      kill -KILL -- "-$$"
    ) 6>&- &
    local monitor=$!
    "$@" 6>&- 7>&- || rc=$?
    printf 'done\n' >&7
    wait "$monitor"
    if [[ -n $forward ]]; then
      exec 6>&-
      wait "$forward"
    fi
    rm -rf -- "$task"
    exit "$rc"
  }
  exec setsid --wait /bin/bash --noprofile --norc -p -c \
    "$(declare -f supervise)"$'\n''supervise "$@"' agyswarm "$run" "$ready" "$job" "$binary" "$@"
}
# Start with an allowlist even when invoked through a WSL or VM bridge. Never
# export the desktop's D-Bus, credentials, SSH state or display into a worker.
exec /usr/bin/env -i HOME="$HOME" PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 \
  /bin/bash --noprofile --norc -p -c "$(declare -f privateWorker)"$'\n''privateWorker "$@"' agyswarm "$@"
`
