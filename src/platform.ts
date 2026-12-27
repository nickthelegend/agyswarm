import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
const exec = promisify(execFile)
const os = process.platform
const ps = ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command']

export async function pickFolder() {
  try {
    if (os === 'darwin')
      return (
        await exec('osascript', ['-e', 'POSIX path of (choose folder with prompt "Choose a Git repository")'])
      ).stdout.trimEnd()
    if (os === 'win32')
      return (
        await exec(
          'powershell.exe',
          [
            ...ps,
            '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = "Choose a Git repository"; if ($d.ShowDialog() -eq "OK") { $d.SelectedPath }',
          ],
          { windowsHide: true },
        )
      ).stdout.trimEnd()
    return (await exec('zenity', ['--file-selection', '--directory'])).stdout.trimEnd()
  } catch (e) {
    if ((e as Error).message.includes('(-128)')) return ''
    throw new Error('Could not open the folder picker. Paste the full repository path.')
  }
}

export async function loginTerminal(id: string, root: string, pipe?: string, manual = true) {
  if (!/^[a-f0-9]{16}$/.test(id)) throw new Error('Unknown session.')
  const cli = fileURLToPath(new URL('./cli.js', import.meta.url))
  const args = [process.execPath, cli, 'login', id, '--home', root]
  if (pipe) args.push(...(manual ? ['--manual'] : []), '--notify', pipe)
  if (os === 'darwin') {
    // Terminal opens a new shell, which would otherwise lose explicit runtime and context choices.
    const overrides = ['DOCKER_CONTEXT', 'AGYSWARM_AGY_BIN']
      .filter((key) => process.env[key])
      .map((key) => key + '=' + process.env[key])
    if (overrides.length) args.unshift('/usr/bin/env', ...overrides)
    const script = [
      'on run argv',
      'set cmd to ""',
      'repeat with a in argv',
      'set cmd to cmd & " " & quoted form of a',
      'end repeat',
      'tell application "Terminal"',
      'activate',
      'do script cmd',
      'end tell',
      'end run',
    ].join('\n')
    await exec('osascript', ['-e', script, '--', ...args])
  } else {
    if (os === 'win32') {
      // Start-Process creates a real Windows console. Paths travel as environment
      // data, never as executable PowerShell syntax. Keep errors visible.
      const extra = pipe ? (manual ? ' --manual' : '') + ' --notify $env:SWARM_PIPE' : ''
      const script =
        'Start-Process -FilePath powershell.exe -ArgumentList @("-NoLogo","-NoProfile","-NoExit","-Command","& $env:SWARM_NODE $env:SWARM_ENTRY login $env:SWARM_ID --home $env:SWARM_DATA' +
        extra +
        '")'
      const escaped = script.replaceAll('$env:', '`$env:')
      await exec('powershell.exe', [...ps, escaped], {
        windowsHide: true,
        env: {
          ...process.env,
          SWARM_NODE: args[0],
          SWARM_ENTRY: cli,
          SWARM_ID: id,
          SWARM_DATA: root,
          SWARM_PIPE: pipe,
        },
      })
      return
    }
    // Each flag passes the remaining arguments verbatim. Never build a shell
    // command from the home path or IPC socket, and never launch two logins.
    const terminals = [
      ['x-terminal-emulator', '-e'],
      ['gnome-terminal', '--'],
      ['ptyxis', '--'],
      ['konsole', '-e'],
      ['xfce4-terminal', '--execute'],
      ['alacritty', '-e'],
      ['xterm', '-e'],
    ]
    for (const [bin, flag] of terminals) {
      try {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(bin, [flag, ...args], { detached: true, stdio: 'ignore' })
          child.once('error', reject)
          child.once('spawn', () => {
            child.unref()
            resolve()
          })
        })
        return
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException
        if (code !== 'ENOENT' && code !== 'EACCES') throw error
      }
    }
    throw new Error(`No supported terminal found. Run agyswarm login ${id} in your terminal.`)
  }
}

export function openBrowser(url: string) {
  // Some xdg-open implementations stay alive until the browser exits. Don't
  // let an external browser hold the desktop server or its lock open on quit.
  const bin = os === 'win32' ? 'rundll32.exe' : os === 'darwin' ? 'open' : 'xdg-open'
  const args = os === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url]
  return new Promise<void>((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error('Could not open the browser.'))))
    child.unref()
  })
}
