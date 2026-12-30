import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const helper = fileURLToPath(new URL('../../runtime/AgySwarmProfiles.exe', import.meta.url))
const exec = promisify(execFile)
export const userPattern = /^Agy-[0-9a-f]{16}$/i

export function requireWindowsHelper() {
  if (process.platform !== 'win32' || !existsSync(helper))
    throw new Error('Install the Windows desktop edition to use Windows profiles.')
}

function base(home: string) {
  requireWindowsHelper()
  if (!isAbsolute(home) || !/[\\/]profiles[\\/][0-9a-f]{16}$/.test(home))
    throw new Error('Invalid Windows worker directory.')
  return { bin: helper, cwd: home }
}

export function windowsCommand(home: string, cli: string, task = '-', action = 'cli') {
  if (task !== '-' && !/^[0-9a-f]{32}$/.test(task)) throw new Error('Invalid Windows task folder.')
  return { ...base(home), env: process.env, args: ['worker', home, cli, action, task] }
}

export async function manageAccount(home: string, action: 'create' | 'remove') {
  const { bin, cwd } = base(home)
  try {
    // The engine requests setup only before it has a Windows username.
    // That explicit signal permits recovery of an interrupted legacy creation.
    const { stdout } = await exec(bin, [action === 'create' ? 'setup' : action, home], {
      cwd,
      timeout: 180000,
      windowsHide: true,
      maxBuffer: 4096,
    })
    if (action === 'remove') return
    const user = stdout.trim()
    if (!userPattern.test(user)) throw new Error('Invalid response.')
    return user
  } catch (e) {
    const message = (e as { stderr?: string }).stderr?.trim()
    throw new Error(
      message && /^[\p{L}\d .,():’'-]{1,240}$/u.test(message)
        ? message
        : 'Windows could not ' +
            action +
            ' the worker account. Check administrator approval and local account policy, then retry.',
    )
  }
}
