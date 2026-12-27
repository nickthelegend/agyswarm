import { useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { Problem } from './ui.js'

export const LINK_POLL = 1500
export const LINK_LIMIT = 10 * 60_000

/** The link comes from CLI output, so only a Google address becomes clickable. */
export function isGoogleLink(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && /(^|\.)(google\.com|google)$/.test(hostname)
  } catch {
    return false
  }
}

/**
 * The one-time sign-in link lives in memory and nowhere else.
 * With `automatic`, Google reports back to the CLI by itself and there is no code to paste.
 */
export function BrowserLink({ url, automatic }: { url: string; automatic?: boolean }) {
  const [copy, setCopy] = useState<'done' | 'failed'>()
  const open = (
    <a
      className={'button' + (automatic ? ' primary' : '')}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      <ExternalLink size={16} aria-hidden="true" />
      Open Google sign-in
    </a>
  )
  return (
    <>
      <div className="actions">
        {automatic && open}
        <button
          type="button"
          className={'button' + (automatic ? '' : ' primary')}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url)
              setCopy('done')
            } catch {
              setCopy('failed')
            }
          }}
        >
          {copy === 'done' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          {copy === 'done' ? 'Link copied' : 'Copy Google link'}
        </button>
        {!automatic && open}
      </div>
      <p className="sr" role="status">
        {copy === 'done' ? 'Link copied' : ''}
      </p>
      {copy === 'failed' && (
        <Problem>Copying is blocked. Right-click Open Google sign-in to copy its link.</Problem>
      )}
      {automatic ? (
        <p className="quiet">Use any browser on this computer. Never share the link.</p>
      ) : (
        <ol className="link-steps">
          <li>Open the link in your own browser. Never share it.</li>
          <li>Paste Google’s code only into the official CLI terminal.</li>
        </ol>
      )}
    </>
  )
}
