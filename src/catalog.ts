// Metadata for exact, documented model names. Only agy models can establish
// availability for a real account. Never infer entitlement or a fallback here.
// https://antigravity.google/docs/models/
// https://antigravity.google/docs/cli/headless/
type ModelInfo = { name: string; window?: string; efforts?: string[]; fixed?: string }

const standard = ['low', 'medium', 'high']
const extra = [...standard, 'xhigh']
const families: Record<string, ModelInfo> = {
  'gemini-4-neon': { name: 'Gemini Neon', window: '512K', efforts: extra },
  'gemini-4-carbon': { name: 'Gemini Carbon', efforts: standard },
  'gemini-helium': { name: 'Gemini Helium', window: '512K', efforts: extra },
  'gemini-4-hydrogen': { name: 'Gemini Hydrogen', efforts: extra },
  'gemini-pro-orchestrator-neon': { name: 'Orchestrator (Neon)', efforts: [] },
  'gemini-pro-orchestrator': { name: 'Orchestrator (Carbon)', efforts: [] },
  'gemini-4-argon': { name: 'Gemini Argon', efforts: ['medium', 'high'] },
}

export function describeModel(model: string): ModelInfo | undefined {
  const value = model.trim().toLowerCase()
  for (const [id, info] of Object.entries(families)) {
    if (value === id || value === info.name.toLowerCase()) return info
    if (!value.startsWith(id + '-')) continue
    const fixed = value.slice(id.length + 1)
    if (info.efforts?.includes(fixed)) return { ...info, fixed }
  }
}

export function modelEffort(model: string, effort: string) {
  const info = describeModel(model)
  if (!effort || !info?.efforts) return effort
  if (info.fixed) {
    if (info.fixed !== effort)
      throw new Error(
        'The selected model already sets effort to ' +
          info.fixed +
          '. Choose a different model or use its default effort.',
      )
    return ''
  }
  if (!info.efforts.includes(effort))
    throw new Error('Choose a supported effort for ' + info.name + ' or use its default.')
  return effort
}
