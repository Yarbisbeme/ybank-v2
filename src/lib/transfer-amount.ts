/**
 * Amount to show when editing a transfer: what was SENT, in the source account's currency,
 * before the DGII tax. save_transaction() expects exactly that and adds the tax again.
 *
 * Stored transfers keep the tax inside `amount`, and `target_amount` is in the destination
 * currency, so neither can be shown as is: using target_amount showed 6050 (DOP) when editing
 * a 100 USD transfer, and using amount would tax the tax.
 */
interface TransferLike {
  type?: string
  amount?: number | string | null
  target_amount?: number | string | null
  exchange_rate?: number | string | null
  items?: Array<{ name?: string | null; unit_price?: number | string | null; tax_rule_id?: string | null }> | null
}

const isTaxItem = (item: NonNullable<TransferLike['items']>[number]) =>
  Boolean(item.tax_rule_id) || (item.name ?? '').startsWith('Comisión DGII')

export function transferSourceAmount(tx: TransferLike): number {
  const amount = Number(tx.amount) || 0
  if (tx.type !== 'transfer' && tx.type !== 'payment') return amount

  if (Array.isArray(tx.items) && tx.items.length > 0) {
    const tax = tx.items.filter(isTaxItem).reduce((sum, i) => sum + (Number(i.unit_price) || 0), 0)
    return Math.round((amount - tax) * 100) / 100
  }
  // No items loaded: same-currency transfers keep the pre-tax amount in target_amount.
  if (!tx.exchange_rate && tx.target_amount != null) return Number(tx.target_amount) || amount
  return amount
}

/**
 * What leaves the source account so that `destinationAmount` arrives, at `rate` (DOP per USD,
 * as on the bank's receipt). Used when people choose how much a card payment should cover
 * (e.g. US$ 140 of the dollar balance, paid from pesos). Rounded to the cent like the bank.
 * Only a preview: save_transaction() derives the amount that is actually recorded.
 */
export function sourceAmountForDestination(
  destinationAmount: number,
  rate: number,
  sourceCurrency: string,
  destinationCurrency: string,
): number {
  if (sourceCurrency === destinationCurrency) return destinationAmount
  const raw = sourceCurrency === 'USD' ? destinationAmount / rate : destinationAmount * rate
  return Math.round(raw * 100) / 100
}
