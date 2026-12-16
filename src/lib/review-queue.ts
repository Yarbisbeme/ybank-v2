import { rdDateOf } from './rd-date'
import { sourceAmountForDestination } from './transfer-amount'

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
  forwarded_email: 'Lo reenviaste tú: revisa los datos antes de registrarlo.',
  account_statement: 'Es un estado de cuenta, no un movimiento.',
  statement_received: 'Llegó tu estado de cuenta: ábrelo para revisarlo.',
  email_too_large: 'Pesa demasiado y no pudimos leerlo. Si trae tu estado de cuenta, descárgalo y súbelo en «Importar estado».',
  paired_with_existing_movement: 'Emparejado con un movimiento que ya existía.',
  repeat_of_deleted_movement: 'Es otro aviso de un movimiento que borraste.',
}

const STATUS_FALLBACK: Record<string, string> = {
  unknown_template: 'Aún no reconocemos este formato de correo.',
  failed: 'No pudimos leer este correo.',
}

export function reasonText(reason: string | null | undefined, status: string): string {
  if (reason) return REASON_CODES[reason] ?? reason
  return STATUS_FALLBACK[status] ?? 'Revísalo antes de registrarlo.'
}

const CODE = /^[a-z0-9_]+$/

export interface ReviewReason {
  /** Catalog key (inbox.reasons.<code>); null for an old Spanish sentence with no code. */
  code: string | null
  params: Record<string, string>
  /** What to show when a language has no words for the code: the DB's own (Spanish) text. */
  text: string
}

/**
 * Why an email is in the inbox, for any language (doc 07 P7): the DB's reason_code and
 * reason_params when it has them; older rows fall back to their reason (when it is a code) or to
 * their status.
 */
export function reviewReason(
  row: Pick<ReviewRow, 'status' | 'reason'> & Partial<Pick<ReviewRow, 'reason_code' | 'reason_params'>>,
): ReviewReason {
  const text = reasonText(row.reason, row.status)
  const legacy = row.reason && CODE.test(row.reason) ? row.reason : null
  const code = row.reason_code ?? legacy ?? (row.reason ? null : row.status)
  const params: Record<string, string> = {}
  if (row.reason_params && typeof row.reason_params === 'object' && !Array.isArray(row.reason_params)) {
    for (const [key, value] of Object.entries(row.reason_params as Record<string, unknown>)) {
      if (typeof value === 'string' || typeof value === 'number') params[key] = String(value)
    }
  }
  return { code, params, text }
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
  /** The sending bank's adapter code (institutions.bank_code). */
  bankId?: string
}

export interface ReviewRow {
  id: string
  status: string
  reason: string | null
  /** The reason as a catalog code and its params (migration 20261130240000). */
  reason_code?: string | null
  reason_params?: unknown
  subject: string | null
  received_at: string
  event: unknown
  /** Which bank sent it (a statement by email says whose PDF it is before it is read). */
  bank_id?: string | null
}

export interface ReviewItemView {
  id: string
  /** NULL when the email could not be read: there is no amount to show. */
  amount: number | null
  currency: string
  /** Null when the email names nothing: the screen says \"bank email\" in its language. */
  title: string | null
  /** YYYY-MM-DD: when it happened per the email, else when the email arrived. */
  date: string
  reason: ReviewReason
  /** What it would be recorded as, from the bank's notice: the receipt signs its amount by it. */
  type: MovementType
}

export type ReviewItemKind = 'draft' | 'notice' | 'statement'

const NOTICE_ONLY_REASONS = new Set([
  'declined',
  'schedule_notice',
  'gmail_forwarding_confirmation',
  'paired_with_existing_movement',
  'repeat_of_deleted_movement',
  'account_statement',
  'email_too_large',
])

/**
 * Splits pending emails into receipt drafts (movement with an amount to confirm) vs
 * informative notices (declined, scheduled notice, unrecognized template, or failed parse).
 */
export function reviewItemKind(
  row: Pick<ReviewRow, 'status' | 'reason' | 'event'> & Partial<Pick<ReviewRow, 'reason_code'>>,
): ReviewItemKind {
  // A statement by email (phase F): its own group, opened in Importar, never a movement.
  if ((row.reason_code ?? row.reason) === 'statement_received' && row.status === 'needs_review') return 'statement'
  if (row.status === 'failed' || row.status === 'unknown_template') {
    return 'notice'
  }
  const code = row.reason_code ?? row.reason
  if (code && NOTICE_ONLY_REASONS.has(code)) {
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

const asParams = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}

function outgoingEmailIdOf(row: ReviewRow): string | null {
  if (row.reason_code !== 'own_transfer_to_confirm') return null
  const id = asParams(row.reason_params).outgoingEmailId
  return typeof id === 'string' && id ? id : null
}

export function partitionReviewRows(rows: ReviewRow[]): {
  drafts: ReviewRow[]
  notices: ReviewRow[]
  statements: ReviewRow[]
} {
  const drafts: ReviewRow[] = []
  const notices: ReviewRow[] = []
  const statements: ReviewRow[] = []
  for (const row of rows) {
    const kind = reviewItemKind(row)
    if (kind === 'draft') drafts.push(row)
    else if (kind === 'statement') statements.push(row)
    else notices.push(row)
  }
  const pairedOutgoingIds = new Set(
    drafts.map(outgoingEmailIdOf).filter((id): id is string => id !== null),
  )
  if (pairedOutgoingIds.size === 0) {
    return { drafts, notices, statements }
  }
  const deferred = drafts.filter((d) => pairedOutgoingIds.has(d.id))
  const orderedDrafts = [...drafts.filter((d) => !pairedOutgoingIds.has(d.id)), ...deferred]
  return { drafts: orderedDrafts, notices, statements }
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

export const asEvent = (event: unknown): ReviewEvent | null =>
  event && typeof event === 'object' ? (event as ReviewEvent) : null

export function reviewItemView(row: ReviewRow): ReviewItemView {
  const event = asEvent(row.event)
  const amount = event?.amount !== undefined ? Number(event.amount) : null
  return {
    id: row.id,
    amount: amount !== null && Number.isFinite(amount) ? amount : null,
    currency: event?.currency ?? 'DOP',
    title: event?.merchant || event?.counterpartyName || row.subject || null,
    date: event?.occurredOn ?? rdDateOf(row.received_at),
    reason: reviewReason(row),
    type: TYPE_BY_EVENT[event?.eventType ?? ''] ?? 'expense',
  }
}

/** Same sign as a row in Movimientos: money in +, money out −, a transfer none. */
export function receiptSign(type: MovementType): 'positive' | 'negative' | 'none' {
  return type === 'income' ? 'positive' : type === 'expense' ? 'negative' : 'none'
}

export type MovementType = 'expense' | 'income' | 'transfer'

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
  // Money that arrives and needs the user (certificate interest or principal): income by default;
  // the user switches to a transfer when it came from an account they track.
  informative: 'income',
}

interface AccountLike {
  id: string
  name?: string | null
  currency: string
  type?: string | null
  last_4_digits?: string | null
  is_active?: boolean | null
  institution?: { bank_code?: string | null; name?: string | null } | null
}

/**
 * The email names no account: the person's only active checking/savings account at the sending
 * bank in that currency (the rule ingest_find_bank_account applies in the DB), else ''.
 */
function accountAtBank(bankId: string | undefined, currency: string | undefined, accounts: AccountLike[]): string {
  if (!bankId) return ''
  const matches = accounts.filter(
    (a) =>
      a.is_active !== false &&
      (a.type === 'savings' || a.type === 'checking') &&
      (!currency || a.currency === currency) &&
      a.institution?.bank_code === bankId,
  )
  return matches.length === 1 ? matches[0].id : ''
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
  /** DOP per USD, only for a transfer between currencies: the form shows it and saves it. */
  exchange_rate?: number
}

/**
 * A card payment names the card in accountLast4 and the account the money left in
 * counterpartyLast4 (every bank parser, and the DB when it records one by itself). The form
 * needs them the other way round: the money leaves the account and arrives at the card. Read
 * as a plain transfer, a dollar payment from pesos went from the card to the savings account:
 * it raised the card's debt and added the payment to the savings (staging, 2026-12-07).
 *
 * The email gives what reached the card, in the card's currency, but the form takes what left
 * the account. Between currencies the bank's rate is not in the email, so the pesos are
 * computed at the app's rate and the rate goes with them: the form then reads "Llegan US$ …"
 * and the person corrects the rate if the bank used another. Without a rate the amount stays
 * empty: typing the dollars into a peso field recorded US$ 35 as RD$ 35 (staging, 2026-12-07).
 */
function cardPaymentPrefill(
  event: ReviewEvent,
  accounts: AccountLike[],
  aliases: { account_id: string; last4: string }[],
  rate: number | null,
): ReviewPrefill {
  const card = accountFor(event.accountLast4, event.currency, accounts, aliases)
  const source = accountFor(event.counterpartyLast4, undefined, accounts, aliases)
  const sourceCurrency = accounts.find((a) => a.id === source)?.currency
  const paid = Number(event.amount) || 0
  const base = {
    type: 'transfer' as const,
    date: event.occurredOn ?? '',
    account_id: source,
    transfer_to_account_id: card || null,
    description: event.merchant || event.counterpartyName || '',
  }
  if (!sourceCurrency || !event.currency || sourceCurrency === event.currency) return { ...base, amount: paid }
  if (!rate || rate <= 0) return { ...base, amount: 0 }
  return {
    ...base,
    amount: sourceAmountForDestination(paid, rate, sourceCurrency, event.currency),
    exchange_rate: rate,
  }
}

export function prefillFromEvent(
  event: ReviewEvent,
  accounts: AccountLike[],
  aliases: { account_id: string; last4: string }[],
  rate: number | null = null,
): ReviewPrefill {
  if (event.eventType === 'card_payment') return cardPaymentPrefill(event, accounts, aliases, rate)
  const type = TYPE_BY_EVENT[event.eventType ?? ''] ?? 'expense'
  return {
    type,
    amount: Number(event.amount) || 0,
    date: event.occurredOn ?? '',
    account_id:
      accountFor(event.accountLast4, event.currency, accounts, aliases) ||
      (event.accountLast4 ? '' : accountAtBank(event.bankId, event.currency, accounts)),
    transfer_to_account_id:
      type === 'transfer' ? accountFor(event.counterpartyLast4, undefined, accounts, aliases) || null : null,
    description: event.merchant || event.counterpartyName || '',
  }
}

export interface OwnAccountConfirmation {
  /** The beneficiary nickname the email names ("ana apap"). */
  nickname: string
  /** The bank the nickname names, when it names exactly one. */
  bankName: string | null
  amount: number
  currency: string
  date: string
  /** '' when it cannot be told: the person picks it. */
  sourceAccountId: string
  /** The DB's suggestion when the person can use it, else ''. */
  destinationAccountId: string
}

/**
 * "¿Es tu cuenta?" (doc 06 §5.6): a transfer to a nickname the DB thinks is one of the person's
 * own accounts. Null for any other email.
 */
export function ownAccountConfirmation(
  row: ReviewRow,
  accounts: AccountLike[],
  aliases: { account_id: string; last4: string }[],
): OwnAccountConfirmation | null {
  if (row.reason_code !== 'own_account_to_confirm') return null
  const event = asEvent(row.event)
  const amount = Number(event?.amount)
  if (!event || !Number.isFinite(amount) || amount <= 0) return null
  const params =
    row.reason_params && typeof row.reason_params === 'object' ? (row.reason_params as Record<string, unknown>) : {}
  const currency = event.currency ?? 'DOP'
  const sourceAccountId =
    accountFor(event.accountLast4, currency, accounts, aliases) ||
    (event.accountLast4 ? '' : accountAtBank(event.bankId, currency, accounts))
  const suggested = typeof params.suggestedAccountId === 'string' ? params.suggestedAccountId : ''
  const usable = accounts.some(
    (a) => a.id === suggested && a.is_active !== false && a.currency === currency && a.id !== sourceAccountId,
  )
  return {
    nickname: typeof params.nickname === 'string' ? params.nickname : event.counterpartyName ?? '',
    bankName: typeof params.bankName === 'string' ? params.bankName : null,
    amount,
    currency,
    date: event.occurredOn ?? rdDateOf(row.received_at),
    sourceAccountId,
    destinationAccountId: usable ? suggested : '',
  }
}

/**
 * What confirm_inbound_email records: "Sí, es mía" is a transfer between the two accounts (the DB
 * then learns the nickname); "No, es de otra persona" (destination null) is a transfer out.
 */
export function ownAccountPayload(
  confirmation: Pick<OwnAccountConfirmation, 'nickname' | 'amount' | 'date' | 'sourceAccountId'>,
  destinationAccountId: string | null,
) {
  return {
    type: 'transfer' as const,
    accountId: confirmation.sourceAccountId,
    destinationAccountId,
    amount: confirmation.amount,
    date: confirmation.date,
    note: confirmation.nickname,
  }
}

export interface OwnTransferConfirmation {
  amount: number
  currency: string
  /** Arrival date of the incoming email. */
  date: string
  /** Date of the outgoing transfer (from reason_params.date, else arrival date). */
  sentDate: string
  sourceAccountId: string
  sourceAccountName: string
  destinationAccountId: string
  destinationAccountName: string
  /**
   * transaction: recorded as a third party, becomes the transfer; outgoing_email: still waiting in
   * the inbox; linked_transfer: already a transfer to this account, sent 2-7 days before (W1).
   */
  sourceKind: 'transaction' | 'outgoing_email' | 'linked_transfer'
  transactionId: string | null
  outgoingEmailId: string | null
}

/**
 * "¿Es tu transferencia?" (doc 06 §5.9 E2/E3): an incoming transfer matching an outgoing transfer
 * whose destination was unknown (recorded as third party, or still waiting in the inbox).
 */
export function ownTransferConfirmation(
  row: ReviewRow,
  accounts: AccountLike[],
): OwnTransferConfirmation | null {
  if (row.reason_code !== 'own_transfer_to_confirm') return null
  const event = asEvent(row.event)
  const amount = Number(event?.amount)
  if (!event || !Number.isFinite(amount) || amount <= 0) return null

  const params = asParams(row.reason_params)
  const sourceId = typeof params.sourceAccountId === 'string' ? params.sourceAccountId : ''
  const destId = typeof params.destinationAccountId === 'string' ? params.destinationAccountId : ''
  if (!sourceId || !destId || sourceId === destId) return null

  const sourceAcc = accounts.find((a) => a.id === sourceId && a.is_active !== false)
  const destAcc = accounts.find((a) => a.id === destId && a.is_active !== false)
  if (!sourceAcc || !destAcc) return null

  const transactionId = typeof params.transactionId === 'string' && params.transactionId ? params.transactionId : null
  const outgoingEmailId = typeof params.outgoingEmailId === 'string' && params.outgoingEmailId ? params.outgoingEmailId : null
  if (!transactionId && !outgoingEmailId) return null

  const date = event.occurredOn ?? rdDateOf(row.received_at)
  const sentDate = typeof params.date === 'string' && params.date ? params.date : date
  const paramSourceName = typeof params.sourceAccountName === 'string' ? params.sourceAccountName : ''

  return {
    amount,
    currency: event.currency ?? 'DOP',
    date,
    sentDate,
    sourceAccountId: sourceAcc.id,
    sourceAccountName: sourceAcc.name || paramSourceName,
    destinationAccountId: destAcc.id,
    destinationAccountName: destAcc.name || '',
    sourceKind: transactionId ? (params.linked === true ? 'linked_transfer' : 'transaction') : 'outgoing_email',
    transactionId,
    outgoingEmailId,
  }
}

/** Prefills the movement form as a standalone income when the user answers "No, es otro ingreso". */
export function otherIncomePrefill(
  row: ReviewRow,
  confirmation: Pick<OwnTransferConfirmation, 'amount' | 'date' | 'destinationAccountId'>,
): ReviewPrefill {
  const event = asEvent(row.event)
  return {
    type: 'income',
    amount: confirmation.amount,
    date: confirmation.date,
    account_id: confirmation.destinationAccountId,
    transfer_to_account_id: null,
    description: event?.counterpartyName || event?.merchant || '',
  }
}

export interface TransferDestinationConfirmation {
  amount: number
  currency: string
  date: string
  sourceAccountId: string
  sourceAccountName: string
  bankName: string | null
  note: string
  /**
   * The own account the DB suggests (#136: where this source most often transferred to), '' when
   * there is none or the person cannot use it. Only preselected: nothing is recorded without them.
   */
  suggestedAccountId: string
  suggestedAccountName: string
}

/**
 * "¿A dónde fue?" (doc 06 §5.9 E1/E5): an outgoing bank transfer naming no destination at all.
 * Null for any other email.
 */
export function transferDestinationConfirmation(
  row: ReviewRow,
  accounts: AccountLike[],
  aliases: { account_id: string; last4: string }[],
): TransferDestinationConfirmation | null {
  if (row.reason_code !== 'transfer_destination_unknown') return null
  const event = asEvent(row.event)
  const amount = Number(event?.amount)
  if (!event || !Number.isFinite(amount) || amount <= 0) return null

  const params = asParams(row.reason_params)
  const currency = event.currency ?? 'DOP'
  const paramSourceId = typeof params.sourceAccountId === 'string' ? params.sourceAccountId : ''
  const resolvedSourceId =
    (paramSourceId && accounts.some((a) => a.id === paramSourceId && a.is_active !== false) ? paramSourceId : '') ||
    accountFor(event.accountLast4, currency, accounts, aliases) ||
    (event.accountLast4 ? '' : accountAtBank(event.bankId, currency, accounts))

  const sourceAcc = accounts.find((a) => a.id === resolvedSourceId && a.is_active !== false)
  const paramSourceName = typeof params.sourceAccountName === 'string' ? params.sourceAccountName : ''
  const suggestedId = typeof params.suggestedAccountId === 'string' ? params.suggestedAccountId : ''
  const suggested = suggestedId
    ? accounts.find(
        (a) => a.id === suggestedId && a.is_active !== false && a.currency === currency && a.id !== sourceAcc?.id,
      )
    : undefined

  return {
    amount,
    currency,
    date: event.occurredOn ?? rdDateOf(row.received_at),
    sourceAccountId: sourceAcc?.id ?? '',
    sourceAccountName: sourceAcc?.name || paramSourceName,
    bankName: sourceAcc?.institution?.name ?? null,
    note: event.counterpartyName || event.merchant || '',
    // Usable only if it is still active, in this currency and not the source; named as the
    // person calls it today (it may have been renamed since the DB looked).
    suggestedAccountId: suggested?.id ?? '',
    suggestedAccountName: suggested?.name ?? '',
  }
}

export function transferDestinationPayload(
  confirmation: Pick<TransferDestinationConfirmation, 'amount' | 'date' | 'sourceAccountId' | 'note'>,
  destinationAccountId: string | null,
) {
  return {
    type: 'transfer' as const,
    accountId: confirmation.sourceAccountId,
    destinationAccountId,
    amount: confirmation.amount,
    date: confirmation.date,
    note: confirmation.note,
  }
}

export interface TransferDestinationUIState {
  headingTarget: string
  mode: 'suggested' | 'chosen' | 'none'
  chosenName: string | null
  canConfirm: boolean
}

/** Keeps header, body question, and CTA synchronized with the currently chosen destination account. */
export function resolveTransferDestinationState(
  confirmation: Pick<TransferDestinationConfirmation, 'suggestedAccountId' | 'suggestedAccountName'>,
  selectedDestinationId: string,
  accounts: { id: string; name?: string | null }[],
): TransferDestinationUIState {
  const chosenAccount = selectedDestinationId
    ? accounts.find((a) => a.id === selectedDestinationId)
    : undefined
  const isSuggested =
    Boolean(confirmation.suggestedAccountId) && selectedDestinationId === confirmation.suggestedAccountId
  const chosenName = isSuggested
    ? confirmation.suggestedAccountName || chosenAccount?.name || null
    : chosenAccount?.name || null

  if (!chosenName) {
    return {
      headingTarget: '?',
      mode: 'none',
      chosenName: null,
      canConfirm: false,
    }
  }

  return {
    headingTarget: `${chosenName}?`,
    mode: isSuggested ? 'suggested' : 'chosen',
    chosenName,
    canConfirm: true,
  }
}

export interface ReviewPreviewItem extends Omit<ReviewItemView, 'reason' | 'type'> {
  /** The sending bank's name, or null when the email does not say which. */
  bankName: string | null
  /** Money coming in or going out; null when the email does not say (no sign is shown). */
  direction: 'in' | 'out' | null
}

/**
 * "Por revisar" on Inicio (tablet and desktop): the newest emails that still do not count in the
 * figures, and how many there are. Rows arrive newest first (usePendingReviews).
 */
export function reviewPreview(
  rows: ReviewRow[],
  banks: { bank_code?: string | null; name?: string | null }[],
  limit = 3,
): { total: number; items: ReviewPreviewItem[] } {
  return {
    total: rows.length,
    items: rows.slice(0, limit).map((row) => {
      const { id, amount, currency, title, date } = reviewItemView(row)
      const event = asEvent(row.event)
      const type = event?.eventType ? TYPE_BY_EVENT[event.eventType] : undefined
      const bank = event?.bankId ? banks.find((b) => b.bank_code === event.bankId) : undefined
      return {
        id,
        amount,
        currency,
        title,
        date,
        bankName: bank?.name ?? null,
        direction: amount === null || !type ? null : type === 'income' ? 'in' : 'out',
      }
    }),
  }
}
