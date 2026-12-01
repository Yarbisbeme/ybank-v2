/**
 * Review queue for bank emails (doc 06 §3.3). The DB decides what is pending
 * (inbound_emails.status) and records the movement on confirm (confirm_inbound_email); these
 * helpers only decide what each item says and how it pre-fills the movement form.
 */

/** Emails that still need the person (a badge counts them). */
export const PENDING_REVIEW_STATUSES = ['needs_review', 'unknown_template', 'failed'] as const

/** Reasons the DB stores as codes (the others are already Spanish sentences). */
const REASON_CODES: Record<string, string> = {
  declined: 'El banco rechazó esta operación.',
  schedule_notice: 'Es un aviso de un pago programado, no un movimiento.',
  gmail_forwarding_confirmation: 'Es la confirmación de reenvío de Gmail.',
  paired_with_existing_movement: 'Emparejado con un movimiento que ya existía.',
}

const STATUS_FALLBACK: Record<string, string> = {
  unknown_template: 'Aún no reconocemos este formato de correo.',
  failed: 'No pudimos leer este correo.',
}

export function reasonText(reason: string | null | undefined, status: string): string {
  if (reason) return REASON_CODES[reason] ?? reason
  return STATUS_FALLBACK[status] ?? 'Revísalo antes de registrarlo.'
}

/** The part of the parser's BankEvent the screens use (doc 06 §4). */
export interface ReviewEvent {
  eventType?: string
  amount?: string
  currency?: string
  occurredOn?: string
  accountLast4?: string
  counterpartyLast4?: string
  counterpartyName?: string
  merchant?: string
}

export interface ReviewRow {
  id: string
  status: string
  reason: string | null
  subject: string | null
  received_at: string
  event: unknown
}

export interface ReviewItemView {
  id: string
  /** NULL when the email could not be read: there is no amount to show. */
  amount: number | null
  currency: string
  title: string
  /** YYYY-MM-DD: when it happened per the email, else when the email arrived. */
  date: string
  reason: string
}

export type ReviewItemKind = 'draft' | 'notice'

const NOTICE_ONLY_REASONS = new Set([
  'declined',
  'schedule_notice',
  'gmail_forwarding_confirmation',
  'paired_with_existing_movement',
])

/**
 * Splits pending emails into receipt drafts (movement with an amount to confirm) vs
 * informative notices (declined, scheduled notice, unrecognized template, or failed parse).
 */
export function reviewItemKind(
  row: Pick<ReviewRow, 'status' | 'reason' | 'event'>,
): ReviewItemKind {
  if (row.status === 'failed' || row.status === 'unknown_template') {
    return 'notice'
  }
  if (row.reason && NOTICE_ONLY_REASONS.has(row.reason)) {
    return 'notice'
  }
  const event = asEvent(row.event)
  const amount = event?.amount !== undefined ? Number(event.amount) : null
  if (amount === null || !Number.isFinite(amount)) {
    return 'notice'
  }
  return 'draft'
}

/** Whether a notice supports manual entry (unrecognized or unparsed bank email). */
export function canAnnotateNotice(row: Pick<ReviewRow, 'status' | 'reason'>): boolean {
  return row.status === 'unknown_template' || row.status === 'failed'
}

export function partitionReviewRows(rows: ReviewRow[]): {
  drafts: ReviewRow[]
  notices: ReviewRow[]
} {
  const drafts: ReviewRow[] = []
  const notices: ReviewRow[] = []
  for (const row of rows) {
    if (reviewItemKind(row) === 'draft') drafts.push(row)
    else notices.push(row)
  }
  return { drafts, notices }
}

/** Locks swipe axis only after a clear directional drag so vertical scrolling stays safe. */
export function detectSwipeAxis(
  dx: number,
  dy: number,
): 'horizontal' | 'vertical' | null {
  if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
    return null
  }
  return Math.abs(dx) > Math.abs(dy) * 1.25 ? 'horizontal' : 'vertical'
}

export function resolveSwipeAction(
  dx: number,
  width: number,
  options: { allowRight: boolean },
): 'right' | 'left' | null {
  const threshold = Math.min(110, Math.max(72, width * 0.28))
  if (dx <= -threshold) return 'left'
  if (dx >= threshold && options.allowRight) return 'right'
  return null
}

const asEvent = (event: unknown): ReviewEvent | null =>
  event && typeof event === 'object' ? (event as ReviewEvent) : null

export function reviewItemView(row: ReviewRow): ReviewItemView {
  const event = asEvent(row.event)
  const amount = event?.amount !== undefined ? Number(event.amount) : null
  return {
    id: row.id,
    amount: amount !== null && Number.isFinite(amount) ? amount : null,
    currency: event?.currency ?? 'DOP',
    title: event?.merchant || event?.counterpartyName || row.subject || 'Correo del banco',
    date: event?.occurredOn ?? row.received_at.slice(0, 10),
    reason: reasonText(row.reason, row.status),
  }
}

type MovementType = 'expense' | 'income' | 'transfer'

/** Same mapping the DB uses when it records an email by itself (doc 06 §3.1). */
const TYPE_BY_EVENT: Record<string, MovementType> = {
  purchase: 'expense',
  fee: 'expense',
  bill_payment: 'expense',
  transfer_in: 'income',
  reversal: 'income',
  transfer_out: 'transfer',
  card_payment: 'transfer',
  cash_withdrawal: 'transfer',
}

interface AccountLike {
  id: string
  currency: string
  last_4_digits?: string | null
  is_active?: boolean | null
}

/** The one active account in that currency ending in those digits (own or learned), else ''. */
function accountFor(
  last4: string | undefined,
  currency: string | undefined,
  accounts: AccountLike[],
  aliases: { account_id: string; last4: string }[],
): string {
  if (!last4) return ''
  const byAlias = new Set(aliases.filter((a) => a.last4 === last4).map((a) => a.account_id))
  const matches = accounts.filter(
    (a) =>
      a.is_active !== false &&
      (!currency || a.currency === currency) &&
      (a.last_4_digits === last4 || byAlias.has(a.id)),
  )
  return matches.length === 1 ? matches[0].id : ''
}

export interface ReviewPrefill {
  type: MovementType
  amount: number
  date: string
  account_id: string
  transfer_to_account_id: string | null
  description: string
}

export function prefillFromEvent(
  event: ReviewEvent,
  accounts: AccountLike[],
  aliases: { account_id: string; last4: string }[],
): ReviewPrefill {
  const type = TYPE_BY_EVENT[event.eventType ?? ''] ?? 'expense'
  return {
    type,
    amount: Number(event.amount) || 0,
    date: event.occurredOn ?? '',
    account_id: accountFor(event.accountLast4, event.currency, accounts, aliases),
    transfer_to_account_id:
      type === 'transfer' ? accountFor(event.counterpartyLast4, undefined, accounts, aliases) || null : null,
    description: event.merchant || event.counterpartyName || '',
  }
}
