import { createHash } from 'node:crypto'
import type { Profile, State } from './model.js'

// Successful agy login --status is sufficient for auth, but its text is
// optional and version-dependent. Accept only an unambiguous account line.
// Never pick an email from a URL, arbitrary diagnostic or a model response.
export function reportedAddress(status: string): string | undefined {
  const addresses = new Set<string>()
  const lines = status.trim().split(/\r?\n/)
  for (const line of lines) {
    if (!line.includes('@')) continue
    const label =
      /^(?:(?:currently\s+)?(?:signed in|logged in|authenticated) as|(?:google )?(?:account|e-?mail)(?: address)?)\s*:?\s+/i
    const value = line.trim().replace(label, '')
    if (lines.length > 1 && value === line.trim()) return
    const email = value.startsWith('<') && value.endsWith('>') ? value.slice(1, -1) : value
    if (email.length > 254 || !/^[a-z0-9_+.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)) return
    let [local, domain] = email.toLowerCase().split('@')
    if (local.includes('..') || local.startsWith('.') || local.endsWith('.')) return
    // Do not apply Gmail's dot convention to Workspace or other domains.
    if (domain === 'gmail.com' || domain === 'googlemail.com') {
      local = local.split('+')[0].replaceAll('.', '')
      domain = 'gmail.com'
    }
    if (!local) return
    addresses.add(local + '@' + domain)
  }
  return addresses.size === 1 ? [...addresses][0] : undefined
}

// Persist only a per-profile comparison value. This is account continuity
// evidence, never authentication. The CLI alone owns Google credentials.
function accountTag(p: Profile, address: string) {
  return createHash('sha256')
    .update(JSON.stringify([p.id, p.windowsUser, address]))
    .digest('hex')
}

export function bindWindowsAccount(state: State, p: Profile, address?: string) {
  if (!address) {
    p.windowsIdentity = 'unavailable'
    return
  }
  const tags = (state.windowsAccountTags ??= {})
  const tag = accountTag(p, address)
  if (tags[p.id] && tags[p.id] !== tag)
    throw Error('Google reported a different account for this worker. Sign out before switching accounts.')
  const duplicate = state.profiles.some(
    (other) =>
      other !== p &&
      other.runner === 'windows' &&
      other.windowsUser &&
      other.remembered &&
      tags[other.id] === accountTag(other, address),
  )
  if (duplicate)
    throw Error(
      'This Google account belongs to another worker. Sign out here and choose a different account.',
    )
  p.windowsIdentity = tags[p.id] ? 'matched' : 'reported'
  tags[p.id] = tag
}

export function forgetWindowsAccount(state: State, p: Profile) {
  if (state.windowsAccountTags) delete state.windowsAccountTags[p.id]
  delete p.lastWindowsReadyAt
  delete p.windowsIdentity
  delete p.remembered
}
