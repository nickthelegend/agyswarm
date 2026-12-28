// Run on macOS or Linux, after npm run build. Requires curl, tar, unzip, zip and (for Windows) NSIS.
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
const { values } = parseArgs({ options: { 'fetch-only': { type: 'boolean' }, target: { type: 'string' } } })
const nodeVersion = 'v24.24.0'
const digests = {
  'win-x64': '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
  'win-arm64': 'e182bd1026a6811c5ef22d8380dcc0bbb78006f752ee911f830f9b418e0da22f',
  'darwin-arm64': 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14',
  'darwin-x64': '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272',
  'linux-arm64': 'b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8',
  'linux-x64': 'dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937',
}
const targets = Object.entries(digests)
  .filter(([platform]) => !values.target || platform === values.target)
  .map(([platform, sha256]) => {
    const win = platform.startsWith('win-')
    return {
      platform,
      sha256,
      extension: win ? '.zip' : '.tar.gz',
      binary: win ? 'node.exe' : 'bin/node',
      launcher: win ? 'Launch.cmd' : 'Launch.command',
    }
  })
if (!targets.length) throw new Error('Unsupported platform ' + values.target)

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

function bundle(target, edition) {
  const name = `AgySwarm-${version}-${target.platform}` + (edition ? '-' + edition : '')
  const stage = mkdtempSync(join(release, 'stage-'))
  const folder = join(stage, name)
  const zip = name + '.zip'
  try {
    mkdirSync(join(folder, 'runtime'), { recursive: true })
    const binary = target.platform.startsWith('win-') ? 'node.exe' : 'node'
    extractMember(target, target.binary, join(folder, 'runtime', binary))
    extractMember(target, 'LICENSE', join(folder, 'runtime', 'LICENSE'))
    for (const dir of ['dist/src', 'dist/public', 'docker', 'docs']) copy(folder, dir)
    writeFileSync(
      join(folder, 'package.json'),
      JSON.stringify({
        name: 'agyswarm',
        version,
        type: 'module',
        license: 'MIT',
        agyswarmEdition: edition,
      }) + '\n',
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

    // Include the same terminal-free launcher in the ZIP and the installed app.
    if (edition) {
      execFileSync(
        'go',
        [
          'build',
          '-mod=readonly',
          '-buildvcs=false',
          '-trimpath',
          '-ldflags=-s -w -H=windowsgui',
          '-o',
          join(folder, 'runtime', 'AgySwarmProfiles.exe'),
          '.',
        ],
        {
          cwd: join(root, 'packaging', 'windows', 'profiles'),
          stdio: 'inherit',
          env: {
            ...process.env,
            GOOS: 'windows',
            GOARCH: target.platform === 'win-x64' ? 'amd64' : 'arm64',
            CGO_ENABLED: '0',
          },
        },
      )
      for (const file of ['AgySwarm.ico', 'launcher.nsi', 'edition.nsh'])
        copyFileSync(join(root, 'packaging/windows', file), join(stage, file))
      execFileSync(
        'makensis',
        ['-V2', '-DVERSION=' + version, '-DPAYLOAD=' + name, '-DEDITION=' + edition, 'launcher.nsi'],
        { cwd: stage, stdio: 'inherit', env: { ...process.env, SOURCE_DATE_EPOCH: '946684800' } },
      )
    }
    // Fixed modes, timestamps, ordering and no UID or extended attributes.
    const files = readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
      .sort()
    const executable = new Set([
      'AgySwarm.exe',
      'runtime/AgySwarmProfiles.exe',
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
  throw new Error('Build portable packages on macOS or Linux.')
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
  if (values['fetch-only']) continue
  if (target.platform.startsWith('win-')) {
    for (const edition of ['standalone', 'wsl', 'docker']) bundle(verified, edition)
  } else bundle(verified)
}
