import assert from 'node:assert/strict'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { localLock, localLockExists } from '../src/local-lock.js'

const windows = process.platform === 'win32'

test('local locks reject relative paths and unsupported platforms', async () => {
  assert.equal(localLockExists('relative profile'), false)
  await assert.rejects(localLock('relative profile', true), /local worker lock/i)
  if (!windows) {
    assert.equal(localLockExists(tmpdir()), false)
    await assert.rejects(localLock(tmpdir(), false), /require Windows/)
  }
})

test(
  'Windows DPAPI preserves one app lock per profile and rejects damaged or misplaced records',
  {
    skip: !windows,
    timeout: 90000,
  },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'AgySwarm DPAPI test '))
    const home = join(root, "worker's test & (one)")
    const other = join(root, 'worker two')
    const copy = join(root, 'worker copy')
    const locks: Buffer[] = []
    t.after(() => {
      for (const lock of locks) lock.fill(0)
      rmSync(root, { recursive: true, force: true })
    })
    const unlock = async (folder: string, create: boolean) => {
      const lock = await localLock(folder, create)
      locks.push(lock)
      assert.ok(Buffer.isBuffer(lock) && lock.length === 64)
      assert.ok(lock.every((b) => (b >= 48 && b <= 57) || (b >= 97 && b <= 102)))
      return lock
    }

    assert.equal(localLockExists(home), false)
    await assert.rejects(localLock(home, false), /local worker lock/)
    assert.equal(localLockExists(home), false)
    const first = await unlock(home, true)
    assert.equal(localLockExists(home), true)
    const files = readdirSync(home)
    assert.equal(files.length, 1)
    const file = join(home, files[0])
    const sealed = readFileSync(file)
    assert.ok(!sealed.includes(first))
    const reopened = await unlock(home, false)
    assert.ok(first.equals(reopened))
    first.fill(0)
    assert.ok(reopened.equals(await unlock(home, true)))
    assert.ok(sealed.equals(readFileSync(file)))
    assert.ok(!reopened.equals(await unlock(other, true)))

    // Copy only the synthetic ciphertext and preserve its checksum. The DPAPI
    // binding must still prevent another profile from opening this record.
    mkdirSync(copy)
    const copied = join(copy, files[0])
    copyFileSync(file, copied)
    await assert.rejects(localLock(copy, true), /local worker lock/)
    assert.ok(sealed.equals(readFileSync(copied)))

    const corrupted = Buffer.from(sealed)
    corrupted[corrupted.length - 1] ^= 1
    for (const contents of [corrupted, sealed.subarray(0, 4), Buffer.alloc(0)]) {
      writeFileSync(file, contents)
      assert.equal(localLockExists(home), true)
      await assert.rejects(localLock(home, true), /local worker lock/)
      assert.ok(contents.equals(readFileSync(file)))
    }
  },
)
