import { uptime } from 'node:os'
import { bindWindowsAccount, forgetWindowsAccount } from './windows-identity.js'
import { readEdition } from './edition.js'
import { canVerify, restoreKind, verificationResult } from './verification.js'
import { previewHistory } from './history.js'
import { modelEffort } from './catalog.js'
import { manageAccount, requireWindowsHelper, userPattern } from './windows.js'
import { healthCheck, installCli, managedPath, nativeStatus } from './runtime.js'
import { fileContext, searchFiles } from './context.js'
import { LoginLinks } from './links.js'
import { browserLogin, privateLogin } from './signin.js'
import { bundleProgress, cancelBundleBoot, closeBundle } from './bundle-vm.js'
import { isIsolated } from './model.js'
import { runtimeFor, hasPrivate, startPrivate, stopPrivate } from './private.js'
import { listExtensions, changeMcp, type McpRequest, type Extensions } from './extensions.js'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { basename, isAbsolute, join } from 'node:path'
import { realpath } from 'node:fs/promises'
import {
  field,
  efforts,
  isParallelLimit,
  proposalFrom,
  validatePlan,
  type Project,
  type State,
  type Task,
  type Worker,
  type Profile,
} from './model.js'
import {
  listModels,
  WindowsCheckUnavailable,
  windowsRuntime,
  privateSignedIn,
  signOutPrivate,
  readQuota,
  runAgy,
  type AgyOptions,
} from './agy.js'
import { dockerStatus, requireLinuxEngine, startDockerDesktop } from './docker-health.js'
import { stopDocker } from './docker.js'
import {
  createClone,
  createWorktree,
  applyWorktree,
  diffWorktree,
  inspectRepo,
  removeWorktree,
  type TurnDiff,
} from './worktrees.js'
import { lock, profileDir, save } from './storage.js'
import { demoModels, sampleDiff, simulate } from './demo.js'
import { loginTerminal, pickFolder } from './platform.js'

const uid = () => randomUUID().replaceAll('-', '').slice(0, 16)
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
type BrowserStatus = {
  restoring?: boolean
  mode: 'browser'
  waiting: boolean
  error?: string
  checked?: boolean
  url?: string
}
function clearSession(p: Profile, error?: string) {
  p.checkedAt = undefined
  delete p.windowsRestored
  delete p.windowsIdentity
  p.models = []
  p.quota = p.quotaError = undefined
  p.error = error
}
// A running turn may emit its CLI conversation ID after a settings edit.
// Invalidate it when the turn settles, including recovery after a crash.
function resetIfStale(t: Task) {
  if (!t.resetConversation) return
  delete t.conversationId
  delete t.resetConversation
}
const last = (t: Task) => t.turns[t.turns.length - 1]
const satisfied = (t: Task) => t.status === 'done' && Boolean(t.commit || t.noChanges)
const inferredTitle = (prompt: string) => prompt.split('\n')[0].slice(0, 90)
function byId<T extends { id: string }>(list: T[], id: unknown): T {
  const found = list.find((p) => p.id === id)
  if (!found) throw new Error('Item no longer exists. Refresh the workspace.')
  return found
}
const model = (v: unknown) => {
  const m = field(v, 'model', 150, true)
  if (m.startsWith('-') || /[\r\n]/.test(m)) throw new Error('Use the model name from agy models.')
  return m
}

export class Engine {
  private active = new Map<string, { controller: AbortController; promise: Promise<void> }>()
  private links = new LoginLinks()
  private browserJobs = new Map<
    string,
    {
      controller: AbortController
      done: Promise<void>
      status: BrowserStatus
    }
  >()
  private demoCatalogs = new Map<string, Extensions>()
  private busy = new Set<string>()
  private installation?: {
    controller: AbortController
    done: Promise<void>
    progress: NonNullable<State['cliInstall']>
  }
  get cliInstall() {
    return this.installation?.progress
  }
  private reviewed = new Map<string, string>()
  private closing = false
  private readonly shutdown = new AbortController()
  private checkingPair = false
  private nativeAtStartup?: Profile
  private timer?: NodeJS.Timeout
  private saveLater() {
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      this.persist()
    }, 350)
  }
  private persist() {
    save(this.root, this.state)
  }
  private update() {
    this.persist()
    this.pump()
  }
  constructor(
    private root: string,
    readonly state: State,
    private run = runAgy,
    private host = { dockerStatus, startDockerDesktop, loginTerminal },
  ) {
    if (state.demo) {
      // Give the initial demo cards time to be inspected, then let them yield
      // to any real interactions in the simulation.
      for (const t of state.tasks.filter((t) => t.status === 'running')) {
        const timer = setTimeout(() => this.finishExample(t), 45000)
        timer.unref()
      }
    } else {
      // A saved check is a reason to query the native CLI once. Clear its
      // old result before the dashboard or task scheduler can observe it.
      this.nativeAtStartup = state.profiles.find(
        (p) => p.runner === 'native' && Number.isFinite(p.checkedAt) && (p.checkedAt ?? 0) > 0,
      )
      if (this.nativeAtStartup) clearSession(this.nativeAtStartup)
      // A saved error describes an earlier run. Docker may be running or the CLI
      // updated since, so ask for a fresh check instead of showing it again.
      for (const p of state.profiles)
        if (p.error || isIsolated(p.runner) || p.runner === 'windows') {
          if (p.runner === 'windows' && p.remembered && !p.error && p.checkedAt)
            p.lastWindowsReadyAt ??= p.checkedAt
          clearSession(p)
        }
      // Never replay a billed turn after a daemon restart.
      for (const t of state.tasks)
        if (t.status === 'running') {
          resetIfStale(t)
          t.status = 'failed'
          last(t).error = 'Interrupted when AgySwarm stopped. Check the checkout before retrying.'
          last(t).endedAt = Date.now()
        }
      if (state.tasks.some((t) => t.status === 'queued')) state.paused = true
      this.persist()
    }
  }
  private hasDependents(t: Task) {
    return this.state.tasks.some((other) => other.dependsOn.includes(t.id))
  }
  private recordResult(t: Task, diff: TurnDiff) {
    t.changes = { added: diff.added, removed: diff.removed, files: diff.files.length }
    t.noChanges = (!t.workers && !t.proposal && !t.planError && diff.unchanged) || undefined
    // A prerequisite needs an explicit decision even when there is no patch.
    t.status = t.noChanges && !this.hasDependents(t) ? 'done' : 'review'
  }
  // Old releases left even a greeting waiting for a merge. Recheck only the
  // selected project's managed checkouts when it is opened or refreshed.
  private async refreshEmptyReviews(project: Project) {
    if (this.state.demo) return
    const root = await realpath(this.root)
    for (const t of this.state.tasks) {
      if (this.closing) return
      const tree = t.tree
      if (
        t.project !== project.id ||
        !tree ||
        tree.root !== project.root ||
        t.status !== 'review' ||
        t.changes?.files !== 0 ||
        t.noChanges ||
        t.workers ||
        t.commit ||
        t.cleanup ||
        t.superseded ||
        this.busy.has(t.id) ||
        !last(t)?.endedAt ||
        last(t).error
      )
        continue
      const owner = /^agyswarm\/([0-9a-f]{16})$/.exec(tree.branch)?.[1]
      if (
        !owner ||
        !/^[0-9a-f]{16}$/.test(t.agent) ||
        tree.dir !== join(profileDir(root, t.agent), 'worktrees', owner)
      )
        continue
      const turn = last(t)
      try {
        if ((await realpath(tree.dir)) !== tree.dir) continue
        const diff = await diffWorktree(tree)
        if (t.status === 'review' && turn === last(t) && !this.busy.has(t.id) && !this.closing)
          this.recordResult(t, diff)
      } catch {
        // An unavailable checkout or unexpected Git state still needs attention.
      }
    }
  }
  private finishExample(t: Task) {
    if (this.closing || t.status !== 'running' || this.active.has(t.id)) return
    t.status = 'review'
    t.activity = undefined
    last(t).text = 'Demo task complete. No real files were changed.'
    last(t).endedAt = Date.now()
    this.pump()
  }
  private profile(id: unknown) {
    return byId(this.state.profiles, id)
  }
  private project(id: unknown) {
    return byId(this.state.projects, id)
  }
  private home(p: Profile) {
    return profileDir(this.root, p.id)
  }
  private working(id: string) {
    return this.state.tasks.some((t) => t.agent === id && t.status === 'running')
  }
  private async refreshProfile(p: Profile, signal?: AbortSignal, retry = false): Promise<void> {
    p.quota = undefined
    p.quotaError = undefined
    const windows = p.runner === 'windows'
    // After boot the network can take longer than the desktop to appear.
    // Only retry read-only checks, never OAuth, logout or a model turn.
    const waits = retry && windows ? [2500, 5000, 10000, 20000, 30000] : []
    for (;;) {
      try {
        let address: string | undefined
        const models = await listModels(this.home(p), p.runner, signal, (value) => {
          address = value
        })
        signal?.throwIfAborted()
        if (windows) {
          bindWindowsAccount(this.state, p, address)
          p.remembered = true
          p.lastWindowsReadyAt = Date.now()
          // Quota collection is optional. Preserve the successful check even
          // if Windows closes the app before the usage query returns.
          this.persist()
        }
        p.models = models
        p.error = undefined
        try {
          p.quota = await readQuota(this.home(p), p.runner, signal)
        } catch (e) {
          p.quotaError = message(e)
        }
        break
      } catch (e) {
        signal?.throwIfAborted()
        if (e instanceof WindowsCheckUnavailable && waits.length) {
          await delay(waits.shift()!, undefined, { signal })
          continue
        }
        if (windows) return clearSession(p, message(e))
        p.error = message(e)
        p.models = []
        break
      }
    }
    if (isIsolated(p.runner) && !hasPrivate(this.home(p)))
      clearSession(p, 'Private session ended. Sign in again.')
    else p.checkedAt = windows ? p.lastWindowsReadyAt : Date.now()
  }

  // Only the installed app calls this after startup. Never trust a saved
  // readiness timestamp, start a new OAuth request, or unpause the queue.
  async restoreSignIns() {
    if (this.state.demo || this.closing) return
    const restore = async (p: Profile) => {
      try {
        this.startBrowserLogin(p, 'restore')
        await this.browserJobs.get(p.id)?.done
      } catch {
        clearSession(p, 'Could not restore this worker. Open its account and retry.')
      }
    }
    const native = this.nativeAtStartup
    this.nativeAtStartup = undefined
    // A manual refresh or sign-in since construction takes priority.
    const nativeCheck =
      native &&
      !native.checkedAt &&
      !this.busy.has(native.id) &&
      !this.browserJobs.has(native.id) &&
      !this.links.status(native.id).waiting
        ? restore(native)
        : undefined
    const saved = this.state.profiles.filter(
      (p) => (isIsolated(p.runner) || (p.runner === 'windows' && p.windowsUser)) && p.remembered === true,
    )
    const next = async () => {
      while (!this.closing && saved.length) {
        const p = saved.shift()!
        if (this.busy.has(p.id) || hasPrivate(this.home(p)) || !p.remembered) continue
        // A manual sign-in, refresh or task can win the race while this
        // worker waits for one of the two startup slots.
        if (p.runner === 'windows' && (p.checkedAt || this.working(p.id) || this.browserJobs.has(p.id)))
          continue
        await restore(p)
      }
    }
    await Promise.all([nativeCheck, next(), next()])
  }

  private startBrowserLogin(p: Profile, mode: 'start' | 'remember' | 'restore' = 'start') {
    const release = lock(this.home(p), 'agent')
    this.busy.add(p.id)
    const controller = new AbortController()
    const status: BrowserStatus = {
      mode: 'browser',
      ...(mode === 'restore' && { restoring: true }),
      waiting: true,
    }
    const timer = setTimeout(() => controller.abort('timeout'), 600000)
    timer.unref()
    // A previous check must not make a replacement login look successful.
    const lastReadyAt = p.lastWindowsReadyAt
    if (mode !== 'restore') delete p.lastWindowsReadyAt
    clearSession(p)
    const home = this.home(p)
    const done = (async () => {
      try {
        this.persist()
        if (p.runner === 'windows') {
          if (!p.windowsUser) throw Error('Set up this Windows profile first.')
          // Explicit Sign in must reach the CLI even if a stale cached
          // identity passes --status but cannot load a model catalog.
          if (mode !== 'restore') {
            await privateLogin(
              home,
              controller.signal,
              (url) => {
                status.url = url
              },
              false,
              true,
            )
            delete status.url
          }
        } else if (isIsolated(p.runner)) {
          await startPrivate(
            home,
            controller.signal,
            () => {
              clearSession(p, 'Private session ended. Sign in again.')
              if (!this.closing) this.persist()
            },
            runtimeFor(p.runner),
            mode,
          )
          const signedIn = mode !== 'start' && (await privateSignedIn(home, p.runner))
          controller.signal.throwIfAborted()
          if (!signedIn) {
            if (mode === 'restore')
              throw new Error('Your saved sign-in needs attention. Sign in to this worker again.')
            await privateLogin(
              home,
              controller.signal,
              (url) => {
                status.url = url
              },
              p.runner === 'standalone',
            )
          }
          delete status.url
        } else if (mode !== 'restore') await browserLogin(home, controller.signal)
        controller.signal.throwIfAborted()
        // Finish even if the user closes the inspector or reloads the tab.
        const windows = p.runner === 'windows'
        await this.refreshProfile(p, windows ? controller.signal : undefined, windows)
        controller.signal.throwIfAborted()
        if (p.error && (mode === 'restore' || isIsolated(p.runner) || p.runner === 'windows'))
          throw new Error(p.error)
        if (windows && mode === 'restore') p.windowsRestored = restoreKind(lastReadyAt, Date.now(), uptime())
        if (isIsolated(p.runner)) p.remembered = mode !== 'start' || undefined
        status.checked = true
        status.error = p.error
      } catch (error) {
        const cancelled = controller.signal.aborted
        status.error = cancelled
          ? controller.signal.reason === 'timeout'
            ? 'Google sign-in timed out. Try again.'
            : undefined
          : message(error)
        delete status.url
        if (isIsolated(p.runner)) await stopPrivate(home)
        clearSession(p, status.error)
      } finally {
        clearTimeout(timer)
        release()
        this.busy.delete(p.id)
        status.waiting = false
        this.update()
      }
    })()
    this.browserJobs.set(p.id, { controller, done, status })
    void done.catch(() => {
      status.error = 'Could not save the sign-in status. Check your data folder.'
    })
    return { mode: status.mode }
  }

  private requirePairSlots(pair: Profile[]) {
    const s = this.state
    if (this.closing) throw Error('Server is stopping.')
    if (s.paused || s.maxParallel === 1)
      throw Error('Resume the queue and allow at least two parallel workers.')
    if (
      this.checkingPair ||
      verificationResult(s)?.status === 'pending' ||
      pair.some(
        (p) =>
          !canVerify(p) ||
          this.busy.has(p.id) ||
          this.working(p.id) ||
          s.tasks.some((t) => t.agent === p.id && t.status === 'queued'),
      ) ||
      (s.maxParallel && s.tasks.filter((t) => t.status === 'running').length + 2 > s.maxParallel)
    )
      throw Error('Wait for two free worker slots before testing.')
  }

  // Recheck both CLI logins immediately before the two paid turns. No
  // address, login URL or CLI output is sent to the browser or recorded.
  private async checkPairAccounts(pair: Profile[], confirmed: boolean) {
    this.requirePairSlots(pair)
    this.checkingPair = true
    for (const p of pair) this.busy.add(p.id)
    const hadMatchingAddresses = pair.every((p) => p.windowsIdentity === 'matched')
    try {
      const results = await Promise.allSettled(
        pair.map((p) => windowsRuntime.status(this.home(p), this.shutdown.signal)),
      )
      this.shutdown.signal.throwIfAborted()
      for (const [i, result] of results.entries()) {
        const p = pair[i]
        try {
          if (result.status === 'rejected') throw result.reason
          bindWindowsAccount(this.state, p, result.value)
        } catch (error) {
          clearSession(p, message(error))
        }
      }
      const failed = pair.find((p) => p.error)
      if (failed) throw Error(failed.name + ' — ' + failed.error)
      if (pair.some((p) => p.windowsIdentity === 'unavailable')) {
        if (!confirmed) throw Error('Confirm that you used two different Google accounts first.')
        return 'manual' as const
      }
      return hadMatchingAddresses ? ('matched' as const) : ('reported' as const)
    } finally {
      this.checkingPair = false
      for (const p of pair) this.busy.delete(p.id)
      this.update()
    }
  }

  private canDispatch(id: string) {
    const worker = this.state.profiles.find((p) => p.id === id)
    return Boolean(worker?.checkedAt && !worker.error && !worker.paused && !this.busy.has(id))
  }
  private workers(input: unknown): Worker[] {
    if (!Array.isArray(input) || !input.length || input.length > 32) throw new Error('Choose 1–32 sessions.')
    const seen = new Set()
    return input.map((item) => {
      const p = this.profile(item?.agent)
      if (seen.has(p.id)) throw new Error('Each session can be selected once.')
      if (!p.checkedAt || p.error)
        throw new Error('Sign in to ' + p.name + ' and refresh its models before starting.')
      seen.add(p.id)
      const effort = field(item.effort, 'effort', 10, true)
      if (!efforts.includes(effort)) throw new Error('Invalid reasoning effort.')
      const selected = model(item.model ?? p.model)
      return { agent: p.id, model: selected, effort: modelEffort(selected, effort) }
    })
  }
  private task(project: string, w: Worker, prompt: string, title: string, mode: Task['mode']): Task {
    return {
      id: uid(),
      project,
      title: title || inferredTitle(prompt),
      agent: w.agent,
      mode,
      effort: w.effort,
      createdAt: Date.now(),
      status: 'queued',
      dependsOn: [],
      turns: [{ prompt, model: w.model, text: '' }],
    }
  }
  async action(name: string, data: Record<string, unknown>): Promise<unknown> {
    if (this.closing) throw new Error('Server is stopping.')
    const s = this.state
    if (name === 'swarm-settings') {
      const project = this.project(data.project)
      const { maxParallel, previousInstructions, previousMaxParallel } = data
      if (typeof data.instructions !== 'string') throw new Error('Expected project instructions.')
      const instructions = field(data.instructions, 'project instructions', 4000, true) || undefined
      if (!isParallelLimit(maxParallel)) throw new Error('Choose a parallel worker limit from 0 to 32.')
      if (
        (previousInstructions !== undefined && previousInstructions !== (project.instructions ?? '')) ||
        (previousMaxParallel !== undefined && previousMaxParallel !== (s.maxParallel ?? 0))
      )
        throw new Error('Settings changed. Reopen Swarm settings and try again.')
      if (project.instructions !== instructions) {
        project.instructions = instructions
        for (const task of s.tasks) {
          if (task.project !== project.id) continue
          if (task.status === 'running') task.resetConversation = true
          else delete task.conversationId
        }
      }
      s.maxParallel = maxParallel
      this.update()
      return {}
    }
    if (name === 'pause' || name === 'worker-pause') {
      if (typeof data.paused !== 'boolean') throw new Error('Expected a pause setting.')
      if (name === 'pause') s.paused = data.paused
      else this.profile(data.id).paused = data.paused
      this.update()
      return {}
    }
    if (name === 'doctor') {
      const windowsProfiles = s.profiles.some((p) => p.runner === 'windows')
      const includeDocker =
        s.profiles.some((p) => p.runner === 'docker') || (!windowsProfiles && readEdition() !== 'standalone')
      return healthCheck(s.demo, undefined, undefined, { windowsProfiles, includeDocker })
    }
    if (name === 'windows-setup' || name === 'windows-remove') {
      const p = this.profile(data.id)
      if (s.demo || p.runner !== 'windows') throw Error('Select a Windows profile outside demo mode.')
      if (data.confirmed !== true) throw Error('Confirm the Windows account change first.')
      if (this.busy.has(p.id) || this.working(p.id) || this.busy.has('windows-admin'))
        throw Error('Wait for the current Windows operation to finish.')
      const removing = name === 'windows-remove'
      if (removing) {
        if (!p.windowsUser) throw Error('This worker has no Windows account.')
        if (s.tasks.some((t) => t.agent === p.id && t.status === 'queued'))
          throw Error('Cancel queued work before removing this account.')
      } else if (p.windowsUser) return { user: p.windowsUser }
      const home = this.home(p)
      const release = lock(home, 'agent')
      this.busy.add('windows-admin')
      this.busy.add(p.id)
      try {
        const user = await manageAccount(home, removing ? 'remove' : 'create')
        this.browserJobs.delete(p.id)
        clearSession(p)
        p.windowsUser = user
        forgetWindowsAccount(s, p)
        this.persist()
        return { user }
      } finally {
        release()
        this.busy.delete('windows-admin')
        this.busy.delete(p.id)
      }
    }
    if (name === 'native-status') {
      if (!['native', 'windows'].includes(this.profile(data.id).runner))
        throw new Error('Choose a native worker.')
      return s.demo ? { platform: process.platform, ready: true, canInstall: false } : nativeStatus(this.root)
    }
    if (name === 'private-progress') {
      const p = this.profile(data.id)
      if (p.runner !== 'standalone' || s.demo) return {}
      return {
        stage:
          bundleProgress() ?? (this.busy.has('private-setup') ? 'Setting up the Antigravity CLI' : undefined),
      }
    }
    if (name === 'private-status' || name === 'private-setup') {
      const p = this.profile(data.id)
      if (!isIsolated(p.runner)) throw new Error('Choose a private worker.')
      const install = name === 'private-setup'
      const platform = process.platform
      if (install && (s.demo || data.confirmed !== true))
        throw new Error('Confirm setting up private workers first.')
      if (s.demo || hasPrivate(this.home(p))) return { platform, ready: true }
      if (this.busy.has('private-setup'))
        return { platform, ready: false, error: 'Private setup in progress. Check again shortly.' }
      if (install) this.busy.add('private-setup')
      try {
        await runtimeFor(p.runner).prepare(this.root, install)
        return { platform, ready: true }
      } catch (e) {
        return { platform, ready: false, error: message(e) }
      } finally {
        if (install) this.busy.delete('private-setup')
      }
    }
    if (name === 'docker-status') {
      if (s.demo) return { state: 'ready', detail: 'Simulated', canStart: false }
      return this.host.dockerStatus()
    }
    if (name === 'start-docker') {
      if (s.demo || data.confirmed !== true) throw new Error('Confirm starting Docker Desktop first.')
      if (this.busy.has('start-docker')) throw new Error('Docker Desktop is already starting.')
      this.busy.add('start-docker')
      try {
        const report = await this.host.dockerStatus()
        if (report.state === 'ready') return { starting: false }
        if (!report.canStart) throw new Error(report.hint || report.detail)
        await this.host.startDockerDesktop()
        return { starting: true }
      } finally {
        this.busy.delete('start-docker')
      }
    }
    if (name === 'cancel-install-cli') {
      const job = this.installation
      if (!job || job.progress.phase !== 'downloading' || job.controller.signal.aborted)
        throw new Error('No CLI download is in progress.')
      job.controller.abort(new Error('CLI download canceled.'))
      // Return only once the partial download has been removed and retry is possible.
      await job.done.catch(() => {})
      return { canceled: true }
    }
    if (name === 'install-cli') {
      if (s.demo) throw new Error('Installation is disabled in the demo.')
      if (data.confirmed !== true) throw new Error('Confirm the Antigravity CLI download first.')
      if (this.installation) throw new Error('Installation is already in progress.')
      const controller = new AbortController()
      const job = (this.installation = {
        controller,
        progress: { phase: 'downloading', received: 0 },
        done: installCli(this.root, 60_000, {
          signal: controller.signal,
          onProgress: (progress) => {
            if (this.installation?.controller === controller) this.installation.progress = progress
          },
        }),
      })
      try {
        await job.done
        process.env.AGYSWARM_AGY_BIN ??= managedPath(this.root)
        if (process.env.AGYSWARM_AGY_BIN !== managedPath(this.root))
          throw new Error(
            'Installed, but AGYSWARM_AGY_BIN selects a different CLI. Remove the override and restart to switch.',
          )
        return { installed: true, restart: false }
      } finally {
        this.installation = undefined
      }
    }
    if (name === 'pick') return { root: s.demo ? '~/Projects/example' : await pickFolder() }
    if (name === 'project') {
      let root = field(data.root, 'project folder', 4000)
      if (!s.demo) {
        if (!isAbsolute(root)) throw new Error('Enter an absolute path to a local repository.')
        root = await realpath(root)
      }
      const info = s.demo ? { branch: 'main', base: 'example', dirty: false } : await inspectRepo(root)
      const project = s.projects.find((p) => p.root === root)
      if (project) {
        Object.assign(project, info)
        await this.refreshEmptyReviews(project)
        this.persist()
        return project
      }
      const next: Project = { id: uid(), root, name: basename(root), ...info }
      s.projects.push(next)
      this.persist()
      return next
    }
    if (name === 'inspect') {
      const p = this.project(data.id)
      if (!s.demo) Object.assign(p, await inspectRepo(p.root))
      await this.refreshEmptyReviews(p)
      this.persist()
      return p
    }
    if (name === 'profile') {
      const p = data.id ? this.profile(data.id) : undefined
      const runner = p?.runner ?? data.runner
      if (runner === 'windows' && !s.demo && !p) requireWindowsHelper()
      if (runner !== 'native' && runner !== 'windows' && runner !== 'docker' && !isIsolated(runner))
        throw new Error('Choose a worker type.')
      if (!p && runner === 'native' && s.profiles.some((a) => a.runner === 'native'))
        throw new Error(
          'The OS keyring supports one native account. Add a private worker for another sign-in.',
        )
      const title = field(data.name ?? p?.name, 'session name', 120)
      if (s.profiles.some((a) => a !== p && a.name.toLowerCase() === title.toLowerCase()))
        throw new Error('Choose a unique session name.')
      const values = {
        name: title,
        plan: field(data.plan ?? p?.plan, 'plan', 120, true),
        model: model(data.model ?? p?.model),
      }
      const profile = p
        ? Object.assign(p, values)
        : ({
            id: uid(),
            ...values,
            runner,
            models: s.demo ? demoModels : [],
            checkedAt: s.demo ? Date.now() : undefined,
          } as Profile)
      if (!p) s.profiles.push(profile)
      this.persist()
      return profile
    }
    if (name === 'rename-thread') {
      const project = this.project(data.project).id
      const chat = byId(
        (s.threads ?? []).filter((item) => item.project === project),
        data.id,
      )
      chat.title = field(data.title, 'thread title', 120)
      this.persist()
      return chat
    }
    if (name === 'thread') {
      const project = this.project(data.project).id
      const thread = { id: uid(), project, title: field(data.title, 'thread title', 120) }
      ;(s.threads ??= []).push(thread)
      this.persist()
      return thread
    }
    if (name === 'files') {
      const { root } = this.project(data.project)
      const query = field(data.query, 'search', 512, true)
      if (s.demo)
        return ['src/workspace.ts', 'src/command-menu.tsx', 'README.md'].filter((file) =>
          file.toLowerCase().includes(query.toLowerCase()),
        )
      return searchFiles(root, query)
    }
    if (name === 'extensions' || name === 'mcp') {
      const { root } = this.project(data.project)
      const p = this.profile(data.id)
      const { project, id, ...request } = data
      if (s.demo) {
        const sample = this.demoCatalogs.get(p.id) ?? {
          skills: [{ name: 'review', description: 'Review the demo change.', source: 'Project' }],
          servers: [{ name: 'workspace', enabled: true }],
        }
        if (name === 'extensions') return sample
        const server = field(data.name, 'server name')
        if (data.op === 'remove' || data.op === 'add')
          sample.servers = sample.servers.filter((item) => item.name !== server)
        if (data.op === 'add') sample.servers.push({ name: server, enabled: true })
        if (data.op === 'enable' || data.op === 'disable')
          sample.servers = sample.servers.map((item) =>
            item.name === server ? { ...item, enabled: data.op === 'enable' } : item,
          )
        this.demoCatalogs.set(p.id, sample)
        return {}
      }
      if (this.busy.has(p.id) || this.working(p.id)) throw new Error('Wait for this agent to finish.')
      const release = lock(this.home(p), 'agent')
      this.busy.add(p.id)
      try {
        if (name === 'extensions') return await listExtensions(this.home(p), p.runner, root)
        await changeMcp(this.home(p), p.runner, request as McpRequest)
        return {}
      } finally {
        release()
        this.busy.delete(p.id)
        this.pump()
      }
    }
    if (name === 'login-link' || name === 'cancel-login') {
      const { id } = this.profile(data.id)
      const job = this.browserJobs.get(id)
      if (name === 'login-link') return job?.status ?? this.links.status(id)
      if (job?.status.waiting) {
        job.controller.abort('cancelled')
        await job.done
      }
      return {}
    }
    if (['refresh', 'login', 'stop'].includes(name)) {
      const p = this.profile(data.id)
      if (s.demo) {
        if (name === 'refresh') {
          p.checkedAt = Date.now()
          p.error = undefined
        }
        if (name === 'stop') p.checkedAt = undefined
        this.update()
        return p
      }
      if (this.working(p.id) || this.busy.has(p.id)) throw new Error('Wait for this agent to finish.')
      if (p.runner === 'windows' && (!p.windowsUser || !userPattern.test(p.windowsUser)))
        throw Error('Set up this Windows profile first.')
      if (name === 'login') {
        this.browserJobs.delete(p.id)
        this.links.clear(p.id)
        if (p.runner === 'windows') {
          if (data.manual === true || data.terminal === true)
            throw Error('Windows workers use browser sign-in.')
          // Recheck after a quit between Google's callback and model discovery.
          p.remembered = true
          return this.startBrowserLogin(p, 'remember')
        }
        if (isIsolated(p.runner)) {
          if (data.manual === true || data.terminal === true)
            throw new Error('Private workers use browser sign-in.')
          if (hasPrivate(this.home(p)))
            throw new Error('Disconnect this private worker before signing in again.')
          if (data.remember !== undefined && typeof data.remember !== 'boolean')
            throw new Error('Choose whether to keep this sign-in.')
          if (p.remembered && data.remember === false)
            throw new Error('Reconnect and sign out of the saved worker first.')
          return this.startBrowserLogin(p, data.remember === true || p.remembered ? 'remember' : 'start')
        }
        if (p.runner === 'native' && data.manual !== true && data.terminal !== true)
          return this.startBrowserLogin(p)
        const mode = data.manual === true || p.runner === 'docker' ? 'manual' : 'terminal'
        this.busy.add(p.id)
        try {
          // Check immediately before opening PowerShell/Terminal. Docker may
          // have stopped since the dialog was rendered.
          if (p.runner === 'docker') await requireLinuxEngine(this.host.dockerStatus)
          if (this.closing) throw new Error('Server is stopping.')
          const pipe = await this.links.start(p.id, mode)
          await this.host.loginTerminal(p.id, this.root, pipe, mode === 'manual')
          return { mode }
        } catch (e) {
          this.links.clear(p.id)
          throw e
        } finally {
          this.busy.delete(p.id)
        }
      }
      const release = lock(this.home(p), 'agent')
      this.busy.add(p.id)
      try {
        if (p.runner === 'docker') await requireLinuxEngine(this.host.dockerStatus)
        if (name === 'stop') {
          if (p.runner === 'windows') {
            await signOutPrivate(this.home(p), p.runner)
            forgetWindowsAccount(s, p)
          } else if (isIsolated(p.runner)) {
            if (p.remembered) {
              if (!hasPrivate(this.home(p))) throw new Error('Reconnect this worker before signing out.')
              await signOutPrivate(this.home(p), p.runner)
              p.remembered = undefined
            }
            await stopPrivate(this.home(p))
          } else if (p.runner === 'docker') await stopDocker(this.home(p))
          else throw new Error('Only private and Docker workers can be stopped.')
          this.browserJobs.delete(p.id)
          clearSession(p)
        } else {
          this.browserJobs.delete(p.id)
          await this.refreshProfile(p)
        }
        return p
      } finally {
        release()
        this.busy.delete(p.id)
        this.update()
      }
    }
    // Checks are normal Plan chat turns. This preserves the one-worker rule,
    // checkout isolation, pause/cancel controls and token accounting.
    const verifying = name === 'windows-verify'
    let afterRestart = false
    let accounts: NonNullable<State['windowsCheck']>['accounts']
    if (verifying) {
      if (s.demo || data.confirmed !== true) throw Error('Confirm two live Windows Plan requests first.')
      if (!Array.isArray(data.ids) || data.ids.length !== 2) throw Error('Choose two Windows workers.')
      const pair = data.ids.map((id) => this.profile(id))
      if (
        pair.some((p) => !canVerify(p) || !userPattern.test(p.windowsUser!)) ||
        pair[0].windowsUser!.toLowerCase() === pair[1].windowsUser!.toLowerCase()
      )
        throw Error('Choose two connected workers with distinct Windows profiles.')
      this.project(data.project)
      accounts = await this.checkPairAccounts(pair, data.accountsConfirmed === true)
      // The user can pause, enqueue work or change parallelism while the CLI checks run.
      this.requirePairSlots(pair)
      afterRestart = pair.every((p) => p.windowsRestored === 'after-restart')
      name = 'chat'
      data = {
        project: data.project,
        workers: pair.map((p) => ({ agent: p.id })),
        access: 'plan',
        shareContext: false,
        freshContext: true,
        text: 'Windows profile check. Do not call tools, read files or make changes. Reply with only the word READY.',
      }
    }
    if (name === 'launch' || name === 'chat') {
      const project = this.project(data.project).id
      const workers = this.workers(data.workers)
      if (name === 'chat') {
        const id = uid(),
          text = field(data.text, 'message', 16000)
        const thread =
          data.thread === 'main' || data.thread == null
            ? 'main'
            : byId(
                (s.threads ?? []).filter((item) => item.project === project),
                data.thread,
              ).id
        if (data.freshContext !== undefined && typeof data.freshContext !== 'boolean')
          throw new Error('Choose whether to start with fresh context.')
        const access = data.access ?? 'plan'
        if (access !== 'plan' && access !== 'edit' && access !== 'full')
          throw new Error('Choose a valid access mode.')
        if (access === 'full' && data.confirmedFullAccess !== true)
          throw new Error('Confirm full access for this turn.')
        const skills = data.skills ?? []
        if (
          !Array.isArray(skills) ||
          skills.length > 5 ||
          skills.some((n) => typeof n !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(n))
        )
          throw new Error('Choose up to five skill names.')
        const files = data.files ?? []
        if (!Array.isArray(files) || files.length > 5 || files.some((f) => typeof f !== 'string'))
          throw new Error('Choose up to five project files.')
        if (files.length && !s.demo) await fileContext(this.project(project).root, files)
        if (verifying) s.windowsCheck = { message: id, afterRestart, accounts }
        s.messages.push({
          id,
          project,
          thread,
          sender: 'user',
          text,
          time: Date.now(),
          recipients: workers.map((w) => w.agent),
        })
        for (const w of workers) {
          const t = this.task(
            project,
            w,
            text,
            access === 'plan' ? 'Shared conversation' : '',
            access === 'plan' ? 'plan' : 'accept-edits',
          )
          Object.assign(t, {
            message: id,
            thread,
            access,
            skills,
            files,
            shareContext: data.shareContext !== false,
            freshContext: data.freshContext === true || undefined,
          })
          s.tasks.push(t)
          s.messages.push({
            id: uid(),
            project,
            thread,
            sender: w.agent,
            task: t.id,
            text: '',
            time: Date.now(),
          })
        }
        this.update()
        return { id }
      }
      const strategy = data.strategy ?? 'task'
      if (
        !['task', 'plan', 'swarm'].includes(String(strategy)) ||
        (strategy === 'swarm' ? workers.length < 2 : workers.length !== 1)
      )
        throw new Error('Choose one worker for a task, or at least two for a swarm.')
      const t = this.task(
        project,
        workers[0],
        field(data.prompt, 'goal', 16000),
        field(data.title, 'title', 120, true),
        strategy === 'task' ? 'accept-edits' : 'plan',
      )
      if (strategy === 'swarm') t.workers = workers
      s.tasks.push(t)
      this.update()
      return t
    }
    const t = byId(s.tasks, data.id)
    if (this.busy.has(t.id)) throw new Error('Wait for the current task operation to finish.')
    if (name === 'reassign') {
      if (
        t.status !== 'queued' ||
        t.message ||
        t.workers ||
        t.dependsOn.length ||
        t.tree ||
        t.turns.length !== 1
      )
        throw new Error('Only a queued standalone task can be reassigned.')
      const [worker] = this.workers([data])
      const prompt = field(data.prompt, 'instructions', 16000)
      const turn = last(t)
      if (t.title === inferredTitle(turn.prompt)) t.title = inferredTitle(prompt)
      t.agent = worker.agent
      t.effort = worker.effort
      turn.model = worker.model
      turn.prompt = prompt
      this.update()
      return t
    }
    if (name === 'prioritize') {
      if (t.status !== 'queued' || t.message) throw new Error('Choose a queued task outside chat.')
      // Rotate this worker's queued slots only. Never jump a waiting chat turn
      // or change the order of other sessions, historical turns or dependencies.
      let slot = s.tasks.indexOf(t)
      for (let i = slot - 1; i >= 0; i--) {
        const previous = s.tasks[i]
        if (previous.agent !== t.agent || previous.status !== 'queued') continue
        if (previous.message) break
        s.tasks[slot] = previous
        slot = i
      }
      s.tasks[slot] = t
      this.update()
      return t
    }
    if (name === 'cancel') {
      if (t.status === 'running' && this.active.has(t.id)) {
        this.active.get(t.id)!.controller.abort()
      } else if (t.status === 'queued' || (s.demo && t.status === 'running')) {
        t.status = 'cancelled'
        last(t).endedAt = Date.now()
      } else throw new Error('This task is no longer running.')
      this.update()
      return {}
    }
    if (name === 'diff') {
      if (s.demo) return sampleDiff(t)
      if (!t.tree || t.cleanup) throw new Error('No checkout is available for this task.')
      const turn = last(t)
      const diff = await diffWorktree(t.tree)
      if (t.status === 'review' && turn === last(t) && !this.busy.has(t.id)) {
        if (t.changes?.files === 0 || !diff.files.length) {
          this.recordResult(t, diff)
          this.persist()
        }
        if (t.status === 'review') this.reviewed.set(t.id, diff.snapshot!)
      }
      return diff
    }
    if (['queued', 'running'].includes(t.status)) throw new Error('Wait for this task to finish.')
    if (name === 'cleanup' && t.status === 'done' && !t.cleanup && t.tree) {
      const owners = s.tasks.filter((other) => other.tree?.dir === t.tree!.dir && !other.cleanup)
      if (owners.at(-1) !== t || owners.some((other) => other.status !== 'done' || this.busy.has(other.id))) {
        throw new Error('A later turn still uses this checkout. Clean up from its latest completed turn.')
      }
      this.busy.add(t.id)
      try {
        if (!s.demo) await removeWorktree(t.tree)
        for (const owner of owners) owner.cleanup = true
        this.persist()
        return {}
      } finally {
        this.busy.delete(t.id)
      }
    }
    if (
      t.status === 'done' &&
      !(
        name === 'follow' &&
        t.noChanges &&
        t.tree &&
        !t.message &&
        !t.cleanup &&
        !t.superseded &&
        !this.hasDependents(t)
      )
    )
      throw new Error('This task is already closed.')
    if (name === 'follow') {
      if (t.access === 'full' && data.confirmedFullAccess !== true)
        throw new Error('Confirm full access for this turn.')
      if (t.message && data.prompt) throw new Error('Use the thread for a new message.')
      if (
        t.dependsOn.some((id) => {
          const d = byId(s.tasks, id)
          return d.status === 'done' && !satisfied(d)
        })
      )
        throw new Error('A dependency closed without merging. Create a new task.')
      const prompt = field(data.prompt, 'instructions', 16000, t.status !== 'done') || last(t).prompt
      this.reviewed.delete(t.id)
      t.turns.push({ prompt, model: last(t).model, text: '' })
      t.status = 'queued'
      t.noChanges = undefined
      t.changes = undefined
      t.proposal = undefined
      t.planError = undefined
      t.activity = ''
    } else if (name === 'finish') {
      t.noChanges = undefined
      t.status = 'done'
      const closed = new Set([t.id])
      for (let n = 0; n < closed.size; n++) {
        for (const dependent of s.tasks) {
          if (dependent.status === 'queued' && dependent.dependsOn.some((id) => closed.has(id))) {
            dependent.status = 'cancelled'
            last(dependent).error = 'A required task closed without merging.'
            last(dependent).endedAt = Date.now()
            closed.add(dependent.id)
          }
        }
      }
    } else if (name === 'approve' && t.status === 'review' && t.workers && t.proposal) {
      const parts = validatePlan(data.tasks ?? t.proposal, this.workers(t.workers))
      const jobs = parts.map((part) => this.task(t.project, part, part.prompt, part.title, 'accept-edits'))
      const ids = new Map(parts.map((part, i) => [part.id, jobs[i].id]))
      jobs.forEach((job, i) => {
        job.dependsOn = parts[i].dependsOn.map((d) => ids.get(d)!)
      })
      t.status = 'done'
      t.proposal = parts
      s.tasks.push(...jobs)
    } else if (name === 'apply' && t.status === 'review' && t.mode === 'accept-edits') {
      this.busy.add(t.id)
      try {
        if (!s.demo && !t.tree) throw new Error('No checkout available.')
        const expected = this.reviewed.get(t.id)
        if (!s.demo) {
          const current = expected && (await diffWorktree(t.tree!))
          if (!current || expected !== current.snapshot || (t.noChanges && !current.unchanged)) {
            this.reviewed.delete(t.id)
            throw new Error('Open the latest changes before applying this task.')
          }
          if (!t.noChanges && !current.files.length)
            throw new Error('The preview is empty. Check for staged changes or commits in the checkout.')
        }
        // Confirming a clean prerequisite releases its dependents without
        // writing to either checkout or inventing a merge commit.
        if (!t.noChanges) {
          t.commit = s.demo ? 'sample' : await applyWorktree(t.tree!, expected)
          const proj = this.project(t.project)
          if (!s.demo) Object.assign(proj, await inspectRepo(proj.root).catch(() => ({ base: t.commit })))
        }
        this.reviewed.delete(t.id)
        t.status = 'done'
      } finally {
        this.busy.delete(t.id)
      }
    } else throw new Error('Action unavailable for this task.')
    this.update()
    return t
  }

  private pump() {
    if (this.closing || this.state.paused) return
    if (this.state.demo) {
      for (const example of this.state.tasks) {
        if (
          example.status === 'running' &&
          this.canDispatch(example.agent) &&
          !this.active.has(example.id) &&
          this.state.tasks.some(
            (t) => t.agent === example.agent && t.status === 'queued' && !t.id.startsWith('example'),
          )
        )
          this.finishExample(example)
      }
    }
    // The managed guest shares two virtual CPUs and 2 GiB across accounts.
    // Leave extra turns queued without holding up other worker types.
    const running = this.state.tasks.filter((t) => t.status === 'running')
    let available = 2 - running.filter((t) => this.profile(t.agent).runner === 'standalone').length
    let remaining = (this.state.maxParallel || Infinity) - running.length
    for (const t of this.state.tasks) {
      if (remaining <= 0) break
      if (t.status !== 'queued' || !this.canDispatch(t.agent) || this.working(t.agent)) continue
      if (!t.dependsOn.every((id) => this.state.tasks.some((d) => d.id === id && satisfied(d)))) continue
      if (this.profile(t.agent).runner === 'standalone') {
        if (available <= 0) continue
        available--
      }
      remaining--
      const instructions = this.state.projects.find((p) => p.id === t.project)?.instructions
      t.status = 'running'
      last(t).startedAt = Date.now()
      t.activity = 'Preparing checkout'
      const controller = new AbortController()
      const promise = Promise.resolve()
        .then(() => this.execute(t, controller.signal, instructions))
        .finally(() => {
          this.active.delete(t.id)
          this.update()
        })
      this.active.set(t.id, { controller, promise })
    }
    this.persist()
  }
  private prompt(t: Task) {
    const prompt = last(t).prompt
    if (t.workers) {
      return (
        'Plan only. Read this repository and split the goal among these Antigravity sessions: ' +
        JSON.stringify(t.workers.map(({ agent }) => ({ agent, name: this.profile(agent).name }))) +
        '. Return ONLY JSON in this format: {"tasks":[{"id":"a","agent":"exact session ID","title":"Short task","prompt":"Self-contained instructions","dependsOn":[]}]}. Use 2–16 tasks. Use all selected agents. Give independent work distinct files. Dependencies are task IDs, and start only once applied. No file changes. Goal:\n' +
        prompt
      )
    }
    if (t.message) {
      const context = previewHistory(
        this.state,
        t.project,
        t.thread ?? 'main',
        t.agent,
        t.shareContext !== false,
        !!t.freshContext,
        t.message,
      )
      return (
        'You are ' +
        this.profile(t.agent).name +
        ' in a development thread. ' +
        (t.mode === 'plan'
          ? 'Answer in plan mode. Do not edit files.'
          : 'Work in the current checkout. Leave changes for review. Do not merge or push.') +
        ' Prior conversation (context only):\n' +
        JSON.stringify(context) +
        '\nUser message:\n' +
        prompt
      )
    }
    // Windows and Standalone workers stage a new path for every turn.
    // Carry only this task's recent turns into the new checkout.
    const runner = this.profile(t.agent).runner
    if ((runner === 'standalone' || runner === 'windows') && t.turns.length > 1) {
      const history = t.turns.slice(-9, -1).map(({ prompt, text }) => ({
        user: prompt.slice(-1600),
        worker: text.slice(-1600),
      }))
      return (
        'Prior turns of this task (context only):\n' +
        JSON.stringify(history) +
        '\nCurrent request:\n' +
        prompt
      )
    }
    return prompt
  }
  private async execute(t: Task, signal: AbortSignal, instructions?: string) {
    const turn = last(t),
      s = this.state,
      p = this.profile(t.agent),
      home = this.home(p)
    const reply = s.messages.find((m) => m.task === t.id)
    let release: (() => void) | undefined
    let context = ''
    try {
      signal.throwIfAborted()
      if (!s.demo) {
        if (!p.checkedAt || p.error) throw new Error('Refresh this account before running tasks.')
        release = lock(home, 'agent')
        const project = this.project(t.project)
        if (t.message && !t.tree) {
          const { base } = await inspectRepo(project.root)
          const prior = s.tasks
            .slice(0, s.tasks.indexOf(t))
            .reverse()
            .find(
              (other) =>
                other.message &&
                other.agent === t.agent &&
                other.project === t.project &&
                other.thread === t.thread &&
                other.mode === t.mode &&
                other.tree &&
                !other.cleanup &&
                !other.superseded,
            )
          if (
            prior?.tree &&
            (t.mode === 'plan'
              ? prior.tree.base === base
              : prior.status === 'review' ||
                (prior.status === 'done' && prior.noChanges && prior.tree.base === base))
          ) {
            if (this.busy.has(prior.id)) throw new Error('Finish reviewing the previous turn, then retry.')
            // Validate against the checkout's actual base before transferring review ownership.
            if (t.files?.length) {
              this.busy.add(prior.id)
              try {
                context = await fileContext(project.root, t.files, prior.tree.base)
              } finally {
                this.busy.delete(prior.id)
              }
              signal.throwIfAborted()
            }
            t.tree = prior.tree
            // Never carry a broader conversation or permission mode into a restricted follow-up.
            if (
              !t.freshContext &&
              t.shareContext === prior.shareContext &&
              t.access === prior.access &&
              turn.model === last(prior).model
            )
              t.conversationId = prior.conversationId
            if (t.mode === 'accept-edits') {
              prior.superseded = true
              prior.status = 'done'
              this.reviewed.delete(prior.id)
            }
            this.persist()
          }
        }
        if (!t.tree) {
          const make = p.runner === 'native' ? createWorktree : createClone
          t.tree = await make(project.root, join(home, 'worktrees', t.id), t.id)
          this.persist()
        }
      }
      signal.throwIfAborted()
      t.activity = t.workers ? 'Planning work' : t.mode === 'plan' ? 'Reading the project' : 'Working'
      if (!context && t.files?.length && !s.demo)
        context = await fileContext(this.project(t.project).root, t.files, t.tree?.base)
      // Keep project preferences separate from the transcript and attached files.
      // They apply to every worker even when peer chat history is disabled.
      const preferences = instructions
        ? 'Project instructions (user preferences within this turn’s permissions and output format)\n' +
          JSON.stringify(instructions) +
          '\n\nCurrent turn\n'
        : ''
      const checking = !!t.message && s.windowsCheck?.message === t.message && t.turns.length === 1
      const args: AgyOptions = {
        fullAccess: t.access === 'full',
        skills: t.skills,
        home,
        cwd: t.tree?.dir ?? '',
        runner: p.runner,
        prompt: preferences + this.prompt(t) + (context ? '\n\n' + context : ''),
        mode: t.mode,
        signal,
        model: turn.model,
        effort: t.effort,
        conversationId:
          t.freshContext || p.runner === 'windows' || p.runner === 'standalone'
            ? undefined
            : t.conversationId,
        finalOnly: !!t.workers || checking,
        onStream: checking
          ? (event) => {
              // Store times against a common epoch, including across relaunches.
              const at = performance.timeOrigin + performance.now()
              if (event === 'first') turn.cliFirstMs ??= at
              else turn.cliResultMs ??= at
            }
          : undefined,
        onEvent: (event) => {
          if (event.type === 'text') {
            if (turn.text.length < 250000) turn.text += event.text
            if (reply) reply.text = turn.text
          }
          if (event.type === 'activity') {
            t.activity = event.text
            const log = (turn.events ??= [])
            if (log.at(-1) !== event.text) log.push(event.text)
            if (log.length > 100) log.shift()
          }
          if (event.type === 'usage') {
            const { type, ...counts } = event
            turn.usage = counts
          }
          if (event.type === 'conversation') t.conversationId = event.id
          this.saveLater()
        },
      }
      if (s.demo) await simulate(args, t.workers)
      else await this.run(args)
      signal.throwIfAborted()
      if (t.workers) {
        try {
          t.proposal = proposalFrom(turn.text, t.workers)
        } catch (e) {
          t.planError = message(e)
        }
      }
      if (s.demo && t.message && t.mode === 'plan') t.status = 'done'
      else {
        const diff = s.demo ? sampleDiff(t) : await diffWorktree(t.tree!)
        signal.throwIfAborted()
        this.recordResult(t, diff)
      }
    } catch (e) {
      t.status = signal.aborted ? 'cancelled' : 'failed'
      turn.error = signal.aborted ? 'Stopped by user' : message(e).slice(-1800)
    } finally {
      resetIfStale(t)
      release?.()
      turn.endedAt = Date.now()
      t.activity = undefined
    }
  }
  async idle() {
    while (this.active.size) await Promise.all([...this.active.values()].map((a) => a.promise))
  }
  async close() {
    this.closing = true
    this.shutdown.abort()
    const install = this.installation
    if (install?.progress.phase === 'downloading')
      install.controller.abort(new Error('CLI download canceled.'))
    cancelBundleBoot()
    this.links.close()
    const jobs = [...this.browserJobs.values()]
    for (const job of jobs) job.controller.abort('shutdown')
    for (const a of this.active.values()) a.controller.abort()
    await Promise.allSettled([...jobs.map((job) => job.done), install?.done])
    await this.idle()
    if (!this.state.demo)
      await Promise.all(
        this.state.profiles
          .filter((p) => isIsolated(p.runner))
          .map(async (p) => {
            await stopPrivate(this.home(p))
            clearSession(p)
          }),
      )
    await closeBundle()
    clearTimeout(this.timer)
    this.persist()
  }
}
