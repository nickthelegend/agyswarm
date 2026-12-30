import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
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
  writeFileSync(file + '.tmp', JSON.stringify(stored), { mode: 0o600 })
  renameSync(file + '.tmp', file)
}
export function lock(root: string, name = 'server') {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const file = join(root, name + '.lock')
  const take = () => writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 })
  try {
    take()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    const pid = Number(readFileSync(file, 'utf8'))
    try {
      process.kill(pid, 0)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ESRCH') {
        unlinkSync(file)
        take()
        return () => unlinkSync(file)
      }
      throw e
    }
    throw new Error(name + ' is busy. Check the other AgySwarm terminal.')
  }
  return () => unlinkSync(file)
}
