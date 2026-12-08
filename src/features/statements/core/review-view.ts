import type {
  StatementAcceptLine,
  StatementApplyDecisions,
  StatementExtraTransaction,
  StatementPreview,
  StatementPreviewLine,
} from './types.ts'

export type StatementHeadlineKind =
  | 'reconciles'
  | 'all_covered'
  | 'missing_with_balance'
  | 'mismatch_no_missing'
  | 'missing_no_balance'
  | 'up_to_date_no_balance'

export type StatementTransferMode = 'join' | 'own' | 'card' | 'third_party' | 'expense'

export interface StatementLineDecision {
  mode: StatementTransferMode
  joinTransactionId?: string | null
  ownAccountId?: string | null
  cardAccountId?: string | null
}

export interface StatementReviewProjection {
  closingBalance: number
  projectedBalance: number
  gap: number
  absGap: number
  isReconciled: boolean
  progressPct: number
}

export interface StatementWarningSummary {
  hasTotalsMismatch: boolean
  unreadableLineCount: number
  hasNoOpeningBalance: boolean
}

/** Converts a decimal string or number into exact integer cents (no floating-point drift). */
export function decimalToCents(value: string | number): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0
    return Math.round(value * 100)
  }
  const trimmed = value.trim()
  if (!trimmed) return 0
  const negative = trimmed.startsWith('-')
  const unsigned = negative || trimmed.startsWith('+') ? trimmed.slice(1) : trimmed
  const [whole = '0', frac = ''] = unsigned.split('.')
  const wholeCents = Number.parseInt(whole || '0', 10)
  const paddedFrac = (frac + '00').slice(0, 2)
  const fracCents = Number.parseInt(paddedFrac, 10)
  if (!Number.isFinite(wholeCents) || !Number.isFinite(fracCents)) return 0
  const total = wholeCents * 100 + fracCents
  return negative ? -total : total
}

function centsToNumber(cents: number): number {
  return cents / 100
}

/**
 * Maps raw reader warnings into calm, user-facing review notices:
 * - totals_mismatch / summary_mismatch -> amber check notice
 * - unreadable_line:* -> grouped count in the same amber notice (never raw fragments)
 * - no_opening_balance -> quiet ink-2 note (normal on APAP statements)
 * - no_account_number -> silent (the person already picked an account)
 */
export function classifyStatementWarnings(
  warnings?: readonly string[] | null,
): StatementWarningSummary {
  let hasTotalsMismatch = false
  let unreadableLineCount = 0
  let hasNoOpeningBalance = false

  for (const raw of warnings ?? []) {
    if (raw === 'totals_mismatch' || raw === 'summary_mismatch') {
      hasTotalsMismatch = true
    } else if (raw.startsWith('unreadable_line:')) {
      unreadableLineCount += 1
    } else if (raw === 'no_opening_balance') {
      hasNoOpeningBalance = true
    }
  }

  return {
    hasTotalsMismatch,
    unreadableLineCount,
    hasNoOpeningBalance,
  }
}

export function canSelectCardPayment(line: StatementPreviewLine): boolean {
  return (
    line.direction === 'debit' &&
    (line.taxLineIndex != null || Boolean(line.netAmountCard))
  )
}

export function canSelectThirdParty(line: StatementPreviewLine): boolean {
  return (
    line.direction === 'debit' &&
    (line.taxLineIndex != null || Boolean(line.netAmount))
  )
}

export function isTransferPromptLine(line: StatementPreviewLine): boolean {
  return (
    (line.joinCandidates?.length ?? 0) > 0 ||
    Boolean(line.looksLikeTransfer) ||
    Boolean(line.looksLikeCardPayment)
  )
}

/**
 * Initializes per-line decisions from backend hints:
 * suggestedJoinId is pre-selected by owner decision so an already-imported transfer side
 * joins automatically unless the user changes it.
 */
export function buildInitialLineDecisions(
  preview: StatementPreview,
): Record<number, StatementLineDecision> {
  const decisions: Record<number, StatementLineDecision> = {}
  for (const line of preview.lines) {
    if (line.status !== 'missing') continue
    if (line.suggestedJoinId) {
      decisions[line.index] = {
        mode: 'join',
        joinTransactionId: line.suggestedJoinId,
      }
    }
  }
  return decisions
}

/**
 * Tax lines paired via taxLineIndex are automatically included inside their parent card payment
 * or third-party transfer, so they must never be added or counted as separate expenses.
 */
export function getAbsorbedTaxIndices(
  missingLines: readonly StatementPreviewLine[],
  selectedIndices: ReadonlySet<number>,
  lineDecisions: Readonly<Record<number, StatementLineDecision | undefined>> = {},
): Set<number> {
  const absorbed = new Set<number>()
  for (const line of missingLines) {
    if (!selectedIndices.has(line.index) || line.taxLineIndex == null) continue
    const decision = lineDecisions[line.index]
    const validCard =
      decision?.mode === 'card' &&
      Boolean(decision.cardAccountId) &&
      canSelectCardPayment(line)
    const validThirdParty =
      decision?.mode === 'third_party' && canSelectThirdParty(line)
    if (validCard || validThirdParty) {
      absorbed.add(line.taxLineIndex)
    }
  }
  return absorbed
}

export function computeReviewProjection(
  preview: StatementPreview,
  selectedIndices: ReadonlySet<number>,
  absorbedTaxIndices: ReadonlySet<number> = new Set(),
): StatementReviewProjection | null {
  if (preview.balance === null) return null

  const closingCents = decimalToCents(preview.balance.closingBalance)
  const ybankAtEndCents = decimalToCents(preview.balance.ybankBalanceAtEnd)

  let deltaCents = 0
  for (const line of preview.lines) {
    if (line.status !== 'missing') continue
    const isIncluded =
      selectedIndices.has(line.index) || absorbedTaxIndices.has(line.index)
    if (!isIncluded) continue
    const lineCents = decimalToCents(line.amount)
    deltaCents += line.direction === 'credit' ? lineCents : -lineCents
  }

  const projectedCents = ybankAtEndCents + deltaCents
  const gapCents = closingCents - projectedCents
  const absGapCents = Math.abs(gapCents)
  const isReconciled = absGapCents === 0

  const startGapCents = Math.abs(closingCents - ybankAtEndCents)
  let progressPct = 100
  if (!isReconciled) {
    if (startGapCents > 0) {
      const covered = Math.max(0, startGapCents - absGapCents)
      progressPct = Math.max(6, Math.min(99, Math.round((covered / startGapCents) * 100)))
    } else {
      progressPct = 40
    }
  }

  return {
    closingBalance: centsToNumber(closingCents),
    projectedBalance: centsToNumber(projectedCents),
    gap: centsToNumber(gapCents),
    absGap: centsToNumber(absGapCents),
    isReconciled,
    progressPct,
  }
}

export interface StatementReviewView {
  headlineKind: StatementHeadlineKind
  missingLines: StatementPreviewLine[]
  transferLines: StatementPreviewLine[]
  regularMissingLines: StatementPreviewLine[]
  coveredLines: StatementPreviewLine[]
  matchedLines: StatementPreviewLine[]
  extraLines: StatementExtraTransaction[]
  absorbedTaxIndices: ReadonlySet<number>
  selectableIndices: number[]
  selectedCount: number
  projection: StatementReviewProjection | null
  canApply: boolean
}

export function buildStatementReviewView(
  preview: StatementPreview,
  selectedIndices: ReadonlySet<number>,
  lineDecisions: Readonly<Record<number, StatementLineDecision | undefined>> = {},
): StatementReviewView {
  const missingLines = preview.lines.filter((line) => line.status === 'missing')
  const coveredLines = preview.lines.filter((line) => line.status === 'covered')
  const matchedLines = preview.lines.filter(
    (line) => line.status === 'matched' || line.status === 'matched_tax',
  )

  const absorbedTaxIndices = getAbsorbedTaxIndices(
    missingLines,
    selectedIndices,
    lineDecisions,
  )

  const actionableMissing = missingLines.filter(
    (line) => !absorbedTaxIndices.has(line.index),
  )
  const transferLines = actionableMissing.filter(isTransferPromptLine)
  const regularMissingLines = actionableMissing.filter(
    (line) => !isTransferPromptLine(line),
  )

  const selectableIndices = actionableMissing.map((line) => line.index)
  let selectedCount = 0
  for (const idx of selectableIndices) {
    if (selectedIndices.has(idx)) selectedCount += 1
  }

  let headlineKind: StatementHeadlineKind
  if (missingLines.length === 0 && coveredLines.length > 0 && matchedLines.length === 0) {
    headlineKind = 'all_covered'
  } else if (preview.balance === null) {
    headlineKind = missingLines.length > 0 ? 'missing_no_balance' : 'up_to_date_no_balance'
  } else if (preview.balance.reconciles && missingLines.length === 0) {
    headlineKind = 'reconciles'
  } else if (missingLines.length > 0) {
    headlineKind = 'missing_with_balance'
  } else {
    headlineKind = 'mismatch_no_missing'
  }

  const projection = computeReviewProjection(
    preview,
    selectedIndices,
    absorbedTaxIndices,
  )

  return {
    headlineKind,
    missingLines,
    transferLines,
    regularMissingLines,
    coveredLines,
    matchedLines,
    extraLines: preview.extraInYbank,
    absorbedTaxIndices,
    selectableIndices,
    selectedCount,
    projection,
    canApply: preview.accountStatus === 'matched' && selectedCount > 0,
  }
}

export function buildApplyDecisions(params: {
  accountId?: string | null
  missingLines: readonly StatementPreviewLine[]
  selectedIndices: ReadonlySet<number>
  lineDecisions?: Readonly<Record<number, StatementLineDecision | undefined>>
  categoryOverrides?: Readonly<Record<number, string | null | undefined>>
  descriptionOverrides?: Readonly<Record<number, string | undefined>>
}): StatementApplyDecisions {
  const {
    accountId = null,
    missingLines,
    selectedIndices,
    lineDecisions = {},
    categoryOverrides = {},
    descriptionOverrides = {},
  } = params

  const absorbedTaxIndices = getAbsorbedTaxIndices(
    missingLines,
    selectedIndices,
    lineDecisions,
  )

  const acceptLines: StatementAcceptLine[] = []
  for (const line of missingLines) {
    if (
      line.status !== 'missing' ||
      !selectedIndices.has(line.index) ||
      absorbedTaxIndices.has(line.index)
    ) {
      continue
    }

    const decision = lineDecisions[line.index]
    if (decision?.mode === 'join' && decision.joinTransactionId) {
      acceptLines.push({
        index: line.index,
        joinTransactionId: decision.joinTransactionId,
      })
      continue
    }
    if (decision?.mode === 'own' && decision.ownAccountId) {
      acceptLines.push({
        index: line.index,
        ownAccountId: decision.ownAccountId,
      })
      continue
    }
    if (
      decision?.mode === 'card' &&
      decision.cardAccountId &&
      canSelectCardPayment(line)
    ) {
      acceptLines.push({
        index: line.index,
        cardAccountId: decision.cardAccountId,
      })
      continue
    }
    if (decision?.mode === 'third_party' && canSelectThirdParty(line)) {
      acceptLines.push({
        index: line.index,
        thirdParty: true,
      })
      continue
    }

    const rawCat = categoryOverrides[line.index]
    const categoryId = rawCat && rawCat.trim() ? rawCat.trim() : null
    const rawDesc = descriptionOverrides[line.index]
    const trimmedDesc = rawDesc?.trim()
    acceptLines.push({
      index: line.index,
      categoryId,
      ...(trimmedDesc && trimmedDesc !== line.description ? { description: trimmedDesc } : {}),
    })
  }

  return {
    ...(accountId ? { accountId } : {}),
    acceptLines,
  }
}
