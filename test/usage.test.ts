import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sampleState } from '../src/demo.js'
import { usageReport } from '../src/usage.js'
import type { Turn } from '../src/model.js'

test('report covers live and completed turns but not the waiting queue', () => {
  const s = sampleState()
  const report = usageReport(s, s.projects[0].id, 'all')
  assert.equal(report.turns, 7)
  assert.equal(report.reported, 7)
  assert.equal(report.usage.total, 87413)
  assert.deepEqual(
    report.workers.map((w) => w.name),
    ['Echo', 'Atlas', 'Orbit', 'Nova'],
  )
  assert.equal(report.models[0].usage.total, 35054)
  assert.deepEqual(
    report.models.map((r) => r.name),
    ['Gemini Carbon', 'Gemini Neon', 'Gemini Hydrogen', 'Gemini Helium'],
  )
  assert.equal(
    report.workers.reduce((total, w) => total + w.usage.total!, 0),
    report.usage.total,
  )
  assert.equal(usageReport(s, 'other', 'all').turns, 0)
})

test('filter by project and exact rolling start time, including retries and missing data', () => {
  const s = sampleState()
  const now = Date.now()
  const day = 86400000
  const turn: Turn = { prompt: 'test', text: '', model: '', startedAt: now }
  const task = s.tasks[0]
  task.turns = [
    { ...turn, startedAt: now - day, usage: { input: 8, output: 2, cached: 4, reasoning: 1 } },
    { ...turn, usage: { input: 3 }, error: 'failed' },
    { ...turn, startedAt: now - day - 1, usage: { total: 0, input: 2, output: 10 } },
    { ...turn, startedAt: now - 7 * day, model: 'previous', usage: { total: 17 } },
    { ...turn, startedAt: now - 7 * day - 1, model: 'previous', usage: { total: 40 } },
    { ...turn, startedAt: undefined, usage: { total: 1000 } },
    { ...turn, startedAt: now + 1, usage: { total: 1000 } },
  ]
  s.tasks = [task, { ...task, id: 'other', project: 'other', turns: [{ ...turn, usage: { total: 123 } }] }]
  const daily = usageReport(s, task.project, '24h', now)
  assert.equal(daily.turns, 2)
  assert.equal(daily.reported, 1)
  assert.deepEqual(daily.usage, { input: 11, output: 2, total: 10, cached: 4, reasoning: 1 })
  assert.equal(daily.models[0].name, 'CLI default')
  const week = usageReport(s, task.project, '7d', now)
  assert.equal(week.usage.total, 27)
  assert.equal(week.reported, 3)
  assert.equal(week.models[0].name, 'previous')
  assert.equal(usageReport(s, undefined, 'all', now).usage.total, 190)
  assert.equal(usageReport(s, undefined, '24h', now).csv.trim().split('\r\n').length, 3)
})

test('CSV groups turns and quotes names safely, without prompts, paths or made-up totals', () => {
  const s = sampleState()
  const task = s.tasks[0]
  const turn = { ...task.turns[0], model: '  -3+4', prompt: 'private' }
  s.projects[0].name = '  =1+1'
  s.profiles[0].name = '\t@A,"B"\nC'
  s.tasks = [task]
  task.turns = [
    { ...turn, usage: { total: -1, input: 1.5, output: NaN, reasoning: Infinity } },
    { ...turn, usage: { cached: 0 } },
    { ...turn, model: '+10', usage: { total: 0 } },
  ]
  const report = usageReport(s, undefined, 'all')
  assert.equal(report.reported, 1)
  assert.equal(report.models[0].usage.total, 0)
  assert.equal(report.models[1].usage.total, undefined)
  assert.deepEqual(report.csv.split('\r\n').slice(1), [
    `"'  =1+1","' @A,""B"" C","'  -3+4",2,0,,,0,,`,
    `"'  =1+1","' @A,""B"" C","'+10",1,1,,,,,0`,
    '',
  ])
})
