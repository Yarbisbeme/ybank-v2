import type { NormalizedStatement } from '../types.ts'
import { isApapSavings, readApapSavings } from './apap-savings.ts'
import { isBhdSavings, readBhdSavings } from './bhd-savings.ts'
import { isLafiseCard, readLafiseCard } from './lafise-card.ts'
import { isPopularAccount, readPopularAccount } from './popular-account.ts'
import { isQikCard, readQikCard } from './qik-card.ts'
import { isQikSavings, readQikSavings } from './qik-savings.ts'
import { isScotiabankAccount, readScotiabankAccount } from './scotiabank-account.ts'
import { groupRows, type PdfTextItem } from './text-rows.ts'

/** One reader per bank and product (docs/propuestas/importar-estados-de-cuenta.md §5.1). */
const READERS = [
  { bankId: 'lafise', matches: isLafiseCard, read: readLafiseCard },
  { bankId: 'qik', matches: isQikSavings, read: readQikSavings },
  { bankId: 'qik', matches: isQikCard, read: readQikCard },
  { bankId: 'qik', matches: isQikSavings, read: readQikSavings },
  { bankId: 'scotiabank', matches: isScotiabankAccount, read: readScotiabankAccount },
  { bankId: 'apap', matches: isApapSavings, read: readApapSavings },
  { bankId: 'bhd', matches: isBhdSavings, read: readBhdSavings },
  { bankId: 'popular', matches: isPopularAccount, read: readPopularAccount },
] as const

/** Banks whose PDF statements YBank can read: a statement by email from another one is only dismissed (phase F). */
export const PDF_STATEMENT_BANKS: readonly string[] = READERS.map((r) => r.bankId)

export type PdfStatementResult =
  | { ok: true; bankId: string; statements: NormalizedStatement[] }
  /** unknown_bank: no reader for this PDF. unreadable: the reader found its bank but not the data. */
  | { ok: false; reason: 'unknown_bank' | 'unreadable' }

/** From the text of a statement PDF to one normalized statement per currency. */
export function readPdfStatement(items: readonly PdfTextItem[]): PdfStatementResult {
  const rows = groupRows(items)
  const reader = READERS.find((r) => r.matches(rows))
  if (!reader) return { ok: false, reason: 'unknown_bank' }
  const statements = reader.read(rows)
  if (statements.length === 0) return { ok: false, reason: 'unreadable' }
  return { ok: true, bankId: reader.bankId, statements }
}
