import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createConnection } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { LoginLinks, publishLink, isNotificationPipe } from '../src/links.js'

const sample = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test&state=example'
async function until(predicate: () => boolean) {
  for (let i = 0; i < 100 && !predicate(); i++) await delay(15)
  assert.ok(predicate())
}
test('a terminal delivers one temporary authorization link to its own worker and clears it on completion', async (t) => {
  const links = new LoginLinks()
  t.after(() => links.close())
  const a = await links.start('a'),
    b = await links.start('b')
  assert.notEqual(a, b)
  assert.deepEqual(links.status('a'), { waiting: true })
  publishLink(a, sample)
  await until(() => links.status('a').url === sample)
  assert.equal(links.status('b').url, undefined)
  publishLink(b, 'unsupported')
  await until(() => !links.status('b').waiting)
  assert.match(links.status('b').error!, /Update agy/)
  publishLink(a, 'complete')
  await until(() => !links.status('a').waiting)
  assert.equal(links.status('a').url, undefined)
  assert.ok(!JSON.stringify(links.status('a')).includes('example'))
})
test('the receiver independently rejects unrelated and callback URLs and clears abandoned sessions', async (t) => {
  const links = new LoginLinks()
  t.after(() => links.close())
  const pipe = await links.start('worker')
  for (const message of ['https://example.invalid/auth', sample + '&code=sample']) {
    const socket = createConnection(pipe, () => socket.end(message))
    await once(socket, 'close')
    assert.deepEqual(links.status('worker'), { waiting: true })
  }
  publishLink(pipe, sample)
  await until(() => !!links.status('worker').url)
  await links.start('worker')
  assert.deepEqual(links.status('worker'), { waiting: true })
  links.clear('worker')
  assert.deepEqual(links.status('worker'), { waiting: false })
})

test('the notification target recognizes exact local Windows and POSIX pipe names', () => {
  assert.ok(isNotificationPipe('\\\\.\\pipe\\agyswarm-941ac955-36e1-46ba-b12b-73536a30e725'))
  assert.ok(isNotificationPipe('/tmp/agyswarm-Ab3cd5/login'))
  assert.ok(!isNotificationPipe('\\\\server\\pipe\\agyswarm-941ac955-36e1-46ba-b12b-73536a30e725'))
  assert.ok(!isNotificationPipe('/tmp/agyswarm-abcdef/login/other'))
})
