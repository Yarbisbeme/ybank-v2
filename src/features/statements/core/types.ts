/**
 * Pure domain contract for statement & spreadsheet imports (Phase A).
 * Kept free of Next.js, React, and Supabase imports so parsers and clients
 * can share the exact same types across web, mobile, and Deno Edge Functions.
 */

export type StatementSourceFormat = 'pdf' | 'xlsx' | 'xls' | 'csv'

export type StatementCurrency = 'DOP' | 'USD'

export type StatementDirection = 'debit' | 'credit'

export type StatementProduct = 'account' | 'credit_card'

export interface StatementLine {
  /** 0-based position within the parsed file; part of deterministic client_id. */
  index: number
  /** Local RD date (YYYY-MM-DD). */
  date: string
  /** Positive decimal string (e.g. "1250.00"); Postgres owns all money arithmetic. */
  amount: string
  direction: StatementDirection
  description: string
  reference?: string | null
}

export interface StatementCardMetadata {
  cutoffDate?: string | null
  dueDate?: string | null
  statementBalancePrimary?: string | null
  statementBalanceSecondary?: string | null
  minimumPaymentPrimary?: string | null
  minimumPaymentSecondary?: string | null
  creditLimit?: string | null
}

export interface NormalizedStatement {
  sourceFormat: StatementSourceFormat
  accountId?: string | null
  bankId?: string | null
  product?: StatementProduct | null
  last4?: string | null
  currency: StatementCurrency
  periodStart: string
  periodEnd: string
  openingBalance?: string | null
  closingBalance?: string | null
  /**
   * What the bank shows at the statement's generation date ("Balance al 11-12-2026"), when the PDF
   * prints it. It is not the period's closing balance: money moved in or out after the period ends.
   */
  currentBalance?: string | null
  /** The day that currentBalance belongs to (the PDF's generation date). */
  currentBalanceDate?: string | null
  cardStatement?: StatementCardMetadata | null
  lines: StatementLine[]
  confidence?: number
  warnings?: string[]
}

/**
 * covered: not in YBank but dated up to the account's balance anchor (when it was created or its
 * latest balance adjustment): already inside that balance, so it is never added.
 */
export type StatementLineMatchStatus = 'matched' | 'matched_tax' | 'missing' | 'covered'

/** The other side of a transfer, already in YBank in another of the person's accounts. */
export interface StatementJoinCandidate {
  transactionId: string
  accountId: string
  accountName: string
  date: string
  description: string | null
}

export interface StatementPreviewLine {
  /** Missing lines: the other side already in YBank (an income for money out, an expense for money in). */
  joinCandidates?: StatementJoinCandidate[]
  /** The only candidate, when no other line wants it: offered already selected. */
  suggestedJoinId?: string | null
  /** The text says transfer / payment to / the person's first name: ask "¿A dónde fue?". */
  looksLikeTransfer?: boolean
  /** Where the person usually sends from this account (money out only). */
  suggestedOwnAccountId?: string | null
  suggestedOwnAccountName?: string | null
  /** The text says it is a card payment: offer "Pago a mi tarjeta". */
  looksLikeCardPayment?: boolean
  /** This payment's DGII tax is the statement line with this index: it is included, never added apart. */
  taxLineIndex?: number
  /** This line is the DGII tax of the payment with this index. */
  taxOfIndex?: number
  /** Money out on one line holding payment + tax: the payment, when it adds up to the cent (to a third party / to a card). */
  netAmount?: string | null
  netAmountCard?: string | null
  index: number
  date: string
  amount: string
  direction: StatementDirection
  description: string
  reference: string | null
  status: StatementLineMatchStatus
  matchedTransactionId: string | null
  /**
   * Matched lines: other movements just as likely (same amount, date distance and words) that read
   * differently. Which one it is cannot be told; it changes no balance.
   */
  alternatives?: string[]
  clientId: string | null
}

export interface StatementPreviewAccount {
  id: string
  name: string
  type: 'checking' | 'savings' | 'credit_card' | 'investment' | 'cash'
  currency: StatementCurrency
  last4: string | null
}

export interface StatementPreviewBalance {
  closingBalance: number
  ybankBalanceAtEnd: number
  difference: number
  projectedDifference: number
  reconciles: boolean
  reconcilesAfterMissing: boolean
}

export interface StatementExtraTransaction {
  id: string
  date: string
  type: 'income' | 'expense' | 'transfer' | 'payment'
  amount: number
  direction: StatementDirection
  description: string
}

export interface StatementPreviewSummary {
  totalLines: number
  matchedCount: number
  matchedTaxCount: number
  missingCount: number
  /** Lines already inside the account's opening balance or latest adjustment. */
  coveredCount?: number
  extraCount: number
}

/** What a new account from this statement would be (phase D), when no account matches. */
export interface StatementNewAccountProposal {
  name: string
  type: 'savings' | 'credit_card'
  bankId: string | null
  bankName: string | null
  institutionId: string | null
  currency: StatementCurrency
  last4: string | null
  /** The balance before the statement's first line (a card: its debt). */
  openingBalance: string | null
  /** Not printed (APAP): computed from the closing balance and the lines. */
  openingComputed: boolean
  historyFrom: string
  creditLimit: string | null
  cutoffDay: number | null
  /** Dual-currency cards cannot be created from a statement yet. */
  isDualCard: boolean
  canCreate: boolean
  /** What the bank shows at the statement's generation date, when the PDF prints it. */
  currentBalance?: string | null
  /** The day that currentBalance belongs to. */
  currentBalanceDate?: string | null
}

/** An archived account the statement's digits belong to (#274): reactivate it, never a duplicate. */
export interface StatementArchivedMatch {
  id: string
  name: string
  type: string
  currency: string
  last4: string | null
}

export interface StatementPreview {
  /** accountStatus 'not_found' only. */
  newAccount?: StatementNewAccountProposal
  /** accountStatus 'not_found' only: an archived account answers to these digits. */
  archivedMatch?: StatementArchivedMatch | null
  account: StatementPreviewAccount | null
  accountStatus: 'matched' | 'not_found'
  /** The day up to which the account's balance already holds everything (opening or latest adjustment). */
  coveredUntil?: string | null
  alreadyImported: boolean
  balance: StatementPreviewBalance | null
  lines: StatementPreviewLine[]
  extraInYbank: StatementExtraTransaction[]
  summary: StatementPreviewSummary
}

export interface StatementAcceptLine {
  index: number
  /** One of the line's joinCandidates: it becomes this transfer, nothing is added. */
  joinTransactionId?: string | null
  /** "It went to (came from) an account of mine" (not a card): a transfer instead of spending or income. */
  ownAccountId?: string | null
  /** A payment to one of the person's cards: a taxed transfer whose tax line is included. */
  cardAccountId?: string | null
  /** A transfer to someone else: a taxed transfer whose tax line is included. */
  thirdParty?: boolean
  categoryId?: string | null
  description?: string | null
}

export interface StatementApplyDecisions {
  accountId?: string | null
  acceptLines: StatementAcceptLine[]
  /** No account matched: create it from the statement (every line becomes its history when acceptLines is empty). */
  createAccount?: { name?: string; type?: 'savings' | 'checking' | 'credit_card'; creditLimit?: string | number }
  /**
   * What the bank shows today (a card: its debt); becomes today's balance adjustment. With a new
   * account it is applied right after its history; with an existing one, after the imported lines.
   */
  currentBalance?: string | number
  /** The day the bank reported that currentBalance; the adjustment is always dated today. */
  currentBalanceDate?: string
  /** The statement came by email (phase F): its inbox notice is resolved with the import. */
  inboundEmailId?: string
  /**
   * With an account chosen by hand: keep the statement's digits as an alias of it (never its
   * current debit card), so the next statement with them finds it alone (#274).
   */
  rememberDigits?: boolean
  recordCardStatement?: boolean
}

export interface StatementApplyResult {
  importId: string
  accountId: string
  addedCount: number
  transactionIds: string[]
  balanceAfter: number
  /** What the account holds now, after today's adjustment when there was one. */
  balanceNow?: number | null
  /** rememberDigits: the digits kept as an alias, or NULL when nothing was kept (#274). */
  rememberedDigits?: string | null
  /** Bank emails still in the inbox with those digits (they are not recorded on their own). */
  pendingEmailsWithDigits?: number
}

/** Column mapping saved for generic spreadsheet (XLSX/CSV) imports. */
export interface SpreadsheetColumnMap {
  headerRow: number
  dateColumn: string
  descriptionColumn: string
  amountColumn?: string | null
  debitColumn?: string | null
  creditColumn?: string | null
  referenceColumn?: string | null
  dateFormat?: 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY'
}
