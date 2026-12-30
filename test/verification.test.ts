import assert from 'node:assert/strict'
import { test } from 'node:test'
import { restoreKind, verificationResult } from '../src/verification.js'
import { AgyTurn } from '../src/agy.js'
import { sampleState } from '../src/demo.js'
import { healthCheck } from '../src/runtime.js'

test('startup is not a PC restart when uptime is ambiguous or no previous successful check exists', () => {
  const now = 500000
  assert.equal(restoreKind(100000, now, 60), 'after-restart')
  for (const prev of [0, undefined, now, now - 65000, now + 1000])
    assert.equal(restoreKind(prev, now, 60), 'startup')
  assert.equal(restoreKind(100000, now, 600), 'startup')
  assert.equal(restoreKind(100000, now, NaN), 'startup')
})

test('verification measures only overlapping CLI streams, never setup or retries', () => {
  const state = sampleState()
  state.demo = false
  state.windowsCheck = { message: 'test', afterRestart: true }
  const [a, b] = state.tasks.map((t, i) => {
    if (i < 2) t.message = 'test'
    return t.turns[0]
  })
  const result = () => verificationResult(state)
  assert.equal(result()?.status, 'pending')
  for (const task of state.tasks.slice(0, 2)) {
    task.status = 'done'
    task.turns[0].endedAt = Date.now()
  }
  assert.equal(result()?.status, 'unconfirmed')
  a.cliFirstMs = 100
  a.cliResultMs = 150
  b.cliFirstMs = 150
  b.cliResultMs = 400
  assert.equal(result()?.status, 'sequential')
  b.cliFirstMs = 120
  assert.equal(result()?.status, 'parallel')
  assert.equal(result()?.overlapMs, 30)
  b.error = 'offline'
  state.tasks[1].turns.push({ ...a })
  assert.equal(result()?.status, 'failed')
  state.tasks[1].agent = state.tasks[0].agent
  assert.equal(result(), undefined)
})

test('result-only responses cannot supply a fabricated stream start', () => {
  for (const init of [true, false]) {
    const signals: string[] = []
    const turn = new AgyTurn(
      () => {},
      false,
      (kind) => signals.push(kind),
    )
    if (init) {
      turn.line(JSON.stringify({ event: 'init', conversation_id: 'id' }))
      turn.line(JSON.stringify({ event: 'step_update', step_update: { step_index: 1 } }))
    }
    turn.line(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'READY' } }))
    turn.finish(0, '')
    assert.deepEqual(signals, init ? ['first', 'result'] : ['result'])
  }
})

test('Windows profile health checks can skip the Docker runtime entirely', async () => {
  const seen: string[] = []
  const report = await healthCheck(
    false,
    async (bin, args) => {
      seen.push(bin)
      return bin === 'git'
        ? 'git version 2.54.0'
        : args[0] === '--version'
          ? '1.6.6'
          : '--input-format --output-format stream-json\n login'
    },
    () => 'agy',
    { includeDocker: false },
  )
  assert.ok(!seen.includes('docker'))
  assert.deepEqual(
    report.checks.map((c) => c.id),
    ['git', 'agy'],
  )
})
