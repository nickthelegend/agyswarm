type IndexedSkill = { name: string; description: string; source: string; rank: number }
// This self-contained reader also runs in the Linux worker. Only fixed relative
// paths and regular SKILL.md files are inspected, with no scripts or symlinks.
export async function scanSkills(base: string, project: boolean): Promise<IndexedSkill[]> {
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
