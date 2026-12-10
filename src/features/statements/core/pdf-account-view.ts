import type { NormalizedStatement, StatementCurrency, StatementPreview } from './types.ts'

/**
 * Phase D, component 1 (owner 2026-12-09): a bank PDF says whose it is. YBank reads its bank and
 * digits in the browser and Postgres finds the account (statement_resolve_account, never by bank
 * alone when the paper has digits). These helpers only decide what the screen does with that.
 * Pure: no React, no Supabase.
 */

/**
 * The statement to compare: the one in the currency of the account in focus (a dual card's PDF
 * has one per currency), else the first. Sent without an account: the PDF decides, so a statement
 * of another account is never compared against the one in focus.
 */
export function statementForFocus(statements: NormalizedStatement[], focusCurrency: StatementCurrency): NormalizedStatement {
  const statement = statements.find((s) => s.currency === focusCurrency) ?? statements[0]
  return { ...statement, accountId: null }
}

export type PdfAccountOutcome =
  | { kind: 'same' }
  /** Another of the person's accounts: the screen moves to it and says so in one line. */
  | { kind: 'switched'; accountId: string }
  /** No account of the person has these digits: phase D offers to create it (component 2). */
  | { kind: 'not_found' }

export function pdfAccountOutcome(
  preview: Pick<StatementPreview, 'accountStatus'> & { account: { id: string } | null },
  focusedAccountId: string,
): PdfAccountOutcome {
  if (preview.accountStatus === 'not_found' || !preview.account) return { kind: 'not_found' }
  return preview.account.id === focusedAccountId ? { kind: 'same' } : { kind: 'switched', accountId: preview.account.id }
}

export interface PaperBank {
  name: string
  bank_code?: string | null
  brand_color_primary?: string | null
  brand_color_secondary?: string | null
  logo_url?: string | null
  card_pattern?: string | null
}

/** The card as the paper says it: its bank's look, its type and digits; no name, no balance. */
export interface PaperCard {
  bankName: string
  color: string | null
  secondaryColor: string | null
  logoUrl: string | null
  pattern: string | null
  last4: string | null
  currency: StatementCurrency
  accountType: 'savings' | 'credit_card'
}

/** NULL for a bank YBank does not know: no card is invented. */
export function paperCardOf(statement: NormalizedStatement, banks: PaperBank[]): PaperCard | null {
  const bank = banks.find((b) => b.bank_code && b.bank_code === statement.bankId)
  if (!bank) return null
  return {
    bankName: bank.name,
    color: bank.brand_color_primary ?? null,
    secondaryColor: bank.brand_color_secondary ?? null,
    logoUrl: bank.logo_url ?? null,
    pattern: bank.card_pattern ?? null,
    last4: statement.last4 ?? null,
    currency: statement.currency,
    accountType: statement.product === 'credit_card' ? 'credit_card' : 'savings',
  }
}

/**
 * «Recordar que 9012 también es BHD Ahorro» (owner 2026-12-09): offered, already ticked, when the
 * person chose the account by hand and the paper carries other digits (a new plastic). Postgres
 * keeps them as an alias of the account, never as its current debit card (rememberDigits).
 */
export function offerRememberDigits(statementLast4: string | null | undefined, account: { last_4_digits?: string | null }): boolean {
  if (!statementLast4 || !/^\d{4}$/.test(statementLast4)) return false
  return statementLast4 !== account.last_4_digits
}
