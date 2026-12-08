import { describe, expect, it } from 'vitest'
import type { StatementPreview } from './types.ts'
import {
  buildApplyDecisions,
  buildInitialLineDecisions,
  buildStatementReviewView,
  canSelectCardPayment,
  canSelectThirdParty,
  classifyStatementWarnings,
  computeReviewProjection,
  decimalToCents,
} from './review-view.ts'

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

describe('classifyStatementWarnings', () => {
  it('returns calm empty state when warnings are absent', () => {
    expect(classifyStatementWarnings(undefined)).toEqual({
      hasTotalsMismatch: false,
      unreadableLineCount: 0,
      hasNoOpeningBalance: false,
    })
    expect(classifyStatementWarnings([])).toEqual({
      hasTotalsMismatch: false,
      unreadableLineCount: 0,
      hasNoOpeningBalance: false,
    })
  })

  it('treats APAP no_opening_balance and no_account_number as calm note without mismatch', () => {
    expect(classifyStatementWarnings(['no_opening_balance', 'no_account_number'])).toEqual({
      hasTotalsMismatch: false,
      unreadableLineCount: 0,
      hasNoOpeningBalance: true,
    })
  })

  it('flags totals_mismatch, summary_mismatch, and groups unreadable_line counts', () => {
    expect(
      classifyStatementWarnings([
        'totals_mismatch',
        'unreadable_line:02/11/2026 ???',
        'unreadable_line:05/11/2026 ???',
      ]),
    ).toEqual({
      hasTotalsMismatch: true,
      unreadableLineCount: 2,
      hasNoOpeningBalance: false,
    })

    expect(classifyStatementWarnings(['summary_mismatch'])).toEqual({
      hasTotalsMismatch: true,
      unreadableLineCount: 0,
      hasNoOpeningBalance: false,
    })
  })
})

describe('covered lines, live projection, and transfer decisions (#228, #235, #237)', () => {
  it('separates covered lines from matchedLines and yields all_covered when nothing else exists', () => {
    const allCovered: StatementPreview = {
      ...basePreview,
      coveredUntil: '2026-12-05',
      lines: [
        {
          index: 0,
          date: '2026-12-01',
          amount: '1200.00',
          direction: 'debit',
          description: 'Farmacia Carol',
          reference: null,
          status: 'covered',
          matchedTransactionId: null,
          clientId: 'c-0',
        },
      ],
      summary: {
        totalLines: 1,
        matchedCount: 0,
        matchedTaxCount: 0,
        missingCount: 0,
        coveredCount: 1,
        extraCount: 0,
      },
    }

    const view = buildStatementReviewView(allCovered, new Set())
    expect(view.headlineKind).toBe('all_covered')
    expect(view.coveredLines).toHaveLength(1)
    expect(view.matchedLines).toHaveLength(0)
    expect(view.canApply).toBe(false)
  })

  it('initializes suggestedJoinId and emits join, own, card, and thirdParty while absorbing paired tax', () => {
    const txPreview: StatementPreview = {
      ...basePreview,
      balance: {
        closingBalance: 25144,
        ybankBalanceAtEnd: 50000,
        difference: -24856,
        projectedDifference: 0,
        reconciles: false,
        reconcilesAfterMissing: true,
      },
      lines: [
        {
          index: 0,
          date: '2026-12-02',
          amount: '18350.00',
          direction: 'debit',
          description: 'Deb Transf / Pago',
          reference: null,
          status: 'missing',
          matchedTransactionId: null,
          clientId: 'cid-0',
          joinCandidates: [
            {
              transactionId: 'tx-lafise',
              accountId: 'acc-lafise',
              accountName: 'LAFISE DOP',
              date: '2026-12-03',
              description: 'Transferencia recibida',
            },
          ],
          suggestedJoinId: 'tx-lafise',
        },
        {
          index: 1,
          date: '2026-12-03',
          amount: '2000.00',
          direction: 'debit',
          description: 'Transf a cuenta',
          reference: null,
          status: 'missing',
          matchedTransactionId: null,
          clientId: 'cid-1',
          looksLikeTransfer: true,
          suggestedOwnAccountId: 'acc-apap',
        },
        {
          index: 2,
          date: '2026-12-04',
          amount: '3000.00',
          direction: 'debit',
          description: 'PAGO TARJETA BHD',
          reference: null,
          status: 'missing',
          matchedTransactionId: null,
          clientId: 'cid-2',
          looksLikeCardPayment: true,
          taxLineIndex: 3,
        },
        {
          index: 3,
          date: '2026-12-04',
          amount: '6.00',
          direction: 'debit',
          description: 'IMPUESTO DGII 0.15%',
          reference: null,
          status: 'missing',
          matchedTransactionId: null,
          clientId: 'cid-3',
          taxOfIndex: 2,
        },
        {
          index: 4,
          date: '2026-12-05',
          amount: '1500.00',
          direction: 'debit',
          description: 'Pago tercero no separable',
          reference: null,
          status: 'missing',
          matchedTransactionId: null,
          clientId: 'cid-4',
          looksLikeTransfer: true,
          netAmount: null,
          netAmountCard: null,
        },
      ],
    }

    const initial = buildInitialLineDecisions(txPreview)
    expect(initial[0]).toEqual({ mode: 'join', joinTransactionId: 'tx-lafise' })

    const decisions = {
      ...initial,
      1: { mode: 'own' as const, ownAccountId: 'acc-apap' },
      2: { mode: 'card' as const, cardAccountId: 'acc-card' },
      // Even if UI somehow sets third_party on a non-separable line, planner falls back safely to expense.
      4: { mode: 'third_party' as const },
    }
    const selected = new Set([0, 1, 2, 3, 4])
    const view = buildStatementReviewView(txPreview, selected, decisions)

    expect(view.absorbedTaxIndices.has(3)).toBe(true)
    expect(view.selectedCount).toBe(4) // 0, 1, 2, 4 (3 is absorbed into 2)
    expect(view.projection).toEqual({
      closingBalance: 25144,
      projectedBalance: 25144,
      gap: 0,
      absGap: 0,
      isReconciled: true,
      progressPct: 100,
    })

    expect(canSelectCardPayment(txPreview.lines[2])).toBe(true)
    expect(canSelectThirdParty(txPreview.lines[4])).toBe(false)

    const payload = buildApplyDecisions({
      accountId: 'acc-1',
      missingLines: view.missingLines,
      selectedIndices: selected,
      lineDecisions: decisions,
    })

    expect(payload.acceptLines).toEqual([
      { index: 0, joinTransactionId: 'tx-lafise' },
      { index: 1, ownAccountId: 'acc-apap' },
      { index: 2, cardAccountId: 'acc-card' },
      { index: 4, categoryId: null },
    ])
  })

  it('computes live projection with exact integer cents and returns null without closingBalance', () => {
    expect(decimalToCents('1250.05')).toBe(125005)
    expect(computeReviewProjection(basePreview, new Set([2]))).toBeNull()

    const withBal: StatementPreview = {
      ...basePreview,
      balance: {
        closingBalance: 10000.1,
        ybankBalanceAtEnd: 13340.1,
        difference: -3340,
        projectedDifference: 0,
        reconciles: false,
        reconcilesAfterMissing: true,
      },
    }

    const partial = computeReviewProjection(withBal, new Set([2]))
    expect(partial).toEqual({
      closingBalance: 10000.1,
      projectedBalance: 10890.1,
      gap: -890,
      absGap: 890,
      isReconciled: false,
      progressPct: 73,
    })
  })
})
