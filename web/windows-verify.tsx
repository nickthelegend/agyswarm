import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { Profile, State } from '../src/model.js'
import { verificationResult } from '../src/verification.js'
import { call, useAction, useSwarm } from './api.js'
import { Problem, Select, Spinner } from './ui.js'
import './windows-verify.css'

type Result = NonNullable<ReturnType<typeof verificationResult>>

const isReady = (profile: Profile) =>
  !!(
    profile.windowsUser &&
    profile.checkedAt &&
    profile.models.length &&
    !profile.error &&
    profile.remembered
  )

function detail(profile: Profile): string {
  if (isReady(profile)) {
    if (profile.windowsRestored === 'after-restart') return 'Restored after restart'
    if (profile.windowsRestored === 'startup') return 'Restored when AgySwarm opened'
    return ''
  }
  if (profile.error) return profile.error
  if (!profile.windowsUser) return 'Finish setting up this profile.'
  if (!profile.checkedAt || !profile.models.length) return 'Connect this profile to continue.'
  return 'Sign in again and save the account.'
}

function seconds(ms: number): string {
  if (ms < 1000) return 'less than a second'
  const value = Math.round(ms / 100) / 10
  return value === 1 ? '1 second' : value + ' seconds'
}

function outcome(result: Result): string {
  switch (result.status) {
    case 'pending':
      return 'Waiting for both replies'
    case 'parallel':
      return 'CLI sessions overlapped' + (result.overlapMs ? ' for ' + seconds(result.overlapMs) : '')
    case 'sequential':
      return 'Both replied without overlap'
    case 'failed':
      return 'Test failed'
    case 'unconfirmed':
      return 'Both replied, but timing is unconfirmed'
    case 'unexpected':
      return 'A reply was not exactly READY'
  }
}

const hasEmail = (profile: Profile) =>
  profile.windowsIdentity === 'reported' || profile.windowsIdentity === 'matched'

function accountEvidence(accounts: NonNullable<State['windowsCheck']>['accounts']): string {
  switch (accounts) {
    case 'reported':
      return 'The CLI reported two different email addresses at the time.'
    case 'matched':
      return 'Both CLI addresses matched the previous account checks.'
    case 'manual':
      return 'You confirmed two different accounts. The CLI did not identify both.'
    default:
      return 'Account identities were not verified.'
  }
}

export function WindowsVerify() {
  const { state } = useSwarm()
  if (!state || state.demo) return null
  const profiles = state.profiles.filter((profile) => profile.runner === 'windows')
  return profiles.length < 2 ? null : <Verify state={state} profiles={profiles} />
}

function Verify({ state, profiles }: { state: State; profiles: Profile[] }) {
  // Undefined until someone chooses, so the defaults follow readiness.
  const [picked, setPicked] = useState<string[]>()
  const [projectId, setProjectId] = useState('')
  // The pair and sign-in checks the person confirmed. Any change voids it.
  const [consent, setConsent] = useState('')
  const { busy, error, run } = useAction()
  const id = useId()

  const ready = profiles.filter(isReady)
  const chosen = picked ? ready.filter((profile) => picked.includes(profile.id)) : ready.slice(0, 2)
  const ids = chosen.map((profile) => profile.id)
  const choosing = profiles.length > 2
  const project = state.projects.find((item) => item.id === projectId) ?? state.projects[0]
  const result = verificationResult(state)
  const pending = result?.status === 'pending'
  const paused = chosen.find((profile) => profile.paused)
  const manual = chosen.length === 2 && !chosen.every(hasEmail)
  const consentKey = JSON.stringify(chosen.map((profile) => [profile.id, profile.checkedAt]))
  const confirmed = manual && consent === consentKey
  const waiting = !!busy || pending

  const hint =
    ready.length < 2
      ? 'Two profiles must be ready before you can test.'
      : chosen.length !== 2
        ? 'Choose two profiles to test.'
        : !project
          ? 'Add a project before you test.'
          : state.paused
            ? 'Resume the queue to test.'
            : paused
              ? 'Resume ' + paused.name + ' to test.'
              : state.maxParallel === 1
                ? 'Allow at least two tasks at once to test.'
                : manual && !confirmed && !waiting
                  ? 'Confirm the accounts to test.'
                  : ''
  const disabled = waiting || !!hint
  const estimated =
    result?.afterRestart || ready.some((profile) => profile.windowsRestored === 'after-restart')

  const test = () => {
    if (disabled || !project) return
    const body = {
      project: project.id,
      ids,
      confirmed: true,
      ...(manual ? { accountsConfirmed: true } : {}),
    }
    setConsent('')
    void run('verify', () => call('windows-verify', body))
  }

  return (
    <details className="windows-verify" data-testid="windows-verify">
      <summary>
        <ChevronRight size={17} aria-hidden="true" />
        <span className="health-name">
          <b>Windows profiles</b>
          <span>
            {ready.length}/{profiles.length} connected
          </span>
        </span>
      </summary>
      <div className="windows-verify-body">
        <ul aria-label="Windows profiles">
          {profiles.map((profile) => {
            const ok = isReady(profile)
            const checked = ids.includes(profile.id)
            const note = detail(profile)
            const row = (
              <>
                {choosing && (
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!ok || (!checked && ids.length === 2)}
                    onChange={() => {
                      setConsent('')
                      setPicked(checked ? ids.filter((item) => item !== profile.id) : [...ids, profile.id])
                    }}
                  />
                )}
                <span className="windows-verify-profile">
                  <span className="health-name">
                    <b>{profile.name}</b>
                    <span className={ok && !profile.paused ? undefined : 'windows-verify-attention'}>
                      {ok ? (profile.paused ? 'Paused' : 'Ready') : 'Not ready'}
                    </span>
                  </span>
                  {note && <span className="health-detail">{note}</span>}
                </span>
              </>
            )
            return (
              <li key={profile.id}>
                {choosing ? (
                  <label className="windows-verify-row">{row}</label>
                ) : (
                  <div className="windows-verify-row">{row}</div>
                )}
              </li>
            )
          })}
        </ul>
        {choosing && ids.length === 2 && ready.length > 2 && (
          <p className="health-detail">Clear one choice to pick another profile.</p>
        )}

        {state.projects.length > 1 && project && (
          <div className="windows-verify-project">
            <label htmlFor={id + 'project'}>Project</label>
            <Select
              id={id + 'project'}
              value={project.id}
              onChange={(event) => setProjectId(event.target.value)}
            >
              {state.projects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </div>
        )}

        <div className="windows-verify-copy" id={id + 'about'}>
          {chosen.length === 2 && (
            <p id={id + 'accounts'}>
              {manual
                ? 'The CLI did not report an email address for both profiles.'
                : 'The CLI reports different email addresses for these profiles.'}
            </p>
          )}
          {project && (
            <p>
              Sends two Plan requests in <b>{project.name}</b> with project instructions. Uses quota.
            </p>
          )}
        </div>
        {manual && (
          <label className="windows-verify-row">
            <input
              type="checkbox"
              data-testid="windows-verify-accounts"
              checked={confirmed}
              disabled={waiting}
              aria-describedby={id + 'accounts'}
              onChange={(event) => setConsent(event.target.checked ? consentKey : '')}
            />
            <span>I used two different Google accounts</span>
          </label>
        )}

        <Problem>{error}</Problem>
        <div className="windows-verify-action">
          {/* Stays focusable, so the keyboard keeps its place and can reach the hint. */}
          <button
            type="button"
            className="button"
            data-testid="windows-verify-test"
            aria-disabled={disabled}
            aria-describedby={id + 'about' + (hint ? ' ' + id + 'hint' : '')}
            onClick={test}
          >
            {waiting && <Spinner />}
            Test parallel replies
          </button>
          {hint && (
            <p className="health-detail" id={id + 'hint'}>
              {hint}
            </p>
          )}
        </div>

        <div className="windows-verify-result" role="status">
          {result && (
            <>
              <p className="health-name">
                <b>{outcome(result)}</b>
                <span>{pending ? 'In progress' : 'Latest test'}</span>
              </p>
              <p className="health-detail">
                {result.names.join(' and ')} in {result.project}
                {', '}
                <time dateTime={new Date(result.at).toISOString()}>
                  {new Date(result.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                </time>
              </p>
              <p className="health-detail">{accountEvidence(state.windowsCheck?.accounts)}</p>
              {result.afterRestart && <p className="health-detail">Restored after restart</p>}
              {!pending && <p className="health-detail">This is a past result. Test again to check now.</p>}
            </>
          )}
        </div>
        {estimated && <p className="health-detail">Restarts are estimated from system uptime.</p>}
      </div>
    </details>
  )
}
