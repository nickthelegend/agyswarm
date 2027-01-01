export const maxSignInLength = 16384

/** Revalidate at the receiving end before presenting a link to the user. */
export function isGoogleSignInUrl(value: string): boolean {
  if (
    typeof value !== 'string' ||
    value.length > maxSignInLength ||
    !/^https:\/\/(?:accounts\.google\.com|antigravity\.google(?:\.com)?)\//i.test(value) ||
    /[\s\p{C}\\#<>"`]/u.test(value)
  )
    return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.username || url.password || url.port) return false
  for (const key of url.searchParams.keys()) {
    // OAuth state and PKCE challenges are part of the outbound sign-in link.
    // A returned authorization code or private verifier is never a sign-in link.
    if (
      /^(?:code|authcode|authorizationcode|codeverifier|devicecode|clientsecret|password|credential|authorization|.*token)$/i.test(
        key.replace(/[-_]/g, ''),
      )
    )
      return false
  }
  if (url.hostname === 'accounts.google.com') {
    return /^\/(?:o\/oauth2\/(?:v2\/)?auth|signin(?:\/oauth[\w/-]*)?|ServiceLogin|AccountChooser)\/?$/.test(
      url.pathname,
    )
  }
  return /^\/(?:cli\/|api\/)?(?:auth|oauth2?|authorize|sign-?in|log-?in)(?:\/[\w-]+)*\/?$/i.test(url.pathname)
}
