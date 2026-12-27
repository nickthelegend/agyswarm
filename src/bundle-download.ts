// Optional Windows runtime. Download upstream artifacts into a fresh private
// directory. The 7-Zip and QEMU installers are archives only, never programs.
import cp from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, lstat, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import os from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'

type Bundle = { qemu: string; image: string; imageTool: string; firmware: string }
type Asset = { name: string; url: string; bytes: number; hash: string }
const release = 'windows-x64-qemu-11.2.0-noble-20261211'
// https://api.github.com/repos/ip7z/7zip/releases/tags/26.06
const sevenZip = 'https://github.com/ip7z/7zip/releases/download/26.06/'
const bootstrap: Asset = {
  name: '7zr.exe',
  url: sevenZip + '7zr.exe',
  bytes: 600064,
  hash: 'e80db2dad715a6c5adabe292d31ed54e11f4e9b99ca349827b50573b175891bc',
}
const full: Asset = {
  name: '7zip.archive',
  url: sevenZip + '7z2606-x64.exe',
  bytes: 1659704,
  hash: '9b697f65ecc2d9b0152f5ee96d72dde522a7827690349d9307935dacf40f42ec',
}
// https://qemu.weilnetz.de/w64/2026/qemu-w64-setup-20261218.sha512
const qemu: Asset = {
  name: 'qemu.nsis',
  url: 'https://qemu.weilnetz.de/w64/2026/qemu-w64-setup-20261218.exe',
  bytes: 199224856,
  hash: 'ce9e978ccf715a9cb987c7097ce7e99eb60567af771672eb215895943e89e3e0fa86dafa21394cd4dcfcb9b3f796515c43daa3dd1bef8983917bcc0466a6d2c8',
}
// https://cloud-images.ubuntu.com/minimal/releases/noble/release-20261211/SHA256SUMS
const ubuntu: Asset = {
  name: 'ubuntu.qcow2',
  url: 'https://cloud-images.ubuntu.com/minimal/releases/noble/release-20261211/ubuntu-24.04-minimal-cloudimg-amd64.img',
  bytes: 244645888,
  hash: '998917f30f02a11770923b651ee0b8526b54096b375981b4b3d1fbf232e59b60',
}

// Pin both extracted executables and support files. A local checksum file
// could itself be edited, so keep the canonical manifest digest in the app.
const extractorHash = 'dc0493429fe28136fcb177a0e77c9875cbb3b0bff5f2f8eeba4df302e98cef76'
const libraryHash = '500db9eb17f3c21b729ba41dd02ecfe1823da05028c7e4ba129084cc74cc364e'
const runtimeHash = '3c17d5a6d24a490fe09bd1d7fe5eeebf3cf6ffd44490f7b774209102ece9c814'
const invalid = 'The local worker runtime failed verification. Check its files before retrying.'
const missing = 'Run standalone worker setup to download QEMU and Ubuntu.'
const untrustedPath = 'Choose a local runtime directory without links or junctions.'

async function directory(path: string, create = false) {
  const chain: string[] = []
  for (let current = path; dirname(current) !== current; current = dirname(current)) chain.push(current)
  for (const part of chain.reverse()) {
    const entry = await lstat(part).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined
      throw new Error(untrustedPath)
    })
    if (!entry) {
      if (!create) return false
      await mkdir(part, { mode: 0o700 })
    } else if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error(untrustedPath)
  }
  return true
}

async function sha256(file: string) {
  const info = await lstat(file)
  if (!info.isFile() || info.nlink !== 1) throw new Error(invalid)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function verify(root: string): Promise<Bundle> {
  const image = join(root, ubuntu.name)
  const bin = join(root, 'qemu')
  const firmware = join(bin, 'share')
  try {
    if (!(await directory(firmware))) throw new Error(invalid)
    const files = (await readdir(bin)).filter((f) => f !== 'share')
    files.push(...(await readdir(firmware)).map((f) => 'share/' + f))
    if (files.length !== 160) throw new Error(invalid)
    const hash = createHash('sha256')
    for (const name of files.sort()) {
      hash.update(name + '\0' + (await sha256(join(bin, name))) + '\n')
    }
    if (hash.digest('hex') !== runtimeHash) throw new Error(invalid)
    const info = await lstat(image)
    if (info.size !== ubuntu.bytes || (info.mode & 0o222) !== 0 || (await sha256(image)) !== ubuntu.hash)
      throw new Error(invalid)
    return {
      qemu: join(bin, 'qemu-system-x86_64.exe'),
      image,
      imageTool: join(bin, 'qemu-img.exe'),
      firmware,
    }
  } catch {
    throw new Error(invalid)
  }
}

type Progress = (stage: string) => void
async function download(folder: string, asset: Asset, cancellation: AbortSignal, progress: Progress) {
  const name = asset === ubuntu ? 'Ubuntu' : asset === qemu ? 'QEMU' : '7-Zip'
  progress('Downloading ' + name)
  let mb = 0
  const file = join(folder, asset.name)
  const signal = AbortSignal.any([AbortSignal.timeout(600_000), cancellation])
  let url = new URL(asset.url)
  const error = 'Unable to download ' + url.hostname + ' files. Check internet access and available space.'
  try {
    // Only GitHub release assets use a CDN redirect.
    let response = await fetch(url, { redirect: 'manual', signal })
    if (url.hostname === 'github.com' && [301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel()
      url = new URL(response.headers.get('location') || '')
      if (
        !['https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com'].includes(
          url.origin,
        )
      )
        throw new Error(error)
      response = await fetch(url, { redirect: 'error', signal })
    }
    if (response.status !== 200 || !response.body) throw new Error(error)
    const hash = createHash(asset.hash.length === 128 ? 'sha512' : 'sha256')
    let size = 0
    await pipeline(
      response.body,
      async function* (chunks) {
        for await (const chunk of chunks) {
          size += chunk.length
          if (size > asset.bytes) throw new Error(invalid)
          const received = Math.floor(size / 1e6)
          if (received > mb) {
            mb = received
            progress('Downloading ' + name + ' · ' + mb + ' MB of ' + Math.ceil(asset.bytes / 1e6) + ' MB')
          }
          hash.update(chunk)
          yield chunk
        }
      },
      createWriteStream(file, { flags: 'wx', mode: 0o600 }),
      { signal },
    )
    if (size !== asset.bytes || hash.digest('hex') !== asset.hash) throw new Error(invalid)
    return file
  } catch (e) {
    throw new Error(e instanceof Error && e.message === invalid ? invalid : error)
  }
}

async function extract(exe: string, args: string[]) {
  const cwd = dirname(exe)
  const SystemRoot = process.env.SystemRoot || 'C:\\Windows'
  return new Promise<void>((resolve, reject) => {
    const child = cp.execFile(
      exe,
      ['x', '-y', '-bd', '-r-', ...args],
      {
        cwd,
        windowsHide: true,
        timeout: 240_000,
        env: { SystemRoot, WINDIR: SystemRoot, PATH: join(SystemRoot, 'System32'), TEMP: cwd, TMP: cwd },
      },
      (error) =>
        error
          ? reject(new Error('Could not unpack the standalone runtime. Check available disk space.'))
          : resolve(),
    )
    child.stdin?.end()
  })
}

async function installBundle(dir: string, target: string, cancellation: AbortSignal, progress: Progress) {
  const temp = await mkdtemp(join(dir, '.setup-'))
  try {
    const payload = join(temp, 'payload')
    const tools = join(temp, 'tools')
    const bin = join(payload, 'qemu')
    await mkdir(payload, { mode: 0o700 })
    await mkdir(tools, { mode: 0o700 })
    const reader = await download(temp, bootstrap, cancellation, progress)
    const seven = await download(temp, full, cancellation, progress)
    // The 26.06 self-extractor has a 45,568-byte stub. Give the standalone
    // reader just the embedded 7z archive so no PE handler is needed.
    const archive = join(temp, 'tools.7z')
    await pipeline(createReadStream(seven, { start: 45568 }), createWriteStream(archive, { flags: 'wx' }))
    if (!(await directory(temp)) || (await sha256(reader)) !== bootstrap.hash) throw new Error(invalid)
    await extract(reader, ['-t7z', '-o' + tools, archive, '7z.exe', '7z.dll'])
    const installer = await download(temp, qemu, cancellation, progress)
    const extractor = join(tools, '7z.exe')
    if (
      !(await directory(tools)) ||
      (await sha256(extractor)) !== extractorHash ||
      (await sha256(join(tools, '7z.dll'))) !== libraryHash
    )
      throw new Error(invalid)
    progress('Unpacking QEMU')
    await extract(extractor, [
      '-tNSIS',
      '-o' + bin,
      installer,
      '*.dll',
      'qemu-system-x86_64.exe',
      'qemu-img.exe',
      join('share', '*.bin'),
      join('share', '*.rom'),
      join('share', 'edk2-x86_64-code.fd'),
    ])
    const image = await download(payload, ubuntu, cancellation, progress)
    await chmod(image, 0o400)
    progress('Verifying QEMU and Ubuntu')
    await verify(payload)
    await rename(payload, target)
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

const pending = new Map<string, Promise<void>>()
export async function prepareBundle(
  dir: string,
  install: boolean,
  cancellation = new AbortController().signal,
  progress: Progress = () => {},
): Promise<Bundle> {
  // Windows 11 on Arm can run both the x86 archive reader and the x64
  // emulator. This experimental route still uses the exact same x64 bundle.
  const armEmulation = os.arch() === 'arm64' && Number(os.release().split('.')[2]) >= 22000
  if (os.platform() !== 'win32' || (os.arch() !== 'x64' && !armEmulation))
    throw new Error('Standalone workers require Windows x64 or Windows 11 on Arm with x64 emulation.')
  if (!isAbsolute(dir)) throw new Error(untrustedPath)
  dir = resolve(dir)
  const target = join(dir, release)
  if (!(await directory(target))) {
    if (!install) throw new Error(missing)
    const key = target.toLowerCase()
    let task = pending.get(key)
    if (!task) {
      task = directory(dir, true)
        .then(() => installBundle(dir, target, cancellation, progress))
        .finally(() => pending.delete(key))
      pending.set(key, task)
    }
    await task
  }
  return verify(target)
}
