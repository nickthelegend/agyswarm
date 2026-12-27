// Run on macOS or Linux, after npm run build. Requires curl, tar, unzip and zip.
// Pins from https://nodejs.org/dist/v24.24.0/SHASUMS256.txt. Verify every cache hit.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  utimesSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const root = resolve(import.meta.dirname, '..')
const release = join(root, 'release')
const cache = join(release, 'cache')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const { values } = parseArgs({ options: { 'fetch-only': { type: 'boolean' } } })
const nodeVersion = 'v24.24.0'
const targets = [
  {
    platform: 'win-x64',
    sha256: '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
    extension: '.zip',
    binary: 'node.exe',
    launcher: 'Launch.cmd',
  },
  {
    platform: 'darwin-arm64',
    sha256: 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14',
    extension: '.tar.gz',
    binary: 'bin/node',
    launcher: 'Launch.command',
  },
]

async function checksum(file) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  return hash.digest('hex')
}

async function fetchRuntime(target) {
  const prefix = `node-${nodeVersion}-${target.platform}`
  const filename = prefix + target.extension
  const archive = join(cache, filename)
  if (!existsSync(archive) || (await checksum(archive)) !== target.sha256) {
    const temp = mkdtempSync(join(cache, 'download-'))
    try {
      const file = join(temp, filename)
      execFileSync(
        'curl',
        [
          '--disable',
          '--proto',
          '=https',
          '--fail',
          '--location',
          '--silent',
          '--show-error',
          '--retry',
          '3',
          '--output',
          file,
          `https://nodejs.org/dist/${nodeVersion}/${filename}`,
        ],
        { stdio: 'inherit' },
      )
      if ((await checksum(file)) !== target.sha256) throw new Error(`SHA256 mismatch for ${filename}`)
      renameSync(file, archive)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  }
  console.log(`Verified ${filename}`)
  return { ...target, archive, prefix }
}

function extractMember(target, member, destination) {
  const path = target.prefix + '/' + member
  const out = openSync(destination, 'wx')
  try {
    const options = { stdio: ['ignore', out, 'inherit'] }
    if (target.extension === '.zip') execFileSync('unzip', ['-p', target.archive, path], options)
    else execFileSync('tar', ['-xOzf', target.archive, path], options)
  } finally {
    closeSync(out)
  }
}

function copy(folder, relative) {
  const from = join(root, relative)
  const to = join(folder, relative)
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.dockerignore') continue
    if (entry.isDirectory()) copy(folder, join(relative, entry.name))
    else if (entry.isFile()) copyFileSync(join(from, entry.name), join(to, entry.name))
    else throw new Error(`Unexpected entry in ${relative}: ${entry.name}`)
  }
}

function bundle(target) {
  const name = `AgySwarm-${version}-${target.platform}`
  const stage = mkdtempSync(join(release, 'stage-'))
  const folder = join(stage, name)
  const zip = name + '.zip'
  try {
    mkdirSync(join(folder, 'runtime'), { recursive: true })
    const binary = target.platform === 'win-x64' ? 'node.exe' : 'node'
    extractMember(target, target.binary, join(folder, 'runtime', binary))
    extractMember(target, 'LICENSE', join(folder, 'runtime', 'LICENSE'))
    for (const dir of ['dist/src', 'dist/public', 'docker', 'docs']) copy(folder, dir)
    writeFileSync(
      join(folder, 'package.json'),
      JSON.stringify({ name: 'agyswarm', version, type: 'module', license: 'MIT' }) + '\n',
    )
    for (const file of [
      'LICENSE',
      'CONTRIBUTING.md',
      'THIRD_PARTY_NOTICES.md',
      'README.md',
      target.launcher,
    ]) {
      copyFileSync(join(root, file), join(folder, file))
    }

    // Fixed modes, timestamps, ordering and no UID or extended attributes.
    const files = readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
      .sort()
    const executable = new Set([
      'Launch.command',
      'dist/src/cli.js',
      'runtime/' + binary,
      'docker/agyswarm-profile',
      'docker/smoke.sh',
    ])
    for (const file of files) {
      const path = join(folder, file)
      chmodSync(path, executable.has(file) ? 0o755 : 0o644)
      utimesSync(path, 946684800, 946684800) // 2000-01-01 UTC
    }
    execFileSync('zip', ['-X', '-q', '-9', zip, ...files.map((file) => name + '/' + file)], {
      cwd: stage,
      env: { PATH: process.env.PATH, TZ: 'UTC', LC_ALL: 'C', COPYFILE_DISABLE: '1' },
    })
    execFileSync('unzip', ['-tq', join(stage, zip)])
    renameSync(join(stage, zip), join(release, zip))
    console.log('Built release/' + zip)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

if (process.platform !== 'darwin' && process.platform !== 'linux') {
  throw new Error('Build the Windows and macOS packages on macOS or Linux.')
}
if (!values['fetch-only']) {
  for (const file of [
    'dist/src/cli.js',
    'dist/public/index.html',
    'dist/public/app.js',
    'dist/public/app.css',
  ]) {
    if (!existsSync(join(root, file))) throw new Error(`Missing ${file}. Run npm run build first.`)
  }
}
mkdirSync(cache, { recursive: true })
for (const target of targets) {
  const verified = await fetchRuntime(target)
  if (!values['fetch-only']) bundle(verified)
}
