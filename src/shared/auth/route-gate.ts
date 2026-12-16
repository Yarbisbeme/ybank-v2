/**
 * Routing decisions for the proxy, kept pure so they can be unit-tested.
 *
 * The proxy is only a UX gate that works offline (it never calls Supabase).
 * Real authorization is RLS plus the getUser() check in the dashboard layout.
 */

const PROTECTED_PREFIXES = ['/dashboard', '/accounts', '/transactions', '/settings', '/onboarding']
const AUTH_PREFIXES = ['/sign-in', '/sign-up']

/**
 * A Supabase session cookie: `sb-<ref>-auth-token`, or its chunks `.0`, `.1`…
 * Excludes `sb-<ref>-auth-token-code-verifier`, the temporary PKCE cookie of an
 * OAuth sign-in that has not finished; it is NOT a session.
 */
export function isSessionCookie(name: string): boolean {
  return /^sb-[^.]+-auth-token(\.\d+)?$/.test(name)
}

/** Every Supabase auth cookie (session chunks and PKCE verifier). */
export function isSupabaseAuthCookie(name: string): boolean {
  return /^sb-[^.]+-auth-token/.test(name)
}

const matches = (path: string, prefixes: string[]) =>
  prefixes.some((p) => path === p || path.startsWith(`${p}/`))

export type GateDecision =
  | { action: 'next'; clearCookies: string[] }
  | { action: 'redirect'; to: string; clearCookies: string[] }

export function decideRoute(input: {
  path: string
  search: URLSearchParams
  cookieNames: string[]
  /** HTTP method; only page loads (GET/HEAD) are redirected. */
  method?: string
}): GateDecision {
  const { path, search, cookieNames } = input

  // Server Actions are POSTs to the page's own path. Right after Google sign-in the session
  // cookie already exists, so the action posted from /sign-in was redirected to /dashboard and
  // never got its answer: the button spun until a reload (prod, 2026-12-08). Only navigations
  // are gated; anything else reaches its handler, which checks the session itself.
  if (input.method && input.method !== 'GET' && input.method !== 'HEAD') {
    return { action: 'next', clearCookies: [] }
  }
  const hasSession = cookieNames.some(isSessionCookie)
  const isProtected = matches(path, PROTECTED_PREFIXES)
  const isAuthRoute = matches(path, AUTH_PREFIXES)

  // Supabase falls back to the Site URL (the landing page) when the requested
  // redirect is not in its allow-list; finish the sign-in instead of dropping it.
  // A recovery link whose redirect Supabase did not allow lands here too: finish it on
  // /auth/confirm, signed in or not, so the person still gets to set the new password.
  if (path === '/' && search.has('token_hash')) {
    return { action: 'redirect', to: `/auth/confirm?${search.toString()}`, clearCookies: [] }
  }
  if (path === '/' && search.has('code')) {
    return { action: 'redirect', to: `/auth/callback?${search.toString()}`, clearCookies: [] }
  }

  // The dashboard layout sends users here with ?error= when the server rejected
  // the session. Never bounce them back to /dashboard (that was an infinite
  // redirect loop); drop the stale auth cookies so the next attempt is clean.
  if (isAuthRoute && search.has('error')) {
    return { action: 'next', clearCookies: cookieNames.filter(isSupabaseAuthCookie) }
  }

  // The landing page is for people who are not in yet; signed-in users who land
  // on it (a shared link, a bookmark) go straight to their Inicio.
  if (hasSession && (isAuthRoute || path === '/')) {
    return { action: 'redirect', to: '/dashboard', clearCookies: [] }
  }
  if (!hasSession && isProtected) return { action: 'redirect', to: '/sign-in', clearCookies: [] }
  return { action: 'next', clearCookies: [] }
}
