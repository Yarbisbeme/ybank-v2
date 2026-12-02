import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BANK_SENDERS, gmailFilterQuery, senderDomains } from './catalog'
import { ADAPTERS } from './index'

const DIR = join(process.cwd(), 'src/features/ingestion/core/banks/__fixtures__')
const fixtureSenders = readdirSync(DIR)
  .filter((d) => !d.includes('.'))
  .flatMap((bank) => readdirSync(join(DIR, bank)).filter((f) => f.endsWith('.eml')).map((f) => join(DIR, bank, f)))
  .map((file) => readFileSync(file, 'utf8').match(/^From:.*?([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+)/m)?.[1]?.toLowerCase())
  .filter((a): a is string => Boolean(a))

describe('bank sender catalogue', () => {
  it('every bank adapter is in the catalogue, with the same domains (one source of truth)', () => {
    const banks = ADAPTERS.filter((a) => a.bankId !== 'gmail')
    expect(banks.map((a) => a.bankId).sort()).toEqual(BANK_SENDERS.map((b) => b.id).sort())
    for (const a of banks) expect(a.senderDomains).toEqual(BANK_SENDERS.find((b) => b.id === a.bankId)?.domains)
  })

  it('every real sender of the fixtures is covered by a domain written out in the filter', () => {
    const domains = senderDomains()
    for (const address of fixtureSenders) {
      const host = address.split('@')[1]
      expect(domains, address).toContain(host)
    }
  })

  it('gives the Gmail filter text, domains joined by OR', () => {
    const query = gmailFilterQuery()
    expect(query.split(' OR ')).toEqual(senderDomains())
    expect(query).toContain('notificaciones.lafise.com')
    expect(query).toContain('statements.apap.com.do')
  })
})
