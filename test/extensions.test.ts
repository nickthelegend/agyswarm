import assert from 'node:assert/strict'
import cp from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { changeMcp, listExtensions, type McpRequest } from '../src/extensions.js'
import { dockerCommand } from '../src/docker.js'

type Call = { bin: string; args: string[]; options: cp.ExecFileOptions }
function setup(
  t: TestContext,
  output: string | Error | ((call: Call) => string) = 'No MCP servers configured.\n',
) {
  const dir = mkdtempSync(join(tmpdir(), 'agyswarm extensions '))
  const home = join(dir, 'session'),
    project = join(dir, 'project')
  mkdirSync(home)
  mkdirSync(project)
  const previous = process.env.AGYSWARM_AGY_BIN
  process.env.AGYSWARM_AGY_BIN = process.execPath
  t.after(() => {
    if (previous === undefined) delete process.env.AGYSWARM_AGY_BIN
    else process.env.AGYSWARM_AGY_BIN = previous
    rmSync(dir, { force: true, recursive: true })
  })
  const calls: Call[] = []
  const mock = (
    bin: string,
    args: string[],
    options: cp.ExecFileOptions,
    callback: (err: Error | null, text: string) => void,
  ) => {
    const call = { bin, args, options }
    calls.push(call)
    if (output instanceof Error) callback(output, '')
    else callback(null, typeof output === 'string' ? output : output(call))
    return {} as cp.ChildProcess
  }
  t.mock.method(cp, 'execFile', mock as typeof cp.execFile)
  return { dir, home, project, calls }
}
function skill(base: string, path: string, header: string) {
  const folder = join(base, path)
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, 'SKILL.md'),
    '---\r\n' + header + '\r\n---\r\nHidden instructions must stay inside agy',
  )
}

test('skills use CLI precedence, folded descriptions and a single version per package', async (t) => {
  const { home, project } = setup(t)
  skill(home, '.gemini/config/skills/lint', 'description: From config')
  skill(home, '.agents/skills/lint', 'description: From shared folder')
  skill(project, '.agents/skills/lint', 'description: >-\n  Use the project\n  linter.')
  skill(project, '.agents/skills/other', 'name: review\ndescription: Project review')
  skill(home, '.gemini/antigravity-cli/skills/review', 'description: "CLI review"')
  skill(home, '.gemini/skills/debug', 'description: Diagnose issues')
  skill(home, '.agents/skills/verify/1.2.0', 'description: Older version')
  skill(home, '.agents/skills/verify/v1.10.0', 'description: Newer version')
  skill(project, '.agent/skills/no-menu', 'description: Hidden\ndisable-slash-command: true')
  skill(project, '.agents/skills/malformed', 'name: not a slug\ndescription: Hidden')
  skill(project, '.agent/skills/plan', 'description: Older workspace layout')
  const listing = await listExtensions(home, 'native', project)
  assert.deepEqual(listing, {
    skills: [
      { name: 'debug', description: 'Diagnose issues', source: 'Profile' },
      { name: 'lint', description: 'Use the project linter.', source: 'Project' },
      { name: 'plan', description: 'Older workspace layout', source: 'Project' },
      { name: 'review', description: 'CLI review', source: 'Profile' },
      { name: 'verify', description: 'Newer version', source: 'Profile' },
    ],
    servers: [],
  })
})

test('skills never follow linked directories outside a project or profile', async (t) => {
  const { dir, home, project } = setup(t)
  skill(dir, 'outside/skills/elsewhere', 'description: Hidden')
  symlinkSync(join(dir, 'outside'), join(project, '.agents'), 'junction')
  mkdirSync(join(home, '.agents/skills'), { recursive: true })
  symlinkSync(join(dir, 'outside/skills/elsewhere'), join(home, '.agents/skills/indirect'), 'junction')
  assert.deepEqual((await listExtensions(home, 'native', project)).skills, [])
})

test('the native MCP list returns status only, with no arguments, URLs, headers or environment values', async (t) => {
  const { home, project, calls } = setup(
    t,
    [
      'NAME     TYPE   STATUS    COMMAND/URL',
      'demo     http   disabled  https://example.invalid/mcp?private=omitted',
      'fixture  stdio  enabled   fixture --key omit-me',
      'plugin:tool\tstdio\tenabled\t/path/to/private/file',
    ].join('\r\n'),
  )
  const listing = await listExtensions(home, 'native', project)
  assert.deepEqual(listing.servers, [
    { name: 'demo', enabled: false },
    { name: 'fixture', enabled: true },
    { name: 'plugin:tool', enabled: true },
  ])
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args, ['mcp', 'list'])
  assert.equal(calls[0].options.cwd, home)
  assert.equal(calls[0].options.env?.HOME, home)
  assert.doesNotMatch(JSON.stringify(listing), /private|omit-me/)
})

test('CLI failures never expose command values and project skills remain available', async (t) => {
  const { home, project } = setup(t, new Error('Sensitive CLI diagnostics'))
  skill(project, '.agents/skills/fallback', 'description: Still works')
  const listing = await listExtensions(home, 'native', project)
  assert.equal(listing.skills[0]?.name, 'fallback')
  assert.match(listing.warning ?? '', /Could not list MCP servers/)
  assert.doesNotMatch(JSON.stringify(listing), /Sensitive/)
  await assert.rejects(
    changeMcp(home, 'native', { op: 'disable', name: 'fixture' }),
    /Antigravity could not run this command/,
  )
})

test('MCP registration and updates pass discrete argv to agy, never executing registered commands', async (t) => {
  const { home, calls } = setup(t)
  await changeMcp(home, 'native', { op: 'add', name: 'docs', url: 'https://docs.example.invalid/mcp' })
  const args = ['-y', '@example/mcp', '/work/path with spaces']
  await changeMcp(home, 'native', { op: 'add', name: 'local', command: 'npx', args })
  for (const op of ['enable', 'disable', 'remove'] as const)
    await changeMcp(home, 'native', { op, name: 'local' })
  assert.deepEqual(
    calls.map((c) => c.args),
    [
      ['mcp', 'add', '--type', 'http', 'docs', 'https://docs.example.invalid/mcp'],
      ['mcp', 'add', '--type', 'stdio', 'local', '--', 'npx', ...args],
      ['mcp', 'enable', 'local'],
      ['mcp', 'disable', 'local'],
      ['mcp', 'remove', 'local'],
    ],
  )
  for (const c of calls) {
    assert.equal(c.bin, process.execPath)
    assert.ok(!c.options.shell)
  }
})

test('MCP rejects secrets, unsafe endpoints, shell strings and ambiguous flags before calling agy', async (t) => {
  const { home, calls } = setup(t)
  const bad = [
    { url: 'http://example.invalid/mcp' },
    { url: 'https://example.invalid/mcp?auth=example' },
    { url: 'https://name:password@example.invalid/mcp' },
    { url: 'https://example.invalid/mcp#secret' },
    { url: 'https://example.invalid/mcp', command: 'npx' },
    { url: 'https://example.invalid/mcp', headers: { Authorization: 'test' } },
    { command: 'npx -y package' },
    { command: 'bash', args: ['-c', 'fake'] },
    { command: 'tool', args: ['--token', 'example'] },
    { command: 'tool', args: ['--api-key=example'] },
    { command: 'tool', args: ['--env', 'x=y'] },
    { command: 'tool', args: ['a\nargument'] },
    { command: 'tool', name: '--help' },
  ]
  for (const values of bad) {
    await assert.rejects(changeMcp(home, 'native', { op: 'add', name: 'demo', ...values } as McpRequest))
  }
  assert.deepEqual(calls, [])
})

test('Docker uses the private profile for MCP and runs only the bundled skill scanner', async (t) => {
  const { home, project, dir, calls } = setup(t, ({ args }) => {
    if (!args.includes('node')) return 'No MCP servers configured.'
    return cp.execFileSync(process.execPath, args.slice(args.indexOf('node') + 1), {
      env: { ...process.env, HOME: join(dir, 'docker-home') },
      encoding: 'utf8',
    })
  })
  skill(home, '.agents/skills/host', 'description: This must stay on the host')
  skill(join(dir, 'docker-home'), '.gemini/config/skills/worker', 'description: From private worker')
  const listing = await listExtensions(home, 'docker', project)
  assert.deepEqual(listing.skills, [
    { name: 'worker', description: 'From private worker', source: 'Profile' },
  ])
  await changeMcp(home, 'docker', { op: 'enable', name: 'local' })
  const expected = dockerCommand(home, undefined, false)
  assert.equal(calls.length, 3)
  for (const call of calls) {
    assert.equal(call.bin, expected.bin)
    assert.deepEqual(call.args.slice(0, expected.args.length - 1), expected.args.slice(0, -1))
  }
  assert.deepEqual(calls.at(-1)?.args, [...expected.args, 'mcp', 'enable', 'local'])
})
