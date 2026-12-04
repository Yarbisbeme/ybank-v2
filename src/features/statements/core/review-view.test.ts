import { describe, expect, it } from 'vitest'
import type { StatementPreview } from './types.ts'
import { buildApplyDecisions, buildStatementReviewView } from './review-view.ts'

const basePreview: StatementPreview = {
  account: {
    id: 'acc-1',
    name: 'Nómina BHD',
    type: 'savings',
    currency: 'DOP',
    last4: '4821',
  },
  accountStatus: 'matched',
  alreadyImported: false,
  balance: null,
  lines: [
    {
      index: 0,
      date: '2026-12-01',
      amount: '25000.00',
      direction: 'credit',
      description: 'NÓMINA',
      reference: null,
      status: 'matched',
      matchedTransactionId: 'tx-1',
      clientId: 'cid-0',
    },
    {
      index: 1,
      date: '2026-12-01',
      amount: '7.50',
      direction: 'debit',
      description: 'IMP. DGII 0.15%',
      reference: null,
      status: 'matched_tax',
      matchedTransactionId: 'tx-2',
      clientId: 'cid-1',
    },
    {
      index: 2,
      date: '2026-12-02',
      amount: '2450.00',
      direction: 'debit',
      description: 'SUPERMERCADO NACIONAL',
      reference: null,
      status: 'missing',
      matchedTransactionId: null,
      clientId: 'cid-2',
    },
    {
      index: 3,
      date: '2026-12-03',
      amount: '890.00',
      direction: 'debit',
      description: 'FARMACIA CAROL',
      reference: null,
      status: 'missing',
      matchedTransactionId: null,
      clientId: 'cid-3',
    },
  ],
  extraInYbank: [
    {
      id: 'tx-extra',
      date: '2026-12-02',
      type: 'expense',
      amount: 150,
      direction: 'debit',
      description: 'Parqueo efectivo',
    },
  ],
  summary: {
    totalLines: 4,
    matchedCount: 1,
    matchedTaxCount: 1,
    missingCount: 2,
    extraCount: 1,
  },
}

describe('statement review-view pure planner', () => {
  it('never reports reconciles when closingBalance is absent and keeps matched_tax non-selectable', () => {
    const view = buildStatementReviewView(basePreview, new Set([0, 1, 2, 3]))
    expect(view.headlineKind).toBe('missing_no_balance')
    expect(view.missingLines.map((l) => l.index)).toEqual([2, 3])
    expect(view.matchedLines.map((l) => l.status)).toEqual(['matched', 'matched_tax'])
    expect(view.selectableIndices).toEqual([2, 3])
    expect(view.selectedCount).toBe(2)
    expect(view.canApply).toBe(true)
  })

  it('distinguishes up_to_date_no_balance from reconciles with closingBalance', () => {
    const emptyNoBal: StatementPreview = {
      ...basePreview,
      lines: basePreview.lines.slice(0, 2),
      summary: { totalLines: 2, matchedCount: 1, matchedTaxCount: 1, missingCount: 0, extraCount: 0 },
    }
    expect(buildStatementReviewView(emptyNoBal, new Set()).headlineKind).toBe('up_to_date_no_balance')

    const withClosingReconciles: StatementPreview = {
      ...emptyNoBal,
      balance: {
        closingBalance: 25000,
        ybankBalanceAtEnd: 25000,
        difference: 0,
        projectedDifference: 0,
        reconciles: true,
        reconcilesAfterMissing: true,
      },
    }
    expect(buildStatementReviewView(withClosingReconciles, new Set()).headlineKind).toBe('reconciles')
  })

  it('builds StatementApplyDecisions including only selected missing lines', () => {
    const view = buildStatementReviewView(basePreview, new Set([1, 2]))
    const decisions = buildApplyDecisions({
      accountId: 'acc-1',
      missingLines: view.missingLines,
      // Even if index 1 (matched_tax) is in selectedIndices, it must NEVER be included.
      selectedIndices: new Set([1, 2]),
      categoryOverrides: { 2: 'cat-food', 3: '' },
      descriptionOverrides: { 2: '  Supermercado Nacional  ' },
    })

    expect(decisions).toEqual({
      accountId: 'acc-1',
      acceptLines: [
        {
          index: 2,
          categoryId: 'cat-food',
          description: 'Supermercado Nacional',
        },
      ],
    })
  })
})
