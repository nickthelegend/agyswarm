// Keep each profile's MCP configuration inside the official CLI. Never return
// the command/URL column, config files, or raw tool diagnostics to a client.
import cp from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { agyBin, profileEnv, type Runner } from './agy.js'
import { dockerCommand } from './docker.js'

export type McpRequest = {
  op: 'add' | 'enable' | 'disable' | 'remove'
  name: string
  url?: string
  command?: string
  args?: string[]
}
type Skill = { name: string; description: string; source: string }
type IndexedSkill = Skill & { rank: number }
export type Extensions = {
  skills: Skill[]
  servers: { name: string; enabled: boolean }[]
  warning?: string
}

const serverName = /^[a-zA-Z0-9_][a-zA-Z0-9._:-]{0,119}$/
const skillName = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/

// This self-contained reader also runs in the Linux worker. Only fixed relative
// paths and regular SKILL.md files are inspected, with no scripts or symlinks.
async function scanSkills(base: string, project: boolean): Promise<IndexedSkill[]> {
  const { lstat, open, readdir } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const items: IndexedSkill[] = []
  const folders: [string, number][] = project
    ? [
        ['.agents/skills', 2],
        ['.agent/skills', 3],
      ]
    : [
        ['.gemini/antigravity-cli/skills', 0],
        ['.gemini/skills', 1],
        ['.gemini/config/skills', 4],
        ['.agents/skills', 5],
      ]
  async function directory(dir: string) {
    return (await lstat(dir).catch(() => null))?.isDirectory()
  }
  async function metadata(dir: string) {
    const file = join(dir, 'SKILL.md')
    const info = await lstat(file).catch(() => null)
    if (!info?.isFile() || info.nlink > 1) return
    const input = await open(file, 'r')
    try {
      const opened = await input.stat()
      if (opened.dev !== info.dev || opened.ino !== info.ino || !opened.isFile() || opened.nlink > 1) return
      const buf = Buffer.alloc(8192)
      const { bytesRead } = await input.read(buf, 0, buf.length, 0)
      const text = buf
        .toString('utf8', 0, bytesRead)
        .replace(/^\uFEFF/, '')
        .replace(/\r\n/g, '\n')
      return /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text)?.[1]
    } finally {
      await input.close()
    }
  }
  function unquote(s: string) {
    return s.trim().replace(/^(["'])(.*)\1$/, '$2')
  }
  for (const [location, rank] of folders) {
    let root = base
    for (const segment of location.split('/')) {
      root = join(root, segment)
      if (!(await directory(root))) {
        root = ''
        break
      }
    }
    if (!root) continue
    const entries = await readdir(root, { withFileTypes: true })
    for (const entry of entries.slice(0, 512)) {
      if (!entry.isDirectory() || items.length >= 256) continue
      const folder = join(root, entry.name)
      let header = await metadata(folder).catch(() => undefined)
      if (!header) {
        const versions = await readdir(folder, { withFileTypes: true }).catch(() => [])
        const choices = versions
          .filter((e) => e.isDirectory() && /^(?:stable|v?\d+\.\d+\.\d+)$/.test(e.name))
          .map((e) => e.name)
          .sort((a, b) =>
            a === 'stable'
              ? -1
              : b === 'stable'
                ? 1
                : b.replace(/^v/, '').localeCompare(a.replace(/^v/, ''), 'en', { numeric: true }),
          )
        if (choices.length) header = await metadata(join(folder, choices[0])).catch(() => undefined)
      }
      if (!header || /^disable-slash-command:[ \t]*true\b/im.test(header)) continue
      const name = unquote(/^name:[ \t]*(.*)$/m.exec(header)?.[1] || entry.name)
      const description = unquote(
        (/^description:[ \t]*(.*(?:\n[ \t]+.*)*)/m.exec(header)?.[1] || '')
          .replace(/^[>|][-+]?\s*/, '')
          .replace(/\s+/g, ' '),
      ).slice(0, 1024)
      if (description) items.push({ name, description, source: project ? 'Project' : 'Profile', rank })
    }
  }
  return items
}

async function run(home: string, runner: Runner, flags: string[], scan = false) {
  if (!isAbsolute(home)) throw new Error('Choose a valid session folder.')
  const docker = runner === 'docker'
  const { bin, args } = docker ? dockerCommand(home, undefined, false) : { bin: agyBin(), args: [] }
  if (!docker) await mkdir(join(home, 'tmp'), { recursive: true, mode: 0o700 })
  if (scan) {
    if (!docker) throw new Error('Expected a Docker session.')
    // The script is our own compiled reader. No prompt, path, or user input is
    // interpolated into its source. The host never sees the volume's contents.
    args.splice(
      -1,
      1,
      'node',
      '--input-type=module',
      '-e',
      'console.log(JSON.stringify(await (' + scanSkills.toString() + ')(process.env.HOME, false)))',
    )
  }
  return new Promise<string>((resolve, reject) => {
    const child = cp.execFile(
      bin,
      [...args, ...flags],
      {
        cwd: home,
        env: docker ? undefined : profileEnv(home),
        timeout: 15_000,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
        encoding: 'utf8',
      },
      (err, stdout) => {
        if (err)
          reject(new Error('Antigravity could not run this command. Check the session and CLI version.'))
        else resolve(stripVTControlCharacters(stdout))
      },
    )
    child.stdin?.end()
  })
}

// https://antigravity.google/docs/mcp/ lists the CLI operations. agy 1.5.20
// prints NAME TYPE STATUS COMMAND/URL. Ignore fields after the first three.
function serversFrom(report: string): Extensions['servers'] {
  if (/^No MCP servers configured\.?$/i.test(report.trim())) return []
  const servers: Extensions['servers'] = []
  for (const line of report.split(/\r?\n/)) {
    const row = /^\s*(\S+)\s+(?:stdio|https?|sse|streamable-http)\s+(enabled|disabled)(?:\s|$)/i.exec(line)
    if (row && serverName.test(row[1]))
      servers.push({ name: row[1], enabled: row[2].toLowerCase() === 'enabled' })
  }
  if (!servers.length) throw new Error('Unexpected MCP listing.')
  return servers
}

export async function listExtensions(home: string, runner: Runner, projectRoot: string): Promise<Extensions> {
  const [project, personal, mcp] = await Promise.allSettled([
    projectRoot && isAbsolute(projectRoot) ? scanSkills(projectRoot, true) : Promise.resolve([]),
    runner === 'docker'
      ? run(home, runner, [], true).then((out) => {
          const rows = JSON.parse(out)
          if (!Array.isArray(rows)) throw new Error('Unexpected skill listing.')
          return rows as IndexedSkill[]
        })
      : isAbsolute(home)
        ? scanSkills(home, false)
        : Promise.resolve([]),
    run(home, runner, ['mcp', 'list']).then(serversFrom),
  ])
  const rows = [project, personal].flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  const skills = new Map<string, Skill>()
  for (const item of rows.filter(Boolean).sort((a, b) => a.rank - b.rank)) {
    if (
      typeof item.name !== 'string' ||
      !skillName.test(item.name) ||
      skills.has(item.name) ||
      typeof item.description !== 'string'
    )
      continue
    skills.set(item.name, {
      name: item.name,
      source: item.source === 'Project' ? 'Project' : 'Profile',
      description: stripVTControlCharacters(item.description)
        .replace(/[\u0000-\u001F]/g, ' ')
        .slice(0, 1024),
    })
  }
  const warnings: string[] = []
  if (project.status === 'rejected') warnings.push('Could not read project skills.')
  if (personal.status === 'rejected') warnings.push('Could not read profile skills.')
  if (mcp.status === 'rejected')
    warnings.push('Could not list MCP servers. Check the session and CLI version.')
  return {
    skills: [...skills.values()].sort((a, b) => a.name.localeCompare(b.name)),
    servers: mcp.status === 'fulfilled' ? mcp.value : [],
    ...(warnings.length && { warning: warnings.join(' ') }),
  }
}

function sensitive(text: string) {
  const credentials =
    /(?:^|[^a-z0-9])(?:authorization|bearer|password|passwd|secret|credentials?|(?:api|access|private)[_-]?key|(?:(?:access|refresh|auth)[_-]?)?token|client[_-]?secret)(?:[\s:=/]|$)/i
  const configFlags = /(?:^|\s)-(?:e|H|-(?:env|headers?))(?:[\s=]|$)/i
  const token = /(?:sk-|gh[pousr]_|github_pat_|AIza|ya29\.)[\w-]{10,}|[a-z][\w+.-]*:\/\/[^\s/]+@/i
  return credentials.test(text) || configFlags.test(text) || token.test(text)
}

function mcpArgs(request: McpRequest) {
  const { op, name, url, command, args = [] } = request
  if (typeof name !== 'string' || !serverName.test(name))
    throw new Error(
      'Use up to 120 letters, numbers, dots, colons, hyphens or underscores for the server name.',
    )
  if (Object.keys(request).some((key) => !['op', 'name', 'url', 'command', 'args'].includes(key)))
    throw new Error('MCP registration accepts no headers, credentials or environment settings.')
  if (!Array.isArray(args) || args.length > 100) throw new Error('Pass an array of up to 100 MCP arguments.')
  if (op === 'enable' || op === 'disable' || op === 'remove') {
    if (url || command || args.length) throw new Error('Only the MCP server name is needed for this action.')
    return ['mcp', op, name]
  }
  if (op !== 'add') throw new Error('Unsupported MCP operation.')
  if (url) {
    const endpoint = typeof url === 'string' && url.length <= 2048 ? URL.parse(url) : null
    if (
      command ||
      args.length ||
      !endpoint ||
      !/^https:\/\//i.test(url) ||
      endpoint.protocol !== 'https:' ||
      endpoint.username ||
      endpoint.password ||
      /[\s?#\\]/.test(url) ||
      sensitive(url)
    )
      throw new Error('Use an HTTPS endpoint without credentials, query parameters or fragments.')
    return ['mcp', 'add', '--type', 'http', name, url]
  }
  const executable = typeof command === 'string' ? command.split(/[\\/]/).at(-1) : ''
  if (
    !command ||
    !executable ||
    command.length > 1024 ||
    command.includes('://') ||
    !/^[a-zA-Z0-9_./\\:-][a-zA-Z0-9_./\\: ()-]*$/.test(command) ||
    command.startsWith('-') ||
    !/^[a-zA-Z0-9_][\w.-]*$/.test(executable) ||
    /^(?:sh|bash|zsh|fish|dash|cmd|powershell|pwsh|env|osascript)(?:\.exe)?$/i.test(executable)
  )
    throw new Error('Use a trusted executable and pass its arguments separately, without a shell.')
  if (
    args.some(
      (arg) =>
        typeof arg !== 'string' ||
        arg.length > 2048 ||
        /[\u0000-\u001F]/.test(arg) ||
        sensitive(arg) ||
        /^(?:--eval|-c|--command)$/i.test(arg),
    )
  )
    throw new Error('Provide plain MCP arguments without credentials, headers or inline commands.')
  return ['mcp', 'add', '--type', 'stdio', name, '--', command, ...args]
}

export async function changeMcp(home: string, runner: Runner, request: McpRequest): Promise<void> {
  await run(home, runner, mcpArgs(request))
}
