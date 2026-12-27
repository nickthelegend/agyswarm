// One local Ubuntu appliance per board. No host mounts, hypervisor drivers,
// desktop Docker engine, Windows accounts or user SSH settings are required.
// https://docs.cloud-init.io/en/latest/reference/datasources/nocloud.html
// https://www.qemu.org/docs/master/system/invocation.html
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as portServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { prepareBundle } from './bundle-download.js'

const exec = promisify(execFile)
const ip = '127.0.0.1'
const timeout = 20 * 60_000
const user = 'swarm'
interface Machine {
  root: string
  ssh: string
  args: string[]
  env: NodeJS.ProcessEnv
  stop(): Promise<void>
}
// Status values are generated here. Never forward serial output or SSH diagnostics.
let stage: string | undefined
export const bundleProgress = () => stage
let active: Machine | undefined
let starting: Promise<Machine> | undefined
let stopping = false
let pendingBoot: AbortController | undefined
const failure = 'Could not start the Standalone runtime. Check disk space and retry setup.'
const tool = (name: string) =>
  join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', name + '.exe')
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
const keyPattern = /^ssh-ed25519 [a-zA-Z0-9+/]{68}$/

export function guestConfig(publicKey: string) {
  if (!keyPattern.test(publicKey)) throw new Error('Invalid local public key.')
  // Send the VM host public key out of band over the serial device. The
  // client pins it before the first SSH request and checks it on every boot.
  const notify =
    "printf 'AGYSWARM_READY %s\\n' \"$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)\" >/dev/ttyS0"
  const init = [
    'set -eu',
    'export DEBIAN_FRONTEND=noninteractive',
    'echo AGYSWARM_INSTALL >/dev/ttyS0',
    'apt-get -q -o Acquire::Retries=3 update',
    'apt-get -q -y --no-install-recommends install openssh-server ca-certificates curl git gzip tar util-linux dbus dbus-bin dbus-daemon gnome-keyring',
    'systemctl enable --now ssh',
    'test -s /etc/ssh/ssh_host_ed25519_key.pub',
    'touch /var/lib/agyswarm-ready',
    notify,
  ].join('\n')
  return (
    '#cloud-config\n' +
    JSON.stringify({
      hostname: 'agyswarm',
      ssh_pwauth: false,
      disable_root: true,
      users: [{ name: user, lock_passwd: true, shell: '/bin/bash', ssh_authorized_keys: [publicKey] }],
      bootcmd: [['sh', '-c', 'if [ -f /var/lib/agyswarm-ready ]; then ' + notify + '; fi']],
      // Retry an interrupted first boot on the next launch.
      write_files: [
        {
          path: '/var/lib/cloud/scripts/per-boot/agyswarm',
          permissions: '0755',
          content: '#!/bin/sh\nif [ -f /var/lib/agyswarm-ready ]; then exit 0; fi\n' + init + '\n',
        },
      ],
    }) +
    '\n'
  )
}

async function seed(id: string, publicKey: string) {
  const path = '/' + randomBytes(12).toString('hex') + '/'
  const files = new Map([
    ['meta-data', 'instance-id: ' + id + '\nlocal-hostname: agyswarm\n'],
    ['user-data', guestConfig(publicKey)],
    ['vendor-data', '#cloud-config\n{}\n'],
  ])
  const server = createServer((req, res) => {
    const content =
      req.method === 'GET' && req.url?.startsWith(path) ? files.get(req.url.slice(path.length)) : undefined
    res.writeHead(content ? 200 : 404, { 'Content-Type': 'text/plain', Connection: 'close' })
    res.end(content || '')
  })
  server.listen(0, ip)
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error(failure)
  return {
    url: 'http://10.0.2.2:' + addr.port + path,
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}

async function getPort() {
  const s = portServer()
  s.listen(0, ip)
  await once(s, 'listening')
  const addr = s.address()
  s.close()
  if (!addr || typeof addr === 'string') throw new Error(failure)
  return addr.port
}
function hostEnv() {
  const { SystemRoot, WINDIR, USERPROFILE, LOCALAPPDATA, ProgramData, TEMP, TMP } = process.env
  return {
    SystemRoot,
    WINDIR,
    USERPROFILE,
    LOCALAPPDATA,
    ProgramData,
    TEMP,
    TMP,
    PATH: join(SystemRoot || 'C:\\Windows', 'System32'),
  }
}

async function boot(root: string, install: boolean, signal: AbortSignal): Promise<Machine> {
  if (process.platform !== 'win32') throw new Error('Standalone workers require the Windows desktop app.')
  const dir = join(root, 'standalone')
  const ssh = tool('ssh'),
    gen = tool('ssh-keygen')
  if (!existsSync(ssh) || !existsSync(gen))
    throw new Error('Enable OpenSSH Client in Windows Optional Features, then retry.')
  const key = join(dir, 'client'),
    pin = join(dir, 'known_hosts'),
    disk = join(dir, 'board.qcow2'),
    serial = join(dir, 'boot.log')
  if (!install && !existsSync(disk))
    throw new Error('Run private worker setup to download the Standalone runtime.')
  if (install) await mkdir(dir, { recursive: true, mode: 0o700 })
  stage = 'Checking Standalone files'
  const { qemu, image, imageTool, firmware } = await prepareBundle(
    join(dir, 'runtime'),
    install,
    signal,
    (message) => {
      stage = message
    },
  )
  signal.throwIfAborted()
  const env = hostEnv()
  const opts = { env, cwd: dir, windowsHide: true, timeout: 30000 }
  if (!existsSync(key)) {
    if (!install || existsSync(disk))
      throw new Error('The Standalone worker identity is missing. Restore its original data folder.')
    await exec(gen, ['-q', '-t', 'ed25519', '-N', '', '-C', 'AgySwarm', '-f', key], opts).catch(() => {
      throw new Error('Unable to initialize the local machine identity.')
    })
  }
  const pub = (await readFile(key + '.pub', 'utf8')).trim().split(/\s+/).slice(0, 2).join(' ')
  if (!keyPattern.test(pub)) throw new Error('Check the Standalone public key.')
  if (!existsSync(disk))
    await exec(imageTool, ['create', '-f', 'qcow2', '-F', 'qcow2', '-b', image, disk, '16G'], opts).catch(
      () => {
        throw new Error(failure)
      },
    )
  const port = await getPort()
  const metadata = await seed('agyswarm-1', pub)
  const args = [
    '-F',
    'NUL',
    '-T',
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=12',
    '-o',
    'IdentitiesOnly=yes',
    '-o',
    'IdentityAgent=none',
    '-o',
    'StrictHostKeyChecking=yes',
    '-o',
    'HostKeyAlias=agyswarm-vm',
    '-o',
    'HostKeyAlgorithms=ssh-ed25519',
    '-o',
    'GlobalKnownHostsFile=NUL',
    '-o',
    'UserKnownHostsFile="' + pin.replaceAll('\\', '/') + '"',
    '-o',
    'LogLevel=ERROR',
    '-i',
    key,
    '-p',
    String(port),
  ]
  await rm(serial, { force: true })
  if (stopping) {
    metadata.close()
    throw new Error('AgySwarm is closing.')
  }
  stage = 'Starting Ubuntu'
  const child = spawn(
    qemu,
    [
      '-L',
      firmware,
      '-machine',
      'q35',
      '-accel',
      'tcg,thread=multi',
      '-cpu',
      'max',
      '-smp',
      '2',
      '-m',
      '2048',
      '-no-reboot',
      '-display',
      'none',
      '-monitor',
      'stdio',
      '-serial',
      'file:boot.log',
      '-drive',
      'file=board.qcow2,format=qcow2,if=virtio',
      '-nic',
      'user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:' + port + '-:22',
      '-smbios',
      'type=1,serial=ds=nocloud;s=' + metadata.url,
    ],
    { cwd: dir, env, windowsHide: true },
  )
  child.stdout.resume()
  child.stdin.on('error', () => {})
  child.stderr.resume()
  let dead = false
  const ended = once(child, 'close')
    .catch(() => {})
    .then(() => {
      dead = true
      if (active === machine) active = undefined
    })
  const machine: Machine = {
    root,
    ssh,
    args,
    env,
    async stop() {
      if (dead) return
      child.stdin.write('system_powerdown\n')
      const force = setTimeout(() => child.kill(), 30000)
      await ended
      clearTimeout(force)
    },
  }
  try {
    let allocated = false
    const deadline = Date.now() + timeout
    let hostKey = ''
    while (!dead && !stopping && Date.now() < deadline) {
      const log = await readFile(serial, 'utf8').catch(() => '')
      if (log.includes('AGYSWARM_INSTALL')) {
        stage = 'Installing Ubuntu packages'
        allocated = true
      }
      hostKey = /AGYSWARM_READY (ssh-ed25519 [a-zA-Z0-9+/]{68})[\r\n]/.exec(log)?.[1] || ''
      if (hostKey) break
      await sleep(2000)
    }
    if (dead || !hostKey || stopping)
      throw new Error(allocated ? 'Ubuntu setup could not finish. Check internet access and retry.' : failure)
    stage = 'Connecting to Ubuntu'
    const line = 'agyswarm-vm ' + hostKey + '\n'
    if (!existsSync(pin)) await writeFile(pin, line, { flag: 'wx', mode: 0o600 })
    if ((await readFile(pin, 'utf8')) !== line)
      throw new Error('Standalone machine identity changed. Restore the original machine data.')
    for (let i = 0; i < 20 && !dead && !stopping; i++) {
      const ok = await exec(ssh, [...args, user + '@' + ip, 'true'], { ...opts, timeout: 16000 }).then(
        () => true,
        () => false,
      )
      if (ok) return machine
      await sleep(2000)
    }
    throw new Error('The Standalone machine did not accept the local connection. Retry setup.')
  } catch (e) {
    await machine.stop()
    throw e
  } finally {
    metadata.close()
  }
}

export async function openBundle(root: string, install: boolean) {
  if (!active) {
    stopping = false
    pendingBoot ??= new AbortController()
    starting ??= boot(root, install, pendingBoot.signal)
      .then((vm) => {
        active = vm
        return vm
      })
      .finally(() => {
        starting = undefined
        pendingBoot = undefined
        stage = undefined
      })
    await starting
  }
  if (!active || active.root !== root) throw new Error('Close the other Standalone workspace first.')
}
// Interrupt provisioning immediately on quit. Keep a running machine alive
// until the scheduler has cancelled commands and retrieved outstanding edits.
export function cancelBundleBoot() {
  stopping = true
  pendingBoot?.abort()
}
export async function closeBundle() {
  cancelBundleBoot()
  await starting?.catch(() => {})
  await active?.stop()
}

export function bundleCommand(script: string, argv: string[]) {
  if (!active) throw new Error('Open the Standalone worker before running commands.')
  const { ssh: bin, args, env } = active
  const line = [
    '/bin/bash',
    '--noprofile',
    '--norc',
    '-p',
    '-c',
    '(( EUID != 0 )) || exit 77\n' + script,
    'agyswarm',
    ...argv,
  ]
    .map(quote)
    .join(' ')
  return { bin, args: [...args, user + '@' + ip, line], env }
}
// OpenSSH joins remote command arguments with spaces. Quote all additional
// flags at the final boundary, including strings supplied by a model selector.
export function guestFlags(flags: string[]) {
  return flags.map(quote)
}

export async function browserTunnel(url: string) {
  if (!active) throw new Error('Standalone is not running.')
  const dest = URL.parse(new URL(url).searchParams.get('redirect_uri') || '')
  const port = Number(dest?.port)
  if (
    !dest ||
    dest.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(dest.hostname) ||
    !Number.isSafeInteger(port) ||
    port < 1024 ||
    port > 65535
  )
    throw new Error('The CLI did not provide a local callback.')
  const { ssh, args, env } = active
  const child = spawn(
    ssh,
    [
      ...args,
      '-o',
      'ExitOnForwardFailure=yes',
      '-L',
      ip + ':' + port + ':' + ip + ':' + port,
      user + '@' + ip,
      "printf 'READY\\n'; cat >/dev/null",
    ],
    { windowsHide: true, env },
  )
  child.stdin.on('error', () => {})
  child.stderr.resume()
  const end = () => {
    child.stdin.end()
    child.kill()
  }
  try {
    const [line] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(25000) })
    if (line.toString().trim() !== 'READY') throw Error()
    return end
  } catch {
    end()
    throw new Error('Could not open a local browser callback. Retry sign-in.')
  }
}
