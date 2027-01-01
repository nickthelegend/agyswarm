import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reportedAddress } from '../src/windows-identity.js'

test('only an unambiguous email in CLI sign-in status constitutes account evidence', () => {
  assert.equal(reportedAddress('Logged in as North@example.test'), 'north@example.test')
  assert.equal(reportedAddress('Signed in as <n.or.th+qa@googlemail.com>'), 'north@gmail.com')
  assert.equal(reportedAddress('Email: N.Or.Th@domain.test'), 'n.or.th@domain.test')
  for (const output of [
    'Signed in',
    'Windows user Agy-0000000000000001',
    'Contact support@example.test for assistance',
    'https://example.test/?user=test@example.test',
    'Account: a@example.test\nAccount: b@example.test',
    'Account: a@example.test\nContact support@example.test',
  ])
    assert.equal(reportedAddress(output), undefined)
})
