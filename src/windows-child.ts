// Executed only *inside* the target Windows user's logon session. All Git,
// tar, MCP and model processes inherit that token, never the desktop user's.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir, userInfo } from 'node:os'
import { once } from 'node:events'
import { scanSkills } from './skill-reader.mjs'

async function run() {
  const [action, id, ...flags] = process.argv.slice(2)
  const home = homedir()
  if (!/^Agy-[a-f0-9]{16}$/i.test(userInfo().username) || !home || !/^(?:-|[a-f0-9]{32})$/.test(id))
    throw Error()
  const root = join(home, '.agyswarm-turn-' + id)
  const cwd = id === '-' ? home : join(root, 'work')
  const env = { ...process.env, HOME: home, AGY_CLI_DISABLE_AUTO_UPDATE: 'true', GIT_TERMINAL_PROMPT: '0' }
  if (action === 'cli') {
    const child = spawn(join(import.meta.dirname, 'agy.exe'), flags, {
      cwd,
      env,
      windowsHide: true,
      stdio: 'inherit',
    })
    const [code] = await once(child, 'exit')
    process.exitCode = code ?? 125
    return
  }
  if (action === 'skills') {
    console.log(JSON.stringify(await scanSkills(home, false)))
    return
  }
  if (id === '-') throw Error()
  if (action === 'cleanup') {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
    return
  }
  // Resolve Git before entering any worker-controlled checkout.
  const gitExe = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
    .filter(Boolean)
    .map((dir) => join(dir!, 'Git', 'cmd', 'git.exe'))
    .find((path) => existsSync(path))
  if (!gitExe) throw Error()
  const git = (args: string[], index?: string) =>
    execFileSync(
      gitExe,
      [
        '-c',
        'core.hooksPath=NUL',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.symlinks=false',
        ...args,
      ],
      {
        cwd,
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: {
          ...env,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: 'NUL',
          ...(index ? { GIT_INDEX_FILE: index } : {}),
        },
      },
    )
  if (action === 'unpack') {
    mkdirSync(root)
    try {
      mkdirSync(cwd)
      execFileSync(join(process.env.SystemRoot!, 'System32', 'tar.exe'), ['-xf', '-'], {
        cwd,
        windowsHide: true,
        stdio: ['inherit', 'ignore', 'ignore'],
      })
      if (existsSync(join(cwd, '.git'))) throw Error()
      git(['init', '-q', '--template='])
      mkdirSync(join(cwd, '.git', 'info'), { recursive: true })
      writeFileSync(
        join(cwd, '.git', 'info', 'attributes'),
        '* -text -filter -ident -working-tree-encoding !diff\n',
      )
      git(['add', '-f', '-A', '--', '.'])
      git([
        '-c',
        'user.name=AgySwarm',
        '-c',
        'user.email=worker@localhost',
        'commit',
        '-qm',
        'baseline',
        '--allow-empty',
      ])
      console.log(id + '\n' + git(['rev-parse', 'HEAD']).toString().trim())
      return
    } catch (err) {
      rmSync(root, { recursive: true, force: true })
      throw err
    }
  }
  if (action !== 'changes' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(flags[0])) throw Error()
  const index = join(root, 'index')
  git(['read-tree', flags[0]], index)
  git(['add', '-A', '--', '.'], index)
  const files = git(['ls-tree', '-z', '-rl', git(['write-tree'], index).toString().trim()], index)
    .toString()
    .split('\0')
  let total = 0
  if (files.length > 40001) throw Error()
  for (const row of files.slice(0, -1)) {
    const size = /^100(?:644|755) blob [a-f0-9]+ +(\d+)\t/.exec(row)
    if (!size || (total += Number(size[1])) > 128 * 1024 * 1024) throw Error()
  }
  process.stdout.write(
    git(
      [
        'diff',
        '--cached',
        '--binary',
        '--full-index',
        '--no-color',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        '--src-prefix=a/',
        '--dst-prefix=b/',
        flags[0],
        '--',
      ],
      index,
    ),
  )
}
run().catch(() => {
  console.error(
    'Windows worker could not complete the operation. Check Git, disk space and the worker profile.',
  )
  process.exitCode = 125
})
