import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../src/engine.js'
import { dockerStatus } from '../src/docker-health.js'
import { emptyState } from '../src/storage.js'
import type { Profile } from '../src/model.js'

test('a disconnected Windows Linux engine cannot open a terminal or reuse another profile', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'agy offline docker '))
  let starts = 0,
    ready = false
  const launches: string[] = []
  const engine = new Engine(root, emptyState(), undefined, {
    dockerStatus: () =>
      dockerStatus(async () => {
        if (ready) return 'linux 29.5.2'
        throw new Error(
          'failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine; open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified.',
        )
      }),
    startDockerDesktop: async () => {
      starts++
    },
    loginTerminal: async (id, folder, pipe, manual) => {
      assert.equal(folder, root)
      assert.ok(pipe && manual)
      launches.push(id)
    },
  })
  t.after(async () => {
    await engine.close()
    rmSync(root, { recursive: true, force: true })
  })
  const local = (await engine.action('profile', { name: 'Personal', runner: 'native' })) as Profile
  const separate = (await engine.action('profile', { name: 'Other', runner: 'docker' })) as Profile
  const id = separate.id
  const initial = structuredClone(engine.state)
  for (const op of ['login', 'refresh', 'stop']) {
    await assert.rejects(engine.action(op, { id, manual: true }), (e) => {
      assert.match(String(e), /Linux engine is offline/)
      assert.doesNotMatch(String(e), /npipe|dockerDesktopLinuxEngine/i)
      return true
    })
  }
  assert.deepEqual(await engine.action('login-link', { id }), { waiting: false })
  assert.deepEqual(launches, [])
  assert.deepEqual(engine.state, initial)
  await assert.rejects(engine.action('start-docker', {}), /Confirm/)
  assert.equal(starts, 0)
  assert.deepEqual(await engine.action('start-docker', { confirmed: true }), { starting: true })
  assert.equal(starts, 1)
  await assert.rejects(engine.action('login', { id }), /offline/)
  assert.deepEqual(launches, [])
  ready = true
  assert.deepEqual(await engine.action('start-docker', { confirmed: true }), { starting: false })
  assert.equal(starts, 1)
  assert.deepEqual(await engine.action('login', { id }), { mode: 'manual' })
  assert.deepEqual(launches, [separate.id])
  assert.deepEqual(await engine.action('login-link', { id: local.id }), { waiting: false })
  assert.equal(local.runner, 'native')
})

test('Windows containers and unavailable Docker never trigger a desktop launch', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'agy windows containers '))
  const app = new Engine(root, emptyState(), undefined, {
    dockerStatus: () => dockerStatus(async () => 'windows 28.0.0'),
    startDockerDesktop: async () => {
      throw new Error('unexpected launch')
    },
    loginTerminal: async () => {
      throw new Error('unexpected terminal')
    },
  })
  t.after(async () => {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  })
  const { id } = (await app.action('profile', { name: 'Worker', runner: 'docker' })) as Profile
  await assert.rejects(app.action('login', { id }), /Linux containers/)
  await assert.rejects(app.action('start-docker', { confirmed: true }), /Linux containers/)
})
