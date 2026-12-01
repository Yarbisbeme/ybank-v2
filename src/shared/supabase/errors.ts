/**
 * Database errors carry a stable code for i18n (migration 20261130240000_error_keys.sql):
 *   message = the Spanish text (readable as is: a client that does not translate still works)
 *   details = {"code": "ybank.<snake_case>", "params": {...}}
 *             code: the catalog key, used as is; params: named like its placeholders
 * Errors without a code (network, auth, constraints) keep only their message.
 */

export interface AppError {
  /** 'ybank.<snake_case>', or null for errors without a code. */
  key: string | null
  params: Record<string, unknown>
  /** What to show without translating: the error's own (Spanish) message. */
  text: string
}

interface ErrorLike {
  message?: string | null
  details?: string | null
}

const KEY = /^ybank\.[a-z0-9_]+$/

export function readDbError(error: ErrorLike | null | undefined): AppError {
  const text = error?.message || 'Error desconocido'
  try {
    const parsed: unknown = error?.details ? JSON.parse(error.details) : null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const { code, params } = parsed as { code?: unknown; params?: unknown }
      if (typeof code === 'string' && KEY.test(code)) {
        const safeParams = params && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>) : {}
        return { key: code, params: safeParams, text }
      }
    }
  } catch {
    // details is not JSON: an error without a code.
  }
  return { key: null, params: {}, text }
}

/** The text to show for a database error without translating it. */
export function dbErrorText(error: ErrorLike | null | undefined): string {
  return readDbError(error).text
}
