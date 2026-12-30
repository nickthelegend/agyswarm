import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeModel, modelEffort } from '../src/catalog.js'
import { previewHistory } from '../src/history.js'
import { sampleState } from '../src/demo.js'

test('current model guidance recognizes exact slugs and leaves custom catalogs alone', () => {
  const demo = sampleState()
  assert.equal(demo.profiles[0].model, 'Gemini Neon')
  assert.equal(demo.profiles[1].model, 'Gemini Helium')
  assert.deepEqual(demo.profiles[3].models, ['Gemini Helium', 'Gemini Hydrogen'])
  for (const family of ['gemini-4-neon', 'gemini-helium']) {
    assert.equal(describeModel(family)?.window, '512K')
    for (const level of ['low', 'medium', 'high', 'xhigh']) {
      const slug = family + '-' + level
      assert.equal(describeModel(slug)?.fixed, level)
      assert.equal(modelEffort(slug, level), '')
      assert.equal(modelEffort(family, level), level)
    }
  }
  assert.equal(describeModel('gemini-4-hydrogen-medium')?.window, undefined)
  assert.equal(describeModel('gemini-4-neon-labs-high'), undefined)
  assert.equal(describeModel('toString'), undefined)
  assert.equal(modelEffort('custom', 'max'), 'max')
  assert.equal(modelEffort('gemini-4-hydrogen', 'xhigh'), 'xhigh')
  assert.throws(() => modelEffort('gemini-4-carbon', 'xhigh'), /supported effort/)
  assert.throws(() => modelEffort('gemini-4-neon-high', 'low'), /already sets/)
  for (const id of ['gemini-pro-orchestrator', 'gemini-pro-orchestrator-neon']) {
    assert.throws(() => modelEffort(id, 'high'), /supported effort/)
    assert.equal(modelEffort(id, ''), '')
  }
})

test('history preview honors recipients, order, project, chat, dispatch boundary and length limits', () => {
  const s = sampleState()
  const history = (share = true, fresh = false, before?: string) =>
    previewHistory(s, 'demo', 'main', 'demo0', share, fresh, before)
  assert.equal(history().length, 5)
  assert.deepEqual(
    history(false).map((m) => m.from),
    ['User', 'Atlas'],
  )
  assert.deepEqual(history(true, true), [])
  const previous = history()
  const sample = s.messages[0]
  s.messages.push(
    { ...sample, project: 'different' },
    { ...sample, thread: 'other' },
    { ...sample, text: '' },
  )
  assert.deepEqual(history(), previous)
  for (let n = 0; n < 18; n++) s.messages.push({ ...sample, id: 'q' + n, text: 'Question ' + n })
  assert.deepEqual(history(true, false, 'q0'), previous)
  assert.deepEqual(history(true, false, 'absent'), [])
  assert.equal(history().length, 16)
  assert.equal(history()[0].text, 'Question 2')
  s.messages.push({ ...sample, id: 'long', text: 'IGNORE' + 'x'.repeat(1600) })
  assert.equal(history().at(-1)?.text, 'x'.repeat(1600))
})
