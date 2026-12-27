// The only value protected here is a new random unlock value for this app's
// own worker. The Windows account, Google sign-in and CLI stores stay external.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join, parse, resolve } from 'node:path'

const filename = 'local-lock.dpapi'
const header = Buffer.from('AgySwarm local lock v1\0')
const limit = 16384
const unavailable =
  'Could not open the local worker lock. Use its original Windows account and profile folder.'

function location(home: string, create: boolean) {
  if (typeof home !== 'string' || !/^[a-z]:[\\/][^:\0]*$/i.test(home)) throw new Error(unavailable)
  const path = resolve(home)
  if (path === parse(path).root) throw new Error(unavailable)
  if (create) mkdirSync(path, { recursive: true, mode: 0o700 })
  if (!lstatSync(path).isDirectory()) throw new Error(unavailable)
  const dir = realpathSync.native(path)
  if (!/^[a-z]:\\/i.test(dir)) throw new Error(unavailable)
  return { file: join(dir, filename), entropy: createHash('sha256').update(header).update(dir).digest() }
}

// Presence alone says nothing about whether this Windows user can unlock it.
export function localLockExists(home: string): boolean {
  if (process.platform !== 'win32') return false
  try {
    const { file } = location(home, false)
    return !!lstatSync(file, { throwIfNoEntry: false })
  } catch {
    return false
  }
}

// Fixed script, no path, key or ciphertext in arguments or environment. The
// binary pipe carries an operation byte, 32-byte profile binding, little-endian length and payload.
// Read exactly one frame. A Windows pipe may stay open after the last write.
const script = String.raw`
$ErrorActionPreference = 'Stop'
try {
  [void][System.Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')
  $reader = [System.IO.BinaryReader]::new([Console]::OpenStandardInput())
  $operation = $reader.ReadByte()
  $binding = $reader.ReadBytes(32)
  $length = $reader.ReadUInt32()
  if ($binding.Length -ne 32 -or $length -gt 16384) { throw 'Invalid input' }
  $payload = $reader.ReadBytes([int]$length)
  if ($payload.Length -ne $length) { throw 'Invalid input' }
  $scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
  if ($operation -eq 1 -and $payload.Length -eq 32) {
    $result = [Security.Cryptography.ProtectedData]::Protect($payload, $binding, $scope)
  } elseif ($operation -eq 2 -and $payload.Length -gt 32) {
    $result = [Security.Cryptography.ProtectedData]::Unprotect($payload, $binding, $scope)
    if ($result.Length -ne 32) { throw 'Invalid lock' }
  } else { throw 'Invalid operation' }
  $output = [Console]::OpenStandardOutput()
  $output.Write($result, 0, $result.Length)
  $output.Flush()
} catch {
  exit 1
} finally {
  if ($null -ne $payload) { [Array]::Clear($payload, 0, $payload.Length) }
  if ($null -ne $result) { [Array]::Clear($result, 0, $result.Length) }
}
`

async function dpapi(protect: boolean, entropy: Buffer, input: Buffer) {
  const root = process.env.SystemRoot || 'C:\\Windows'
  const system = join(root, 'System32')
  const ps = join(system, 'WindowsPowerShell', 'v1.0')
  const child = spawn(
    join(ps, 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    {
      cwd: system,
      windowsHide: true,
      timeout: 45000,
      env: { SystemRoot: root, WINDIR: root, PATH: system, PSModulePath: join(ps, 'Modules') },
      stdio: ['pipe', 'pipe', 'ignore'],
    },
  )
  const output = Buffer.alloc(protect ? limit : 32)
  let used = 0
  let failed = false
  const invalidate = () => {
    failed = true
  }
  child.on('error', invalidate)
  child.stdin.on('error', invalidate)
  child.stdout.on('error', invalidate)
  child.stdout.on('data', (chunk: Buffer) => {
    if (used + chunk.length > output.length) failed = true
    else used += chunk.copy(output, used)
    chunk.fill(0)
  })
  const closed = new Promise<number | null>((done) => child.once('close', done))
  child.stdin.write(Buffer.from([protect ? 1 : 2]))
  child.stdin.write(entropy)
  const size = Buffer.alloc(4)
  size.writeUInt32LE(input.length)
  child.stdin.write(size)
  child.stdin.end(input)
  if ((await closed) !== 0 || failed || (protect ? used <= 32 : used !== 32)) {
    output.fill(0)
    throw new Error(unavailable)
  }
  return output.subarray(0, used)
}

async function readLock(file: string, entropy: Buffer) {
  const before = lstatSync(file, { bigint: true })
  if (!before.isFile() || before.nlink !== 1n || before.size > BigInt(limit + header.length + 32))
    throw new Error(unavailable)
  const handle = await open(file, 'r')
  try {
    const info = await handle.stat({ bigint: true })
    if (before.dev !== info.dev || before.ino !== info.ino || info.size !== before.size || info.nlink !== 1n)
      throw new Error(unavailable)
    const bytes = Buffer.alloc(Number(info.size))
    const { bytesRead } = await handle.read(bytes)
    if (bytesRead !== bytes.length || !header.equals(bytes.subarray(0, header.length)))
      throw new Error(unavailable)
    // Reject truncated or extended records before passing the sealed data to DPAPI.
    const sealed = bytes.subarray(header.length + 32)
    const checksum = bytes.subarray(header.length, header.length + 32)
    if (!checksum.equals(createHash('sha256').update(sealed).digest())) throw new Error(unavailable)
    return await dpapi(false, entropy, sealed)
  } finally {
    await handle.close()
  }
}

// Do not create a JS string containing the lock. Caller owns and must zero the
// returned 64 ASCII bytes as soon as the private keyring's stdin has consumed them.
export async function localLock(home: string, create: boolean): Promise<Buffer> {
  if (process.platform !== 'win32') throw new Error('Local worker locks require Windows.')
  let raw: Buffer | undefined
  try {
    if (typeof create !== 'boolean') throw new Error(unavailable)
    const { file, entropy } = location(home, create)
    if (lstatSync(file, { throwIfNoEntry: false })) {
      raw = await readLock(file, entropy)
    } else {
      if (!create) throw new Error(unavailable)
      raw = randomBytes(32)
      const sealed = await dpapi(true, entropy, raw)
      const checksum = createHash('sha256').update(sealed).digest()
      // Exclusive creation also refuses a concurrent creator. Never replace
      // an existing lock or silently regenerate one after a decryption failure.
      const handle = await open(file, 'wx', 0o600)
      try {
        await handle.writeFile(Buffer.concat([header, checksum, sealed]))
        await handle.sync()
      } finally {
        await handle.close()
      }
    }
    const ascii = Buffer.alloc(64)
    const digits = '0123456789abcdef'
    for (let i = 0; i < raw.length; i++) {
      ascii[i * 2] = digits.charCodeAt(raw[i] >> 4)
      ascii[i * 2 + 1] = digits.charCodeAt(raw[i] & 15)
    }
    return ascii
  } catch {
    throw new Error(unavailable)
  } finally {
    raw?.fill(0)
  }
}
