import { asEvent, type ReviewRow } from './review-queue'

/**
 * «Ya tienes este movimiento. ¿Es el mismo?» (doc 06 §5.10). The DB decides what looks alike
 * (inbox_matches) and joins it; these helpers only decide what the Buzón shows and says.
 */
export interface InboxMatch {
  transaction_id: string
  /** same: that very movement; arrival: what arrived was recorded alone, this email is what left. */
  how: 'same' | 'arrival'
  type: string
  amount: number
  currency: string
  date: string
  description: string | null
  account_id: string
  transfer_to_account_id: string | null
  category_id: string | null
  origin: string
}

const ARRIVES = new Set(['transfer_in', 'reversal'])

const NOTICE_TITLES = {
  purchase: 'purchase',
  fee: 'fee',
  bill_payment: 'payment',
  transfer_out: 'left',
  cash_withdrawal: 'withdrawal',
  card_payment: 'cardPayment',
  transfer_in: 'arrived',
  reversal: 'returned',
} as const

export type NoticeTitleKey = (typeof NOTICE_TITLES)[keyof typeof NOTICE_TITLES] | 'purchaseAt'

/** What the bank's notice says happened, e.g. «Compra de DOP 350.00 en Comedor Ana». */
export function noticeTitle(row: ReviewRow): { key: NoticeTitleKey; merchant: string } {
  const event = asEvent(row.event)
  const key = NOTICE_TITLES[(event?.eventType ?? '') as keyof typeof NOTICE_TITLES] ?? 'left'
  const merchant = event?.merchant?.trim() ?? ''
  return { key: key === 'purchase' && merchant ? 'purchaseAt' : key, merchant }
}

/** The notice tells of money that came in. */
export function isArrivalNotice(row: ReviewRow | undefined): boolean {
  return ARRIVES.has(asEvent(row?.event)?.eventType ?? '')
}

/** Whether the paper goes into the card (money that arrived in it) or comes out of it. */
export function entersCard(row: ReviewRow, match: InboxMatch): boolean {
  if (match.how === 'arrival' || match.type === 'income') return true
  return isArrivalNotice(row) && match.transfer_to_account_id !== null
}

/** The account whose card the question shows. */
export function matchAccountId(row: ReviewRow, match: InboxMatch): string {
  return match.type !== 'income' && entersCard(row, match) && match.transfer_to_account_id
    ? match.transfer_to_account_id
    : match.account_id
}

const outgoingOf = (row: ReviewRow): string | null => {
  if (row.reason_code !== 'own_transfer_to_confirm') return null
  const params = row.reason_params as Record<string, unknown> | null
  return typeof params?.outgoingEmailId === 'string' ? params.outgoingEmailId : null
}

/**
 * What left and what arrived of one transfer, both waiting, are one question: the sending email
 * steps back while the arrival asks for both.
 */
export function withoutPairedOutgoing<T extends ReviewRow>(rows: T[]): T[] {
  const paired = new Set(rows.map(outgoingOf).filter((id) => id !== null))
  return paired.size === 0 ? rows : rows.filter((row) => !paired.has(row.id))
}

export interface AnsweredNotice {
  /** The emails just answered; the first one is the one on screen. */
  rows: ReviewRow[]
  matches: InboxMatch[]
  /** Its place in the pile, so «1 de 3» does not change under the person. */
  at: number
}

/** The answered email stays where it was, with its Undo, until the person moves on. */
export function withAnswered(drafts: ReviewRow[], answered: AnsweredNotice | null): ReviewRow[] {
  if (!answered) return drafts
  const rest = drafts.filter((row) => !answered.rows.some((r) => r.id === row.id))
  return [...rest.slice(0, answered.at), answered.rows[0], ...rest.slice(answered.at)]
}
