import { readFileSync } from 'node:fs'
import type { Edition } from './model.js'

// Read the installed package, never the selected project's manifest. Editions
// choose onboarding defaults. Profile history always selects its original runner.
export function readEdition(file = new URL('../../package.json', import.meta.url)): Edition | undefined {
  const { agyswarmEdition } = JSON.parse(readFileSync(file, 'utf8'))
  if (agyswarmEdition === undefined || ['standalone', 'wsl', 'docker'].includes(agyswarmEdition))
    return agyswarmEdition
  throw new Error('Unknown AgySwarm edition. Reinstall AgySwarm.')
}
