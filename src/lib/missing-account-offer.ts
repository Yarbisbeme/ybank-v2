/**
 * Buzón (owner 2026-12-08): a bank email for an account YBank does not have active. The DB adds
 * to its reason_params (ingest_missing_account_hint) an archived account of the person with those
 * digits, or the bank to create one at. The person always presses the button: nothing is
 * reactivated or created on its own.
 */
export type MissingAccountOffer =
  /** "Reactivar {accountName} y registrar" */
  | { kind: 'reactivate'; accountId: string; accountName: string }
  /** It was reactivated since: "Registrar en {accountName}" */
  | { kind: 'retry'; accountId: string; accountName: string }
  /** "Crear cuenta {bankName} …{last4}": the form comes filled; the balance is the person's. */
  | { kind: 'create'; institutionId: string; bankName: string; last4: string | null; currency: string }

const MISSING_ACCOUNT_CODES = new Set(['account_not_found_by_digits', 'account_missing_in_email'])

interface RowLike {
  reason_code?: string | null
  reason_params?: unknown
  event?: unknown
}

interface AccountLike {
  id: string
  name?: string | null
  is_active?: boolean | null
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const asObject = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}

export function missingAccountOffer(row: RowLike, accounts: AccountLike[]): MissingAccountOffer | null {
  if (!row.reason_code || !MISSING_ACCOUNT_CODES.has(row.reason_code)) return null
  const params = asObject(row.reason_params)
  const event = asObject(row.event)

  const archivedId = text(params.archivedAccountId)
  if (archivedId) {
    const active = accounts.find((a) => a.id === archivedId && a.is_active !== false)
    const name = text(active?.name) || text(params.archivedAccountName)
    if (active) return { kind: 'retry', accountId: archivedId, accountName: name }
    return { kind: 'reactivate', accountId: archivedId, accountName: name }
  }

  const institutionId = text(params.institutionId)
  const bankName = text(params.bankName)
  if (!institutionId || !bankName) return null
  return {
    kind: 'create',
    institutionId,
    bankName,
    last4: text(params.last4) || text(event.accountLast4) || null,
    currency: text(params.currency) || text(event.currency) || 'DOP',
  }
}
