import { describe, expect, it } from 'vitest'
import { buildStatementConfirmView } from './confirm-view.ts'

describe('buildStatementConfirmView', () => {
  it('marks reconciled with achievement & YMark animation when balanceAfter matches closingBalance exactly', () => {
    const view = buildStatementConfirmView({
      accountType: 'savings',
      balanceAfter: 48250,
      closingBalance: '48250.00',
      matchedCount: 15,
      coveredCount: 3,
    })

    expect(view).toEqual({
      outcome: 'reconciled',
      closingBalance: 48250,
      differenceAmount: 0,
      showAchievement: true,
      animateMark: true,
      alreadyInYbankCount: 18,
      isCreditCard: false,
    })
  })

  it('handles USD decimal cents without floating-point drift', () => {
    const view = buildStatementConfirmView({
      accountType: 'credit_card',
      balanceAfter: 640.5,
      closingBalance: '640.50',
      matchedCount: 14,
      coveredCount: 0,
    })

    expect(view.outcome).toBe('reconciled')
    expect(view.showAchievement).toBe(true)
    expect(view.isCreditCard).toBe(true)
    expect(view.differenceAmount).toBe(0)
  })

  it('marks no_closing and withholds --lime & animation when closingBalance is missing or blank', () => {
    for (const closingBalance of [null, undefined, '', '   ']) {
      const view = buildStatementConfirmView({
        accountType: 'savings',
        balanceAfter: 71940,
        closingBalance,
        matchedCount: 12,
        coveredCount: 2,
      })

      expect(view).toEqual({
        outcome: 'no_closing',
        closingBalance: null,
        differenceAmount: null,
        showAchievement: false,
        animateMark: false,
        alreadyInYbankCount: 14,
        isCreditCard: false,
      })
    }
  })

  it('detects even a 1-cent difference honestly without --lime or animation', () => {
    const view = buildStatementConfirmView({
      accountType: 'savings',
      balanceAfter: 125400.01,
      closingBalance: '125400.00',
      matchedCount: 9,
    })

    expect(view).toEqual({
      outcome: 'difference',
      closingBalance: 125400,
      differenceAmount: 0.01,
      showAchievement: false,
      animateMark: false,
      alreadyInYbankCount: 9,
      isCreditCard: false,
    })
  })

  it('computes absolute difference when closingBalance is higher than balanceAfter', () => {
    const view = buildStatementConfirmView({
      accountType: 'credit_card',
      balanceAfter: 1000,
      closingBalance: '1300.00',
      matchedCount: 0,
      coveredCount: 0,
    })

    expect(view.outcome).toBe('difference')
    expect(view.differenceAmount).toBe(300)
    expect(view.closingBalance).toBe(1300)
    expect(view.showAchievement).toBe(false)
    expect(view.animateMark).toBe(false)
    expect(view.isCreditCard).toBe(true)
  })
})
