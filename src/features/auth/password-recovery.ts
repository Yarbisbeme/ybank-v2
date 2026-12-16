/**
 * Password recovery rules (audit A9), kept pure so they can be unit-tested.
 *
 * Pure functions, no imports from Next, React or Supabase.
 */

/** What the "Recuperar contraseña" screen shows after asking for the link. */
export type RecoveryRequestOutcome = 'sent' | 'rate_limited' | 'failed'

const RATE_LIMIT_CODES = new Set(['over_email_send_rate_limit', 'over_request_rate_limit'])

/**
 * Maps Supabase's answer to the screen's message. Supabase answers an unknown email exactly like
 * a known one, and so do we: "sent" never says whether the account exists.
 */
export function recoveryRequestOutcome(error: { code?: string | null; status?: number | null } | null): RecoveryRequestOutcome {
  if (!error) return 'sent'
  if ((error.code && RATE_LIMIT_CODES.has(error.code)) || error.status === 429) return 'rate_limited'
  return 'failed'
}

/** The link a recovery email opens, read from /auth/confirm's query. */
export type RecoveryLink =
  | { kind: 'token_hash'; tokenHash: string }
  | { kind: 'code'; code: string }

/**
 * `token_hash` comes from the email template (works in any browser). `code` comes from Supabase's
 * default template, a PKCE exchange that only works in the browser that asked for the link; it is
 * kept so recovery works before the template is changed.
 */
export function recoveryLinkFromParams(params: URLSearchParams): RecoveryLink | null {
  const tokenHash = params.get('token_hash')?.trim()
  if (tokenHash) return params.get('type') === 'recovery' ? { kind: 'token_hash', tokenHash } : null
  const code = params.get('code')?.trim()
  return code ? { kind: 'code', code } : null
}
