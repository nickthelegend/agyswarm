import { useLayoutEffect, useRef } from 'react'
import type { State } from '../src/model.js'
import { call, useAction } from './api.js'
import { Problem, Spinner } from './ui.js'

export type CliInstall = NonNullable<State['cliInstall']>

const phases: Record<CliInstall['phase'], string> = {
  downloading: 'Downloading',
  verifying: 'Verifying',
  installing: 'Installing',
}

const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1)
function speed(bytes: number) {
  if (bytes >= 1e6) return megabytes(bytes) + ' MB/s'
  if (bytes >= 1e3) return Math.round(bytes / 1e3) + ' KB/s'
  return Math.ceil(bytes) + ' B/s'
}

function estimate(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  if (minutes >= 60) return Math.round(minutes / 60) + 'h'
  if (minutes >= 10 || !remainder) return Math.round(seconds / 60) + 'm'
  return (minutes ? minutes + 'm ' : '') + remainder + 's'
}

/** The install as the server reports it. Anything it doesn't know is left out, never guessed. */
export function InstallProgress({ progress, name }: { progress: CliInstall; name?: string }) {
  const { phase, received, total, bytesPerSecond } = progress
  const { busy, error, run } = useAction()
  const root = useRef<HTMLDivElement>(null)
  const downloading = phase === 'downloading'
  // Only a download can be measured. Verifying and installing have no known length.
  const size = downloading && total ? total : undefined
  const percent = size && Math.min(100, Math.floor((received / size) * 100))
  const remaining = size ? size - received : 0

  // The button that was pressed is gone, so this takes its focus. Focus elsewhere is left alone.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) root.current?.focus({ preventScroll: true })
  }, [phase])

  return (
    <div
      className="cli-progress"
      data-testid="install-progress"
      role="group"
      aria-label="Antigravity CLI installation"
      tabIndex={-1}
      ref={root}
    >
      <p className="cli-progress-head">
        <b role="status">{phases[phase] + (name ? ' ' + name : '')}</b>
        {percent != null && <span>{percent}%</span>}
      </p>
      <div
        className={'cli-progress-bar' + (percent == null ? ' unknown' : '')}
        role="progressbar"
        aria-label={phases[phase] + ' Antigravity CLI'}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={
          size ? megabytes(received) + ' of ' + megabytes(size) + ' MB (' + percent + '%)' : undefined
        }
      >
        <i style={percent == null ? undefined : { width: percent + '%' }} />
      </div>
      {downloading && (
        <>
          <p className="cli-progress-stats">
            <span>
              {(size ? megabytes(received) + ' / ' + megabytes(size) : megabytes(received)) + ' MB'}
            </span>
            {bytesPerSecond != null && <span>{speed(bytesPerSecond)}</span>}
          </p>
          {remaining > 0 && (
            <p className="cli-progress-stats">
              <span>{megabytes(remaining)} MB left</span>
              {!!bytesPerSecond && <span>About {estimate(Math.ceil(remaining / bytesPerSecond))}</span>}
            </p>
          )}
          <Problem>{error}</Problem>
          <div className="actions">
            {/* Stays focusable while busy, so the keyboard keeps its place. */}
            <button
              type="button"
              className="button"
              data-testid="install-cancel"
              aria-disabled={!!busy}
              onClick={() => void run('cancel', () => call('cancel-install-cli', {}))}
            >
              {busy && <Spinner />}
              Cancel download
            </button>
          </div>
        </>
      )}
    </div>
  )
}
