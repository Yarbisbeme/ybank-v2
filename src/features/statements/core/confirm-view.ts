import { decimalToCents } from './review-view.ts'

export type StatementConfirmOutcome = 'reconciled' | 'no_closing' | 'difference'

export interface StatementConfirmViewInput {
  accountType: string
  balanceAfter: number
  closingBalance?: string | number | null
  matchedCount?: number
  coveredCount?: number
}

export interface StatementConfirmView {
  outcome: StatementConfirmOutcome
  closingBalance: number | null
  differenceAmount: number | null
  showAchievement: boolean
  animateMark: boolean
  alreadyInYbankCount: number
  isCreditCard: boolean
}

/**
 * Resolves the honest closing confirmation state from Postgres-computed balanceAfter
 * and the statement's optional closingBalance using integer-cent comparison.
 */
export function buildStatementConfirmView(
  input: StatementConfirmViewInput,
): StatementConfirmView {
  const alreadyInYbankCount = (input.matchedCount ?? 0) + (input.coveredCount ?? 0)
  const isCreditCard = input.accountType === 'credit_card'

  const rawClosing =
    input.closingBalance == null ? '' : String(input.closingBalance).trim()
  if (!rawClosing) {
    return {
      outcome: 'no_closing',
      closingBalance: null,
      differenceAmount: null,
      showAchievement: false,
      animateMark: false,
      alreadyInYbankCount,
      isCreditCard,
    }
  }

  const afterCents = decimalToCents(input.balanceAfter)
  const closingCents = decimalToCents(rawClosing)
  const diffCents = Math.abs(afterCents - closingCents)
  const closingNumber = closingCents / 100

  if (diffCents === 0) {
    return {
      outcome: 'reconciled',
      closingBalance: closingNumber,
      differenceAmount: 0,
      showAchievement: true,
      animateMark: true,
      alreadyInYbankCount,
      isCreditCard,
    }
  }

  return {
    outcome: 'difference',
    closingBalance: closingNumber,
    differenceAmount: diffCents / 100,
    showAchievement: false,
    animateMark: false,
    alreadyInYbankCount,
    isCreditCard,
  }
}
