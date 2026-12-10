import type { PdfTextItem } from '../../src/features/statements/core/pdf/text-rows'

/**
 * A bank PDF decides its account by its digits (phase D, owner 2026-12-09): the test PDFs carry the
 * digits of the account each spec seeds, so it is found, and two specs sharing the audit user never
 * hold two accounts with the same digits (Postgres would then guess none).
 * The fixtures read as BHD ·0025 and APAP ·9876.
 */
export function withStatementDigits(items: PdfTextItem[], bank: 'bhd' | 'apap', last4: string): PdfTextItem[] {
  if (!/^\d{4}$/.test(last4)) throw new Error(`last4 must be 4 digits, got ${last4}`)
  return items.map((item) => {
    if (bank === 'bhd') {
      if (item.text === 'XXXXXXX-002-5') return { ...item, text: `XXXXXXX-${last4.slice(0, 3)}-${last4[3]}` }
      if (item.text === 'DO00BCBH000000000XXXXXXX0025') return { ...item, text: `DO00BCBH000000000XXXXXXX${last4}` }
    } else {
      if (item.text === '******9876') return { ...item, text: `******${last4}` }
      if (item.text === '9876') return { ...item, text: last4 }
    }
    return item
  })
}
