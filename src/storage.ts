import {
  type BigIntStats,
  lstatSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  unlinkSync,
} from 'node:fs'
import { homedir, uptime } from 'node:os'
import { join, resolve } from 'node:path'
import { userPattern } from './windows.js'
import { isParallelLimit, type State } from './model.js'
export const dataDir = resolve(process.env.AGYSWARM_HOME || join(homedir(), '.agyswarm'))
export const profileDir = (root: string, id: string) => join(root, 'profiles', id)
export const emptyState = (): State => ({
  profiles: [],
  messages: [],
  tasks: [],
  projects: [],
  paused: false,
  demo: false,
})
export function load(root: string): State {
  const file = join(root, 'state.json')
  if (!existsSync(file)) return emptyState()
  const state = JSON.parse(readFileSync(file, 'utf8')) as State
  if (
    state.demo ||
    !Array.isArray(state.profiles) ||
    state.profiles.some(
      (p) =>
        !p ||
        (p.windowsUser !== undefined &&
          (p.runner !== 'windows' ||
            typeof p.windowsUser !== 'string' ||
            !userPattern.test(p.windowsUser))) ||
        !['native', 'windows', 'private', 'standalone', 'docker'].includes(p.runner) ||
        !/^[a-f0-9]{16}$/.test(p.id),
    ) ||
    state.profiles.filter((p) => p.runner === 'native').length > 1 ||
    new Set(state.profiles.map((p) => p.id)).size !== state.profiles.length ||
    (state.windowsAccountTags !== undefined &&
      (!state.windowsAccountTags ||
        typeof state.windowsAccountTags !== 'object' ||
        Array.isArray(state.windowsAccountTags) ||
        Object.entries(state.windowsAccountTags).some(
          ([id, tag]) => !/^[a-f0-9]{16}$/.test(id) || typeof tag !== 'string' || !/^[a-f0-9]{64}$/.test(tag),
        ))) ||
    !Array.isArray(state.tasks) ||
    !Array.isArray(state.projects) ||
    state.projects.some(
      (p) =>
        !p ||
        (p.instructions !== undefined &&
          (typeof p.instructions !== 'string' ||
            p.instructions.length > 4000 ||
            p.instructions.includes('\0'))),
    ) ||
    (state.maxParallel !== undefined && !isParallelLimit(state.maxParallel))
  )
    throw new Error('Unexpected state file. Check ' + file)
  delete state.cliInstall
  return state
}
export function save(root: string, state: State) {
  if (state.demo) return
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const file = join(root, 'state.json')
  const { cliInstall, ...stored } = state
  // Every later snapshot replaces the previous one, including during normal
  // shutdown. Flush Windows worker records before each atomic replacement.
  const flush = state.profiles.some((p) => p.runner === 'windows')
  writeFileSync(file + '.tmp', JSON.stringify(stored), { mode: 0o600, flush })
  renameSync(file + '.tmp', file)
}
export function lock(root: string, name = 'server') {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const busy = new Error(name + ' is busy. Check the other AgySwarm instance.')
  const owner = String(process.pid)
  const stat = (path: string) => lstatSync(path, { bigint: true, throwIfNoEntry: false })
  const same = (a: BigIntStats, b: BigIntStats | undefined) =>
    b && a.dev === b.dev && a.ino === b.ino && a.ctimeNs === b.ctimeNs && a.size === b.size
  function readOwner(path: string) {
    try {
      return readFileSync(path, 'utf8')
    } catch (error) {
      // A concurrent recovery can replace the file between stat and read.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
  }
  function stale(path: string, info: BigIntStats) {
    if (!info.isFile() || info.size > 64n) return false
    const text = readOwner(path)?.trim()
    if (text === undefined) return false
    const pid = Number(text)
    // A creator can be between exclusive creation and writing the digits.
    // Never pass an empty record, process group, or invalid pid to kill().
    if (!/^[1-9]\d{0,9}$/.test(text) || pid > 0x7fffffff) return Date.now() - Number(info.mtimeMs) > 2000
    try {
      process.kill(pid, 0)
      return false
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ESRCH') return true
      if (code !== 'EPERM' && code !== 'EACCES') throw error
      // Access denied alone says nothing about ownership. Windows may have
      // reassigned a previous boot's PID to a protected system process.
      const seconds = uptime()
      const latest = Math.max(Number(info.birthtimeMs), Number(info.ctimeMs), Number(info.mtimeMs))
      return pid !== process.pid && seconds > 0 && latest > 0 && latest < Date.now() - seconds * 1000 - 60000
    }
  }
  function acquire(path: string): () => void {
    // Keep the exact numeric format used by the desktop launcher.
    function create() {
      try {
        writeFileSync(path, owner, { flag: 'wx', mode: 0o600 })
        return true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        return false
      }
    }
    if (!create()) {
      const old = stat(path)
      if (!old || !stale(path, old)) throw busy
      // Only one contender may replace a stale record. The short-lived claim
      // uses the same protocol in case its owner also stopped unexpectedly.
      const finish = acquire(path + '.recover')
      try {
        if (!same(old, stat(path)) || !stale(path, old)) throw busy
        unlinkSync(path)
        if (!create()) throw busy
      } finally {
        finish()
      }
    }
    const held = stat(path)
    // A creator suspended immediately after opening an empty file might
    // have lost its claim to a replacement while it was still writing.
    if (!held || !held.isFile() || readOwner(path) !== owner) throw busy
    let released = false
    return () => {
      if (released) return
      released = true
      if (same(held, stat(path)) && readOwner(path) === owner) unlinkSync(path)
    }
  }
  return acquire(join(root, name + '.lock'))
}
