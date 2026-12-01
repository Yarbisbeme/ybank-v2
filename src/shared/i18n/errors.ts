/**
 * Errors as catalog references (i18n phase 4): a key inside the "errors" section plus its params,
 * so each app words them in its language. Pure: the server (Server Actions) and the clients (web
 * hooks, future mobile apps) share it. `text` is what to show when there is no key: the
 * database's or the provider's own message, never hidden.
 */
import type { ZodError } from 'zod'
import { readDbError } from '@/shared/supabase/errors'
import { CATALOGS } from './catalogs'

export interface ErrorRef {
  /** e.g. 'db.account_not_found', 'validation.amountPositive'; null when the app has no words for it. */
  key: string | null
  params: Record<string, string>
  text: string
}

type ErrorSection = 'validation' | 'db' | 'auth' | 'action'
type SectionKey<S extends ErrorSection> = keyof (typeof CATALOGS)['es']['errors'][S] & string

// Spanish is the reference catalog; the catalog test keeps every language with the same keys.
const known = (section: ErrorSection, name: string) =>
  Object.prototype.hasOwnProperty.call(CATALOGS.es.errors[section], name)

const plain = (params: unknown): Record<string, string> => {
  const out: Record<string, string> = {}
  if (params && typeof params === 'object' && !Array.isArray(params)) {
    for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
      if (typeof value === 'string' || typeof value === 'number') out[key] = String(value)
    }
  }
  return out
}

/** A key of ours (an action's own check). */
export function errorRef<S extends ErrorSection>(
  key: `${S}.${SectionKey<S>}`,
  params: Record<string, string> = {},
): ErrorRef {
  return { key, params, text: '' }
}

/** A database error: its code (details.code = 'ybank.<name>') when the catalog knows it. */
export function dbErrorRef(error: { message?: string | null; details?: string | null } | null | undefined): ErrorRef {
  const { key, params, text } = readDbError(error)
  const name = key?.replace(/^ybank\./, '') ?? null
  return name && known('db', name)
    ? { key: `db.${name}`, params: plain(params), text }
    : { key: null, params: {}, text }
}

/** A failed schema: our messages are keys of the validation section; zod's own are "invalid". */
export function zodErrorRef(error: ZodError): ErrorRef {
  const message = error.issues[0]?.message ?? ''
  return { key: `validation.${known('validation', message) ? message : 'invalid'}`, params: {}, text: message }
}

/** A Supabase Auth error by its code; unknown codes keep the provider's message. */
export function authErrorRef(error: { code?: string | null; message?: string | null }): ErrorRef {
  const code = error.code ?? ''
  return known('auth', code)
    ? { key: `auth.${code}`, params: {}, text: error.message ?? '' }
    : { key: null, params: {}, text: error.message ?? '' }
}
