// Optional, app-local installation of the unmodified CLI. The versioned paths
// and SHA-512 values come from the manifests used by Google's official installers
// at https://antigravity.google/cli/install.sh and /cli/install.ps1.
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, chmod, rename, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { promisify } from 'node:util'
import { pipeline } from 'node:stream/promises'
import { agyBin } from './agy.js'
const exec = promisify(execFile)
const version = '1.6.4'
const source = 'https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.4-4620199824064512/'
const binaries: Record<string, [string, string]> = {
  'darwin-arm64': [
    'darwin-arm/cli_mac_arm64.tar.gz',
    'e250fdfbb7203499e66f1516668378a42695ce4500808cfc2bed571579c0f567d66fd7918c60782021685642cf4ac1ccb371f8785e5b3c69b6ea97b6b43c31e9',
  ],
  'darwin-x64': [
    'darwin-x64/cli_mac_x64.tar.gz',
    '722eef2cb110c311eda0ea161cc87234d87591f52c3af3c87f4f1c64071fd4cbcf273ac4f4670f06d2f17dfc2dfaa493c0eccf3b672d58e97453da4eddc68d3e',
  ],
  'win32-x64': [
    'windows-x64/cli_windows_x64.exe',
    '23a63ac81eac53b55b62f41638b684a38c80a961a875999e71a14279e6e338582264a270c1fa09871006522839c3af8dd1e22a980f14e6e6728c90fced14bb2c',
  ],
  'win32-arm64': [
    'windows-arm/cli_windows_arm64.exe',
    '341f64047dc01d631ff023af9f739989812cd476f9d5137e1e986a286154308f57fdf298b05fe659db6fb5d92cc0cde8ef722db683bce0fc1a2c5f8f05a6ab2d',
  ],
}
export function managedPath(root: string) {
  return join(
    root,
    'runtime',
    version,
    process.platform + '-' + process.arch,
    process.platform === 'win32' ? 'agy.exe' : 'agy',
  )
}
export async function installCli(root: string) {
  const target = managedPath(root)
  const spec = binaries[process.platform + '-' + process.arch]
  if (!spec)
    throw new Error(
      'Install Antigravity CLI for your system from https://antigravity.google/docs/install/?tab=cli',
    )
  if (existsSync(target)) {
    console.log('Already installed at ' + target)
    return
  }
  const [file, expected] = spec
  await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  const temp = await mkdtemp(join(dirname(target), 'install-'))
  try {
    console.log('Downloading Antigravity CLI ' + version + ' from Google for AgySwarm only.')
    const reply = await fetch(source + file, { redirect: 'error', signal: AbortSignal.timeout(180000) })
    if (!reply.ok || !reply.body) throw new Error('CLI download failed (HTTP ' + reply.status + ').')
    const payload = join(temp, 'download')
    const digest = createHash('sha512')
    await pipeline(
      reply.body,
      async function* (stream) {
        for await (const chunk of stream) {
          digest.update(chunk)
          yield chunk
        }
      },
      createWriteStream(payload, { flags: 'wx', mode: 0o600 }),
    )
    if (digest.digest('hex') !== expected) throw new Error('CLI checksum mismatch. Nothing installed.')
    let binary = payload
    if (process.platform === 'darwin') {
      await exec('/usr/bin/tar', ['-xzf', payload, '-C', temp, 'antigravity'])
      binary = join(temp, 'antigravity')
    }
    await chmod(binary, 0o700)
    await rename(binary, target)
    console.log('Verified and installed at ' + target)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function doctor() {
  console.log('AgySwarm · Node ' + process.version + ' · ' + process.platform + ' ' + process.arch)
  async function check(title: string, bin: () => string, args: string[], hint: string) {
    try {
      const { stdout, stderr } = await exec(bin(), args, { windowsHide: true, timeout: 9000 })
      console.log(title + ' · ' + (stdout || stderr).trim().split('\n')[0])
    } catch {
      console.log(title + ' · ' + hint)
    }
  }
  await check('Git', () => 'git', ['--version'], 'Install Git 2.38 or later.')
  await check('Antigravity', agyBin, ['--version'], 'Run agyswarm install-cli or install agy.')
  await check(
    'Docker',
    () => 'docker',
    ['info', '--format', '{{.ServerVersion}}'],
    'Start Docker Desktop with Linux containers for separate workers.',
  )
}
