import assert from 'node:assert/strict'
import cp from 'node:child_process'
import { test } from 'node:test'
import { dockerStatus, startDockerDesktop } from '../src/docker-health.js'

test('only docker info is probed and only Linux containers are ready', async () => {
  const seen: string[][] = []
  for (const [output, state] of [
    ['linux 29.5.2', 'ready'],
    ['windows 28.4.1', 'windows'],
  ]) {
    const result = await dockerStatus(async (bin, args) => {
      seen.push([bin, ...args])
      return output
    })
    assert.equal(result.state, state)
    assert.equal(result.detail, output)
    assert.equal(result.canStart, false)
    if (state === 'windows') assert.match(result.hint!, /Linux containers/)
    else assert.equal(result.hint, undefined)
  }
  assert.deepEqual(seen, Array(2).fill(['docker', 'info', '--format', '{{.OSType}} {{.ServerVersion}}']))
})

test('Windows Linux engine pipe failures are recognized on every host without leaking diagnostics', async () => {
  for (const stderr of [
    'failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine; check if the path is correct and if the daemon is running: open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified.',
    'error during connect: Get "http://%2F%2F.%2Fpipe%2FdockerDesktopLinuxEngine/v1.51/info": open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified.',
  ]) {
    const result = await dockerStatus(async () => {
      throw Object.assign(new Error('private context'), { stderr, code: 1 })
    })
    assert.equal(result.state, 'stopped')
    assert.equal(result.canStart, true)
    assert.match(result.detail, /Linux engine/)
    assert.doesNotMatch(JSON.stringify(result), /private|npipe|dockerDesktopLinuxEngine/)
  }
})

test('missing executable, stopped daemon, permissions and timeouts are separate conditions', async () => {
  const cases = [
    [{ code: 'ENOENT' }, 'missing'],
    [{ message: 'Cannot connect to the Docker daemon at unix:///private/docker.sock.' }, 'stopped'],
    [{ stderr: 'open //./pipe/dockerDesktopLinuxEngine: Access is denied.' }, 'unavailable'],
    [{ stderr: 'permission denied while trying to connect to /private/docker.sock' }, 'unavailable'],
    [{ code: 'EACCES' }, 'unavailable'],
    [{ killed: true }, 'unavailable'],
    [{ message: 'Cannot connect to the Docker daemon at tcp://private:1234' }, 'unavailable'],
    [{ message: 'private internal diagnostic' }, 'unavailable'],
  ] as const
  for (const [failure, state] of cases) {
    const result = await dockerStatus(async () => {
      throw failure
    })
    assert.equal(result.state, state)
    assert.equal(result.canStart, state === 'stopped')
    assert.ok(result.hint)
    assert.doesNotMatch(JSON.stringify(result), /private/)
  }
  assert.equal((await dockerStatus(async () => 'unexpected private output')).state, 'unavailable')
})

test('explicit Desktop launch is detached, bounded and never changes the context', async (t) => {
  const calls: string[][] = []
  const mock = (
    bin: string,
    args: string[],
    opts: cp.ExecFileOptions,
    callback: (e: null, s: string, stderr: string) => void,
  ) => {
    calls.push([bin, ...args])
    assert.ok(opts.windowsHide)
    assert.ok(opts.timeout)
    assert.ok(!opts.shell)
    callback(null, '', '')
    return {} as cp.ChildProcess
  }
  t.mock.method(cp, 'spawn', () => {
    throw new Error('Unexpected fallback')
  })
  t.mock.method(cp, 'execFile', mock as typeof cp.execFile)
  await startDockerDesktop()
  assert.deepEqual(calls, [['docker', 'desktop', 'start', '--detach']])
})

test('failed Desktop startup only returns manual instructions', async (t) => {
  t.mock.method(cp, 'spawn', () => {
    throw new Error('private Windows installation path')
  })
  t.mock.method(cp, 'execFile', () => {
    throw new Error('private CLI diagnostics')
  })
  await assert.rejects(startDockerDesktop(), (error) => {
    assert.match(String(error), /Open Docker Desktop manually/)
    assert.doesNotMatch(String(error), /private/)
    return true
  })
})
