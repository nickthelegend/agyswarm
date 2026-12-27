import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  FileCode2,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import type { Profile, Project, State } from '../src/model.js'
import { call, useAction } from './api.js'
import { Dialog, Problem, Select, Spinner } from './ui.js'
import './extensions.css'

const MAX = 5
/** Rows drawn at once. Searching narrows the rest. */
const SHOWN = 100

type Skill = { name: string; description: string; source: string }
type Server = { name: string; enabled: boolean }
type Catalog = { skills: Skill[]; servers: Server[]; warning?: string }
type Tab = 'files' | 'skills' | 'mcp'
type Change = (names: string[]) => void
type Props = {
  state: State
  project: Project
  agents: string[]
  skills: string[]
  files: string[]
  onSkills: Change
  onFiles: Change
}

const tabs: [Tab, string][] = [
  ['files', 'Files'],
  ['skills', 'Skills'],
  ['mcp', 'MCP'],
]

const toggled = (list: string[], name: string) =>
  list.includes(name) ? list.filter((item) => item !== name) : list.length < MAX ? [...list, name] : list

const splitPath = (path: string): [name: string, folder: string] => {
  const cut = path.lastIndexOf('/')
  return [path.slice(cut + 1), path.slice(0, Math.max(cut, 0))]
}

/** Loads while mounted. Late answers to an older question are dropped. */
function useRequest<T>(action: string, body: object, delay = 0) {
  const key = JSON.stringify(body)
  const [round, setRound] = useState(0)
  const [result, setResult] = useState<{ key: string; round: number; data?: T; error?: string }>()
  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      call<T>(action, JSON.parse(key) as object).then(
        (data) => {
          if (current) setResult({ key, round, data })
        },
        (cause: unknown) => {
          const error = cause instanceof Error ? cause.message : 'That didn’t work. Try again.'
          if (current) setResult({ key, round, error })
        },
      )
    }, delay)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [action, key, round, delay])
  return {
    data: result?.data,
    error: result?.error,
    /** False when the data answers a previous question. */
    matches: result?.key === key,
    loading: result?.key !== key || result.round !== round,
    refresh: () => setRound((value) => value + 1),
  }
}

export function Extensions(props: Props) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('files')
  const count = props.files.length + props.skills.length
  return (
    <>
      <button
        type="button"
        className={'ext-trigger' + (count ? ' active' : '')}
        aria-haspopup="dialog"
        aria-label={count ? `Tools, ${count} selected` : 'Tools'}
        onClick={() => setOpen(true)}
      >
        <Paperclip size={15} aria-hidden="true" />
        Tools
        {count > 0 && <span className="ext-count">{count}</span>}
      </button>
      {open &&
        createPortal(
          <Dialog title="Tools" onClose={() => setOpen(false)}>
            <Picker {...props} tab={tab} onTab={setTab} onDone={() => setOpen(false)} />
          </Dialog>,
          document.body,
        )}
    </>
  )
}

function Picker(props: Props & { tab: Tab; onTab: (tab: Tab) => void; onDone: () => void }) {
  const { state, project, agents, skills, files, onSkills, onFiles, tab, onTab, onDone } = props
  const id = useId()
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState('')
  const accounts = state.profiles.filter((profile) => agents.includes(profile.id))
  const account = accounts.find((profile) => profile.id === chosen) ?? accounts[0]
  const counts = { files: files.length, skills: skills.length, mcp: 0 }

  const moveTab = (event: KeyboardEvent<HTMLElement>) => {
    const at = tabs.findIndex(([name]) => name === tab)
    const keys: Partial<Record<string, number>> = {
      ArrowRight: (at + 1) % tabs.length,
      ArrowLeft: (at + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }
    const next = keys[event.key]
    if (next === undefined) return
    event.preventDefault()
    onTab(tabs[next][0])
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus()
  }

  return (
    // React bubbles events out of portals, so the composer would hear these keys.
    <div className="ext" onKeyDown={(event) => event.stopPropagation()}>
      <div className="segments" role="tablist" aria-label="Tools" onKeyDown={moveTab}>
        {tabs.map(([name, label]) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`${id}-${name}`}
            aria-selected={tab === name}
            aria-controls={`${id}-panel`}
            tabIndex={tab === name ? 0 : -1}
            onClick={() => onTab(name)}
          >
            {label}
            {counts[name] > 0 && <span className="ext-count">{counts[name]}</span>}
          </button>
        ))}
      </div>
      <div
        className="ext-panel"
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-${tab}`}
        onKeyDown={moveRow}
      >
        {tab === 'files' ? (
          <Files project={project} files={files} query={query} onQuery={setQuery} onFiles={onFiles} />
        ) : account ? (
          <Account
            project={project}
            accounts={accounts}
            account={account}
            onAccount={setChosen}
            tab={tab}
            skills={skills}
            onSkills={onSkills}
          />
        ) : (
          <p className="ext-empty">Choose who should reply first.</p>
        )}
      </div>
      <Tray
        accounts={accounts}
        files={files}
        skills={skills}
        onFiles={onFiles}
        onSkills={onSkills}
        onDone={onDone}
      />
    </div>
  )
}

/** Up and down walk the results, and back up into the search field. */
function moveRow(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement) return
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('.ext-row:not(:disabled)'))
  if (!rows.length) return
  event.preventDefault()
  const at = rows.findIndex((row) => row === document.activeElement)
  if (event.key === 'ArrowDown') rows[Math.min(at + 1, rows.length - 1)]?.focus()
  else if (at > 0) rows[at - 1]?.focus()
  else event.currentTarget.querySelector<HTMLElement>('.ext-search input')?.focus()
}

function SearchField(props: {
  label: string
  value: string
  autoFocus?: boolean
  onChange: (value: string) => void
}) {
  const { label, value, autoFocus, onChange } = props
  return (
    <div className="ext-search">
      <Search size={15} aria-hidden="true" />
      <input
        className="input"
        aria-label={label}
        placeholder={label}
        maxLength={200}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        data-autofocus={autoFocus ? '' : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

function Refresh({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={'icon-button' + (loading ? ' busy' : '')}
      aria-label="Refresh"
      aria-busy={loading}
      onClick={() => !loading && onClick()}
    >
      <RefreshCw size={16} />
    </button>
  )
}

function Loading({ children }: { children: ReactNode }) {
  return (
    <p className="ext-empty" role="status">
      <Spinner />
      {children}
    </p>
  )
}

function Failed({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="ext-failed">
      <Problem>{error}</Problem>
      <button type="button" className="button" onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

function Row(props: {
  checked: boolean
  full: boolean
  label?: string
  title?: string
  onToggle: () => void
  children: ReactNode
}) {
  const { checked, full, label, title, onToggle, children } = props
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        className="ext-row"
        aria-checked={checked}
        aria-label={label}
        title={title}
        disabled={full && !checked}
        onClick={onToggle}
      >
        <span className="ext-box" aria-hidden="true">
          {checked && <Check size={13} strokeWidth={3} />}
        </span>
        {children}
      </button>
    </li>
  )
}

function Hint({ count, children }: { count: number; children: ReactNode }) {
  return (
    <p className="ext-hint">
      <span>{children}</span>
      <span role="status">
        {count} of {MAX}
      </span>
    </p>
  )
}

function Files(props: {
  project: Project
  files: string[]
  query: string
  onQuery: (query: string) => void
  onFiles: Change
}) {
  const { project, files, query, onQuery, onFiles } = props
  const search = query.trim()
  const { data, error, loading, refresh } = useRequest<string[]>(
    'files',
    { project: project.id, query: search },
    search ? 200 : 0,
  )
  // Opening a sheet on a phone shouldn't throw the keyboard over it.
  const [focusSearch] = useState(() => matchMedia('(pointer: fine)').matches)
  return (
    <>
      <div className="ext-bar">
        <SearchField label="Search files" value={query} autoFocus={focusSearch} onChange={onQuery} />
        <Refresh loading={loading} onClick={refresh} />
      </div>
      <Hint count={files.length}>Committed version, 16 KiB each</Hint>
      <div className="ext-scroll" aria-busy={loading}>
        {error && !loading ? (
          <Failed error={error} onRetry={refresh} />
        ) : !data ? (
          <Loading>Finding files</Loading>
        ) : data.length ? (
          <>
            <ul className={loading ? 'ext-stale' : undefined}>
              {data.slice(0, SHOWN).map((path) => {
                const [name, folder] = splitPath(path)
                return (
                  <Row
                    key={path}
                    checked={files.includes(path)}
                    full={files.length >= MAX}
                    label={path}
                    title={path}
                    onToggle={() => onFiles(toggled(files, path))}
                  >
                    <span className="ext-path mono">
                      <b>{name}</b>
                      <span>{folder}</span>
                    </span>
                  </Row>
                )
              })}
            </ul>
            {data.length > SHOWN && <p className="ext-more">Search to see more files.</p>}
          </>
        ) : loading ? (
          <Loading>Finding files</Loading>
        ) : (
          <p className="ext-empty">{search ? `No files match “${search}”.` : 'No committed files yet.'}</p>
        )}
      </div>
    </>
  )
}

function Account(props: {
  project: Project
  accounts: Profile[]
  account: Profile
  onAccount: (id: string) => void
  tab: Tab
  skills: string[]
  onSkills: Change
}) {
  const { project, accounts, account, onAccount, tab, skills, onSkills } = props
  const { data, error, matches, loading, refresh } = useRequest<Catalog>('extensions', {
    project: project.id,
    id: account.id,
  })
  return (
    <>
      <div className="ext-bar">
        <Select aria-label="Account" value={account.id} onChange={(event) => onAccount(event.target.value)}>
          {accounts.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </Select>
        <Refresh loading={loading} onClick={refresh} />
      </div>
      {matches && data?.warning && (
        <p className="ext-warning">
          <TriangleAlert size={15} aria-hidden="true" />
          <span>{data.warning}</span>
        </p>
      )}
      {matches && error && !loading ? (
        <Failed error={error} onRetry={refresh} />
      ) : !matches || !data ? (
        <Loading>Checking {account.name}</Loading>
      ) : tab === 'skills' ? (
        <Skills key={account.id} account={account} items={data.skills} skills={skills} onSkills={onSkills} />
      ) : (
        <Servers
          key={account.id}
          project={project}
          account={account}
          servers={data.servers}
          loading={loading}
          onChanged={refresh}
        />
      )}
    </>
  )
}

function Skills(props: { account: Profile; items: Skill[]; skills: string[]; onSkills: Change }) {
  const { account, items, skills, onSkills } = props
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const found = items.filter((skill) => (skill.name + ' ' + skill.description).toLowerCase().includes(search))
  if (!items.length) return <p className="ext-empty">{account.name} has no skills installed.</p>
  return (
    <>
      {items.length > 8 && <SearchField label="Search skills" value={query} onChange={setQuery} />}
      <Hint count={skills.length}>For every recipient with it installed</Hint>
      <div className="ext-scroll">
        {found.length ? (
          <ul>
            {found.map((skill, index) => (
              <Row
                key={`${skill.source}:${skill.name}:${index}`}
                checked={skills.includes(skill.name)}
                full={skills.length >= MAX}
                title={skill.description || undefined}
                onToggle={() => onSkills(toggled(skills, skill.name))}
              >
                <span className="ext-skill">
                  <span>
                    <b>{skill.name}</b>
                    <small>{skill.source}</small>
                  </span>
                  {skill.description && <small>{skill.description}</small>}
                </span>
              </Row>
            ))}
          </ul>
        ) : (
          <p className="ext-empty">No skills match “{query.trim()}”.</p>
        )}
      </div>
    </>
  )
}

function Servers(props: {
  project: Project
  account: Profile
  servers: Server[]
  loading: boolean
  onChanged: () => void
}) {
  const { project, account, servers, loading, onChanged } = props
  // Undefined until first used, so focus only returns to the button after a visit.
  const [adding, setAdding] = useState<boolean>()
  const [removing, setRemoving] = useState('')
  const [touched, setTouched] = useState('')
  const addButton = useRef<HTMLButtonElement>(null)
  const { busy, error, run } = useAction()
  const waiting = !!busy || loading

  // Controls stay focusable while busy, so the keyboard keeps its place.
  const change = (op: 'enable' | 'disable' | 'remove', name: string) => {
    if (waiting) return
    setTouched(name)
    void run(op, async () => {
      await call('mcp', { project: project.id, id: account.id, op, name })
      if (op === 'remove') {
        setRemoving('')
        addButton.current?.focus()
      }
      onChanged()
    })
  }

  if (adding)
    return (
      <AddServer
        project={project}
        account={account}
        servers={servers}
        onCancel={() => setAdding(false)}
        onAdded={() => {
          setAdding(false)
          onChanged()
        }}
      />
    )
  return (
    <>
      <Problem>{error}</Problem>
      <div className="ext-scroll">
        {servers.length ? (
          <ul>
            {servers.map((server) => (
              <li key={server.name} className="ext-server">
                <div>
                  <b title={server.name}>{server.name}</b>
                  {waiting && touched === server.name && <Spinner />}
                  <button
                    type="button"
                    role="switch"
                    className="ext-switch"
                    aria-checked={server.enabled}
                    aria-disabled={waiting}
                    aria-label={server.name}
                    onClick={() => change(server.enabled ? 'disable' : 'enable', server.name)}
                  >
                    <i />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    data-remove=""
                    aria-label={'Remove ' + server.name}
                    aria-expanded={removing === server.name}
                    onClick={() => setRemoving(removing === server.name ? '' : server.name)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                {removing === server.name && (
                  <div className="ext-confirm" role="group" aria-label={'Remove ' + server.name}>
                    <p>Remove from {account.name}?</p>
                    <button
                      type="button"
                      className="button"
                      autoFocus
                      onClick={(event) => {
                        event.currentTarget
                          .closest('li')
                          ?.querySelector<HTMLElement>('[data-remove]')
                          ?.focus()
                        setRemoving('')
                      }}
                    >
                      Keep
                    </button>
                    <button
                      type="button"
                      className="button bad"
                      aria-disabled={waiting}
                      onClick={() => change('remove', server.name)}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="ext-empty">{account.name} has no MCP servers.</p>
        )}
      </div>
      <button
        ref={addButton}
        type="button"
        className="button ext-add"
        autoFocus={adding === false}
        onClick={() => setAdding(true)}
      >
        <Plus size={16} aria-hidden="true" />
        Add server
      </button>
    </>
  )
}

function checkedUrl(value: string): string {
  const text = value.trim()
  if (!text) throw new Error('Enter the server’s HTTPS address.')
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error('Enter a full address, starting with https://.')
  }
  if (url.protocol !== 'https:') throw new Error('The address must start with https://.')
  if (url.username || url.password) throw new Error('Remove the username and password from the address.')
  if (/[?#]/.test(text)) throw new Error('Remove everything from the ? or # in the address.')
  return url.href
}

function checkedCommand(value: string): string {
  const command = value.trim()
  if (!command) throw new Error('Enter the program to run.')
  // Paths may contain spaces. A bare name with a space is a whole command line.
  if (/\s/.test(command) && !/[\\/]/.test(command.split(/\s/)[0]))
    throw new Error('Enter only the program. Put each argument on its own line below.')
  return command
}

function AddServer(props: {
  project: Project
  account: Profile
  servers: Server[]
  onCancel: () => void
  onAdded: () => void
}) {
  const { project, account, servers, onCancel, onAdded } = props
  const id = useId()
  const [kind, setKind] = useState<'url' | 'command'>('url')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  const { busy, error, run } = useAction()
  const replaces = servers.some((server) => server.name === name.trim())

  const add = () =>
    void run('add', async () => {
      if (!name.trim()) throw new Error('Name the server.')
      const target =
        kind === 'url'
          ? { url: checkedUrl(url) }
          : { command: checkedCommand(command), args: args.split(/\r?\n/).filter((line) => line.trim()) }
      await call('mcp', { project: project.id, id: account.id, op: 'add', name: name.trim(), ...target })
      onAdded()
    })

  return (
    // Not a form: this dialog belongs to the composer's form.
    <div
      className="ext-form"
      role="group"
      aria-label="Add server"
      onKeyDown={(event) => {
        if (
          event.key !== 'Enter' ||
          event.nativeEvent.isComposing ||
          !(event.target instanceof HTMLInputElement)
        )
          return
        event.preventDefault()
        add()
      }}
    >
      <div className="ext-fields">
        <div className="segments" role="group" aria-label="Connection">
          <button type="button" aria-pressed={kind === 'url'} onClick={() => setKind('url')}>
            HTTPS
          </button>
          <button type="button" aria-pressed={kind === 'command'} onClick={() => setKind('command')}>
            Local command
          </button>
        </div>
        <div className="field">
          <label htmlFor={id + '-name'}>Name</label>
          <input
            id={id + '-name'}
            className="input"
            maxLength={120}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {kind === 'url' ? (
          <div className="field">
            <label htmlFor={id + '-url'}>Address</label>
            <input
              id={id + '-url'}
              className="input mono"
              inputMode="url"
              placeholder="https://"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-describedby={id + '-note'}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </div>
        ) : (
          <>
            <div className="field">
              <label htmlFor={id + '-command'}>Program</label>
              <input
                id={id + '-command'}
                className="input mono"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                aria-describedby={id + '-note'}
                value={command}
                onChange={(event) => setCommand(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor={id + '-args'}>
                Arguments <span>one per line</span>
              </label>
              <textarea
                id={id + '-args'}
                className="input mono"
                rows={3}
                autoCapitalize="off"
                spellCheck={false}
                value={args}
                onChange={(event) => setArgs(event.target.value)}
              />
            </div>
          </>
        )}
        <p className="quiet" id={id + '-note'}>
          {kind === 'url' ? 'Only add servers you trust.' : 'This runs code. Only add commands you trust.'}{' '}
          Leave out keys and tokens.
        </p>
      </div>
      {replaces && (
        <p className="warn" role="status">
          This replaces the current “{name.trim()}”.
        </p>
      )}
      <Problem>{error}</Problem>
      <div className="actions">
        <button type="button" className="button primary" disabled={!!busy} onClick={add}>
          {busy && <Spinner />}
          {replaces ? 'Replace server' : 'Add server'}
        </button>
        <button type="button" className="button" disabled={!!busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function Tray(props: {
  accounts: Profile[]
  files: string[]
  skills: string[]
  onFiles: Change
  onSkills: Change
  onDone: () => void
}) {
  const { accounts, files, skills, onFiles, onSkills, onDone } = props
  const done = useRef<HTMLButtonElement>(null)
  const names = accounts.map((profile) => profile.name)
  const chosen = [
    ...files.map((name) => ({ name, label: splitPath(name)[0], file: true })),
    ...skills.map((name) => ({ name, label: name, file: false })),
  ]
  return (
    <footer className="ext-tray">
      {chosen.length > 0 && (
        <div className="ext-chips" role="group" aria-label="Selected">
          {chosen.map(({ name, label, file }) => {
            const Icon = file ? FileCode2 : Sparkles
            return (
              <button
                key={(file ? 'file:' : 'skill:') + name}
                type="button"
                title={name}
                aria-label={`Remove ${file ? 'file' : 'skill'} ${name}`}
                onClick={(event) => {
                  // This chip is about to go. Hand focus to a neighbour first.
                  const chip = event.currentTarget
                  const next = chip.nextElementSibling ?? chip.previousElementSibling ?? done.current
                  if (next instanceof HTMLElement) next.focus()
                  if (file) onFiles(files.filter((item) => item !== name))
                  else onSkills(skills.filter((item) => item !== name))
                }}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{label}</span>
                <X size={14} aria-hidden="true" />
              </button>
            )
          })}
        </div>
      )}
      <div className="ext-done">
        <p title={names.join(', ')}>
          {chosen.length > 0 &&
            (names.length
              ? 'Shared with ' + (names.length > 2 ? `${names.length} accounts` : names.join(' and '))
              : 'No recipients yet')}
        </p>
        <button ref={done} type="button" className="button primary" onClick={onDone}>
          Done
        </button>
      </div>
    </footer>
  )
}
