import type {
  StatementAcceptLine,
  StatementApplyDecisions,
  StatementExtraTransaction,
  StatementPreview,
  StatementPreviewLine,
} from './types.ts'

export type StatementHeadlineKind =
  | 'reconciles'
  | 'missing_with_balance'
  | 'mismatch_no_missing'
  | 'missing_no_balance'
  | 'up_to_date_no_balance'

export interface StatementReviewView {
  headlineKind: StatementHeadlineKind
  missingLines: StatementPreviewLine[]
  matchedLines: StatementPreviewLine[]
  extraLines: StatementExtraTransaction[]
  selectableIndices: number[]
  selectedCount: number
  canApply: boolean
}

export function buildStatementReviewView(
  preview: StatementPreview,
  selectedIndices: ReadonlySet<number>,
): StatementReviewView {
  const missingLines = preview.lines.filter((line) => line.status === 'missing')
  const matchedLines = preview.lines.filter(
    // A covered line is already counted in the account's balance: shown with what is already there.
    (line) => line.status === 'matched' || line.status === 'matched_tax' || line.status === 'covered',
  )

  const selectableIndices = missingLines.map((line) => line.index)
  let selectedCount = 0
  for (const idx of selectableIndices) {
    if (selectedIndices.has(idx)) selectedCount += 1
  }

  let headlineKind: StatementHeadlineKind
  if (preview.balance === null) {
    headlineKind = missingLines.length > 0 ? 'missing_no_balance' : 'up_to_date_no_balance'
  } else if (preview.balance.reconciles && missingLines.length === 0) {
    headlineKind = 'reconciles'
  } else if (missingLines.length > 0) {
    headlineKind = 'missing_with_balance'
  } else {
    headlineKind = 'mismatch_no_missing'
  }

  return {
    headlineKind,
    missingLines,
    matchedLines,
    extraLines: preview.extraInYbank,
    selectableIndices,
    selectedCount,
    canApply: preview.accountStatus === 'matched' && selectedCount > 0,
  }
}

export function buildApplyDecisions(params: {
  accountId?: string | null
  missingLines: readonly StatementPreviewLine[]
  selectedIndices: ReadonlySet<number>
  categoryOverrides?: Readonly<Record<number, string | null | undefined>>
  descriptionOverrides?: Readonly<Record<number, string | undefined>>
}): StatementApplyDecisions {
  const {
    accountId = null,
    missingLines,
    selectedIndices,
    categoryOverrides = {},
    descriptionOverrides = {},
  } = params

  const acceptLines: StatementAcceptLine[] = []
  for (const line of missingLines) {
    if (line.status !== 'missing' || !selectedIndices.has(line.index)) continue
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
