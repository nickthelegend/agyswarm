// Optional offline integration check. Run after npm run build.
// node scripts/cli-tools.mjs [absolute path to agy]
// Uses configuration commands only. The fixtures have no running server.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

if (process.argv[2]) {
  if (!isAbsolute(process.argv[2])) throw new Error('Pass an absolute path to agy.')
  process.env.AGYSWARM_AGY_BIN = process.argv[2]
}
const { agyBin, profileEnv } = await import('../dist/src/agy.js')
const { changeMcp, listExtensions } = await import('../dist/src/extensions.js')
const bin = await agyBin()
const root = await mkdtemp(join(tmpdir(), 'agyswarm cli tools '))
try {
  const first = join(root, 'first session')
  const second = join(root, 'second session')
  const project = join(root, 'empty project')
  for (const dir of [first, second, project, join(first, 'tmp'), join(second, 'tmp')]) await mkdir(dir)
  // Avoid sending incidental network traffic to a configured proxy.
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy']) {
    process.env[key] = 'http://127.0.0.1:1'
  }
  const cli = (...flags) =>
    execFileSync(bin, flags, {
      cwd: first,
      env: profileEnv(first),
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15_000,
    }).trim()
  const version = cli('--version')
  assert.match(version, /\d+\.\d+\.\d+/)
  const expect = async (home, expected) => {
    const { warning, servers } = await listExtensions(home, 'native', project)
    assert.equal(warning, undefined)
    assert.deepEqual(
      servers.sort((a, b) => a.name.localeCompare(b.name)),
      expected,
    )
  }
  const change = (op, name, target) => changeMcp(first, 'native', { op, name, ...target })
  const local = { name: 'test-local', enabled: true }
  const https = { name: 'test-https', enabled: true }
  const command = 'agyswarm-uninstalled-' + randomUUID()
  const url = 'https://example.invalid/mcp'
  await expect(first, [])
  await expect(second, [])
  await change('add', local.name, { command, args: ['--fixture', 'C:\\Project With Spaces\\demo'] })
  await change('add', https.name, { url })
  await expect(first, [https, local])
  await expect(second, [])
  const listing = cli('mcp', 'list')
  assert.ok(listing.includes(command) && listing.includes('Project With Spaces') && listing.includes(url))
  await change('disable', local.name)
  await expect(first, [https, { ...local, enabled: false }])
  await change('enable', local.name)
  await expect(first, [https, local])
  await change('disable', https.name)
  await expect(first, [{ ...https, enabled: false }, local])
  // Re-registering an existing server replaces its definition and enables it.
  await change('add', https.name, { url: 'https://example.invalid/updated' })
  await expect(first, [https, local])
  assert.ok(cli('mcp', 'list').includes('https://example.invalid/updated'))
  await change('remove', local.name)
  await change('remove', https.name)
  await expect(first, [])
  await expect(second, [])
  console.log(
    'Passed agy ' + version + ' MCP registration, listing, isolation, toggles, replacement and removal.',
  )
} finally {
  await rm(root, { recursive: true, force: true })
}
