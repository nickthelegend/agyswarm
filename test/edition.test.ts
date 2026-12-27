import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readEdition } from '../src/edition.js'
import { guestConfig, bundleCommand, guestFlags } from '../src/bundle-vm.js'

test('installation metadata selects a Windows edition, with a neutral default for unmarked packages', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'edition test '))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'package.json')
  const url = pathToFileURL(file)
  for (const edition of [undefined, 'standalone', 'wsl', 'docker']) {
    await writeFile(file, JSON.stringify({ agyswarmEdition: edition }))
    assert.equal(readEdition(url), edition)
  }
  await writeFile(file, JSON.stringify({ agyswarmEdition: 'unknown' }))
  assert.throws(() => readEdition(url), /Reinstall/)
})

test('Standalone VM provisioning uses an SSH public key only and disables remote password login', () => {
  const key = 'ssh-ed25519 ' + 'Z'.repeat(68)
  const spec = JSON.parse(guestConfig(key).replace('#cloud-config\n', ''))
  assert.equal(spec.ssh_pwauth, false)
  assert.equal(spec.disable_root, true)
  assert.deepEqual(spec.users, [
    { name: 'swarm', lock_passwd: true, shell: '/bin/bash', ssh_authorized_keys: [key] },
  ])
  assert.match(spec.write_files[0].content, /gnome-keyring/)
  assert.match(spec.bootcmd[0][2], /AGYSWARM_READY/)
  assert.throws(() => guestConfig(''), /Invalid/)
  assert.throws(() => guestConfig(key + '\nfoo'), /Invalid/)
  assert.throws(() => bundleCommand('echo done', []), /Open the Standalone/)
  assert.deepEqual(guestFlags(["a'b", 'a b', '']), ["'a'\\''b'", "'a b'", "''"])
})
