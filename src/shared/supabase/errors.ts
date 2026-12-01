/**
 * Database errors carry a stable key for i18n (migration 20261130240000_error_keys.sql):
 *   message = 'ybank.<snake_case>'  key, used as is by the translation catalogs
 *   details = JSON of parameters     names match the catalog placeholders ({last4}, {currency}…)
 *   hint    = Spanish text           fallback while a screen does not translate yet
 * Errors that are not keyed (network, auth, constraint) keep their own message.
 */

export interface AppError {
  /** 'ybank.<snake_case>', or null for errors that are not keyed. */
  key: string | null
  params: Record<string, unknown>
  /** What to show today: the Spanish fallback for keyed errors, the message otherwise. */
  text: string
}

interface ErrorLike {
  message?: string | null
  details?: string | null
  hint?: string | null
}

const KEY = /^ybank\.[a-z0-9_]+$/

export function readDbError(error: ErrorLike | null | undefined): AppError {
  const message = error?.message ?? 'Error desconocido'
  if (!KEY.test(message)) return { key: null, params: {}, text: message }
  let params: Record<string, unknown> = {}
  try {
    const parsed: unknown = error?.details ? JSON.parse(error.details) : {}
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) params = parsed as Record<string, unknown>
  } catch {
    // Not JSON: no parameters.
  }
  return { key: message, params, text: error?.hint || message }
}

/** The text to show for a database error today (Spanish fallback for keyed errors). */
export function dbErrorText(error: ErrorLike | null | undefined): string {
  return readDbError(error).text
}
