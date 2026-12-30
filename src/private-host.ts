import cp from 'node:child_process'
import { openBundle, bundleCommand } from './bundle-vm.js'
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { posix, win32 } from 'node:path'

type Command = { bin: string; args: string[]; env: NodeJS.ProcessEnv }
const bash = '/bin/bash'
const instance = 'agyswarm'
const packages =
  'dbus dbus-bin dbus-daemon gnome-keyring git util-linux coreutils bash curl tar gzip ca-certificates'
const wslHelp = 'Open and finish setting up the Ubuntu distribution in WSL with a non-root user, then retry.'
const limaHelp = 'Install Lima 2 or later, then run private worker setup on this Mac.'
const setupHelp = 'Run private worker setup to install or repair the verified Linux CLI.'

// SHA-512 of the antigravity member of each verified runtime.ts archive.
// Verify the executable itself on every check, without retaining a second copy.
const executableDigests: Record<string, string> = {
  '1.6.6/linux-x64':
    '02b8bdfd5315d3a02f947b67dd381c7093ab315556cb76f37c747f6e2d4d3a9daf3bc6eea0a096ca2b5b2b8975c92026589e04b9b01b9305a6e5e1e0eff2fd17',
  '1.6.6/linux-arm64':
    'de6e9439762c367456b875f3a2a498420702aa4ce947cdde30ad9839a38fc7c9f52f2df805093f2eb9e203044318015c9d557de4920f4146889c19b9529fc196',
  '1.6.4/linux-x64':
    '063c2a2209ea0ed54c117a7747232d36dd9c06753ca859abd42df1793d2ee241ccc98369517fd962ef9aeea7901c6266740726fa6ae64f0a54f6e924e2f3d9d5',
  '1.6.4/linux-arm64':
    'fd0added884929d1aaa6d386d3926ef2cec134531e4ad4b0f3f8b9a31e3aa96cb4d180058aed4b2d70f798c4e662318eaf5b8bbdb8cd2a1b292c02c5f9c1ba1d',
}

function lima(args: string[]): Command {
  const HOME = os.homedir()
  return {
    bin: 'limactl',
    args,
    env: {
      HOME,
      LIMA_HOME: posix.join(HOME, '.agyswarm-lima'),
      PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
      USER: process.env.USER,
      LOGNAME: process.env.LOGNAME,
      TMPDIR: process.env.TMPDIR,
    },
  }
}

function wsl(args: string[]): Command {
  const SystemRoot = process.env.SystemRoot || 'C:\\Windows'
  const bin = win32.join(SystemRoot, 'System32', 'wsl.exe')
  return {
    bin,
    args,
    env: {
      SystemRoot,
      WINDIR: SystemRoot,
      PATH: win32.dirname(bin),
      USERPROFILE: process.env.USERPROFILE,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
    },
  }
}

// Keep positional parameters separate all the way to bash, including any
// appended agy flags. No shell input is consumed from the worker's stdin.
export function privateHost(script: string, argv: string[]): Command {
  const args = ['-c', '(( EUID != 0 )) || exit 77\n' + script, 'agyswarm', ...argv]
  switch (os.platform()) {
    case 'win32':
      return wsl(['--distribution', 'Ubuntu', '--cd', '/', '--exec', bash, ...args])
    case 'darwin':
      return lima(['shell', '--tty=false', '--workdir=/', instance, bash, ...args])
    case 'linux':
      return {
        bin: bash,
        args,
        env: {
          HOME: os.homedir(),
          USER: process.env.USER,
          LOGNAME: process.env.LOGNAME,
          PATH: '/usr/local/bin:/usr/bin:/bin',
          LANG: 'C.UTF-8',
        },
      }
    default:
      throw new Error('Private workers require Linux, Windows with WSL Ubuntu, or macOS with Lima.')
  }
}

function run({ bin, args, env }: Command, message: string, timeout = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = cp.execFile(
      bin,
      args,
      { env, windowsHide: true, timeout, encoding: 'buffer', maxBuffer: 256 * 1024 },
      (error, stdout) => {
        if (error)
          reject(new Error(error.code === 77 ? 'Choose a non-root Linux user for private workers.' : message))
        else {
          // wsl.exe --list can use UTF-16LE even with output redirected.
          const encoding = args[0] === '--list' && stdout.includes(0) ? 'utf16le' : 'utf8'
          resolve(stdout.toString(encoding).trim())
        }
      },
    )
    child.stdin?.end()
  })
}

// Lima defaults to sharing the host home. Replace that mount list entirely.
// Retain normal localhost forwarding for OAuth. Never adopt another VM.
async function ensureLima(home: string, install: boolean) {
  const profiles = posix.join(home, 'profiles')
  if (!posix.isAbsolute(home) || /[,:"{}\r\n]/.test(profiles))
    throw new Error(
      'Choose an absolute AgySwarm folder without Lima mount separators or template characters.',
    )
  const dir = lima([]).env.LIMA_HOME!
  const marker = posix.join(dir, instance, 'agyswarm-profiles')
  if (install) {
    const version = await run(lima(['--version']), limaHelp)
    if (!(Number(/^limactl version v?(\d+)\./.exec(version)?.[1]) >= 2)) throw new Error(limaHelp)
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await mkdir(profiles, { recursive: true, mode: 0o700 })
    } catch {
      throw new Error('Check write permissions on the Lima and AgySwarm folders.')
    }
  }
  for (const path of [dir, profiles]) {
    if (!(await lstat(path).catch(() => null))?.isDirectory())
      throw new Error(
        install
          ? 'Choose real Lima and profiles folders without symlinks.'
          : 'Run private worker setup to prepare Lima.',
      )
  }
  const rows = await run(lima(['list', '--tty=false', '--format', '{{.Name}} {{.Status}}']), limaHelp)
  const status = rows
    .split(/\r?\n/)
    .find((row) => row.startsWith(instance + ' '))
    ?.slice(instance.length + 1)
  if (status) {
    if ((await readFile(marker, 'utf8').catch(() => null)) !== profiles)
      throw new Error('This Lima instance belongs to another setup. Use the original AgySwarm home.')
    if (status === 'Running') return
    if (status !== 'Stopped')
      throw new Error('Wait for the AgySwarm Lima instance to finish starting, then retry.')
  }
  if (!install) throw new Error('Run private worker setup to start the AgySwarm Lima instance.')
  if (!status) {
    await run(
      lima([
        'create',
        '--tty=false',
        '--name=' + instance,
        '--containerd=none',
        '--mount-only=' + profiles + ':w',
        '--set=.ssh.loadDotSSHPubKeys = false | .ssh.forwardAgent = false',
        'template:ubuntu-24.04',
      ]),
      'Could not create the AgySwarm Ubuntu VM. Check Lima, internet access and available storage.',
      660_000,
    )
    await writeFile(marker, profiles, { flag: 'wx', mode: 0o600 })
  }
  await run(
    lima(['start', '--tty=false', instance]),
    'Could not start the AgySwarm Ubuntu VM. Check Lima and available storage.',
    660_000,
  )
}

const check = `
set -eu
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ "$HOME" == /* && -d "$HOME" && -w "$HOME" ]] || exit 77
case "$(uname -m)" in
  x86_64) arch=linux-x64 ;;
  aarch64|arm64) arch=linux-arm64 ;;
  *) echo unsupported; exit ;;
esac
if [[ "$1" != - && ( ! -d "$1" || ! -w "$1" ) ]]; then echo mount; exit; fi
for tool in dbus-send dbus-daemon dbus-run-session gnome-keyring-daemon git setsid flock sha512sum timeout mktemp curl tar gzip; do
  command -v "$tool" >/dev/null || { echo missing; exit; }
done
[[ -r /etc/ssl/certs/ca-certificates.crt || -r /etc/pki/tls/certs/ca-bundle.crt ]] || { echo missing; exit; }
echo "$arch"
`

// Only this fixed setup command may run as root, and only in Ubuntu guests.
const apt = `
set -eu
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
cd /
. /etc/os-release
[[ "$ID" == ubuntu ]] || exit 1
export DEBIAN_FRONTEND=noninteractive
apt-get -q update >/dev/null
apt-get -q -y --no-upgrade --no-install-recommends install ${packages} >/dev/null
`

const verify = `
set -eu
export PATH=/usr/bin:/bin:/sbin
umask 077
dir="$HOME/.local/share/agyswarm/runtime/$1"
target="$dir/agy"
valid() {
  [[ -f "$1" && ! -L "$1" && -x "$1" ]] && [[ "$(sha512sum < "$1")" == "$2  -" ]]
}
if valid "$target" "$2"; then
  printf '%s\\n' "$target"
  exit 0
fi
`

// A check can reuse a previously verified installation when the new release
// has never been installed. Fail closed if the new file exists but is damaged.
const checkCli = `
previousKey="$1"
previousDigest="$2"
shift 2
${verify}
[[ ! -e "$target" && ! -L "$target" ]] || exit 1
previous="$HOME/.local/share/agyswarm/runtime/$previousKey/agy"
valid "$previous" "$previousDigest" || exit 1
printf '%s\\n' "$previous"
`

// No installation code or download URL is sent for a readiness check.
const installCli = `
mkdir -p -- "$dir"
tmp=$(mktemp -d "$dir/.install.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
curl -q --fail --silent --show-error --proto '=https' --max-time 180 --output "$tmp/cli.tar.gz" "$3"
[[ "$(sha512sum < "$tmp/cli.tar.gz")" == "$4  -" ]] || exit 1
tar -xzOf "$tmp/cli.tar.gz" antigravity > "$tmp/agy"
chmod 700 "$tmp/agy"
valid "$tmp/agy" "$2" || exit 1
mv -fT -- "$tmp/agy" "$target"
printf '%s\\n' "$target"
`

async function prepare(home: string, install: boolean) {
  const platform = os.platform()
  if (platform === 'darwin') await ensureLima(home, install)
  if (platform === 'win32') {
    const names = await run(wsl(['--list', '--quiet']), wslHelp)
    if (!names.split(/\r?\n/).some((name) => name.trim() === 'Ubuntu')) throw new Error(wslHelp)
  }
  const probe = privateHost(check, [platform === 'darwin' ? posix.join(home, 'profiles') : '-'])
  const help =
    platform === 'win32'
      ? wslHelp
      : platform === 'darwin'
        ? limaHelp
        : 'Check Bash and your Linux home directory.'
  let platformKey = await run(probe, help)
  if (platformKey === 'missing' && install && platform !== 'linux') {
    const spec =
      platform === 'win32'
        ? wsl(['--distribution', 'Ubuntu', '--user', 'root', '--cd', '/', '--exec', bash, '-c', apt])
        : lima(['shell', '--tty=false', '--workdir=/', instance, '/usr/bin/sudo', '-n', bash, '-c', apt])
    await run(
      spec,
      'Could not install the Ubuntu worker packages. Check Ubuntu package sources and retry setup.',
      300_000,
    )
    platformKey = await run(probe, help)
  }
  if (platformKey === 'missing')
    throw new Error(
      platform === 'linux'
        ? 'Install these Linux packages or their equivalents, then retry: ' + packages
        : 'Run private worker setup to install missing Ubuntu packages.',
    )
  if (platformKey === 'mount')
    throw new Error('The AgySwarm profiles folder is unavailable inside Lima. Check its permissions.')
  if (platformKey !== 'linux-x64' && platformKey !== 'linux-arm64')
    throw new Error('Private workers require x64 or ARM64 Linux.')
  return verifiedCli(platformKey, install, privateHost)
}

export async function prepareStandalone(home: string, install: boolean) {
  await openBundle(home, install)
  const platformKey = await run(
    bundleCommand(check, ['-']),
    'Could not check the local Ubuntu runtime.',
    90000,
  )
  if (platformKey !== 'linux-x64')
    throw new Error('Ubuntu worker setup is incomplete. Retry Standalone setup.')
  return verifiedCli(platformKey, install, bundleCommand)
}

async function verifiedCli(platformKey: string, install: boolean, host: typeof privateHost) {
  const { version, previousVersion, source, binaries } = await import('./runtime.js')
  const [file, digest] = binaries[platformKey]
  const key = version + '/' + platformKey
  const previousKey = previousVersion + '/' + platformKey
  const executable = executableDigests[key]
  const previous = executableDigests[previousKey]
  if (!executable || !previous) throw new Error('This CLI release has no verified Linux worker binary.')
  const target = await run(
    install
      ? host(verify + installCli, [key, executable, source + file, digest])
      : host(checkCli, [previousKey, previous, key, executable]),
    install
      ? 'Could not download or verify the Google CLI. Check internet access and Linux storage.'
      : setupHelp,
    install ? 360_000 : 90_000,
  )
  if (
    !target.startsWith('/') ||
    /[\r\n\0]/.test(target) ||
    !(install ? [key] : [key, previousKey]).some((candidate) =>
      target.endsWith('/.local/share/agyswarm/runtime/' + candidate + '/agy'),
    )
  )
    throw new Error(setupHelp)
  return target
}

// Concurrent setup requests for the same board share one VM/apt transaction.
// A background check must never upgrade itself into a provisioning request.
const pending = new Map<string, Promise<string>>()
export async function preparePrivate(home: string, install: boolean): Promise<string> {
  const key = JSON.stringify([home, install])
  const active = pending.get(key)
  if (active) return active
  const task = prepare(home, install).finally(() => pending.delete(key))
  pending.set(key, task)
  return task
}
