import { describe, expect, it } from 'vitest'
import { sourceAmountForDestination, transferSourceAmount } from './transfer-amount'

describe('transferSourceAmount', () => {
  it('removes the DGII item from a taxed transfer', () => {
    expect(
      transferSourceAmount({
        type: 'transfer',
        amount: 1002,
        target_amount: 1000,
        items: [
          { name: 'Monto Transferido', unit_price: 1000 },
          { name: 'Comisión DGII (0.20%)', unit_price: 2, tax_rule_id: 'rule' },
        ],
      }),
    ).toBe(1000)
  })

  it('recognises tax items created before tax_rule_id existed', () => {
    expect(
      transferSourceAmount({ type: 'transfer', amount: 1001.5, items: [{ name: 'Comisión DGII (0.15%)', unit_price: 1.5 }] }),
    ).toBe(1000)
  })

  it('uses the source amount for cross-currency transfers, never the destination amount', () => {
    expect(
      transferSourceAmount({
        type: 'transfer',
        amount: 100,
        target_amount: 6050,
        exchange_rate: 60.5,
        items: [{ name: 'Monto Transferido', unit_price: 100 }],
      }),
    ).toBe(100)
  })

  it('falls back to target_amount for same-currency transfers without items', () => {
    expect(transferSourceAmount({ type: 'transfer', amount: 1002, target_amount: 1000 })).toBe(1000)
  })

  it('leaves income and expenses alone', () => {
    expect(transferSourceAmount({ type: 'expense', amount: 500, items: [{ name: 'Comisión DGII', unit_price: 1 }] })).toBe(500)
  })
})

// Paying a card's dollar balance from pesos: people choose how much ARRIVES (US$ 140), the
// bank debits pesos at its rate (DOP per USD). The server sends the source amount.
describe('sourceAmountForDestination', () => {
  it('pesos that leave to pay dollars: amount x rate, to the cent', () => {
    expect(sourceAmountForDestination(140, 60, 'DOP', 'USD')).toBe(8400)
    expect(sourceAmountForDestination(140.33, 58.47, 'DOP', 'USD')).toBe(8205.1)
  })

  it('dollars that leave to pay pesos: amount / rate, to the cent', () => {
    expect(sourceAmountForDestination(6000, 60, 'USD', 'DOP')).toBe(100)
    expect(sourceAmountForDestination(1000, 58.47, 'USD', 'DOP')).toBe(17.1)
  })

  it('same currency: what arrives is what leaves', () => {
    expect(sourceAmountForDestination(500, 60, 'DOP', 'DOP')).toBe(500)
  })
})
