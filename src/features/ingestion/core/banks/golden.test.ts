import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseEmail } from '../parse'
import { ADAPTERS } from './index'

/**
 * Golden test (doc 06 §5): every anonymised bank email in __fixtures__ must keep producing
 * exactly the result in expected.json. A change to any adapter or to the core that alters one
 * of them fails here. expected.json was checked field by field against the reviewed copies;
 * update it only after checking the new value the same way.
 */
const DIR = join(process.cwd(), 'src/features/ingestion/core/banks/__fixtures__')
const expected = JSON.parse(readFileSync(join(DIR, 'expected.json'), 'utf8')) as Record<string, unknown>
const fixtures = readdirSync(DIR)
  .filter((d) => !d.includes('.'))
  .flatMap((bank) => readdirSync(join(DIR, bank)).filter((f) => f.endsWith('.eml')).map((f) => `${bank}/${f}`))
  .sort()

describe('bank email fixtures', () => {
  it('every fixture has an expected result and vice versa', () => {
    expect(fixtures).toEqual(Object.keys(expected).sort())
  })

  it.each(fixtures)('%s', async (name) => {
    const raw = readFileSync(join(DIR, name))
    // Anonymised copies only: the recipient is always the fictitious one.
    expect(raw.toString('utf8')).toMatch(/^To: Cliente Demo <cliente@example\.com>$/m)
    const { result } = await parseEmail(raw, ADAPTERS)
    expect({
      status: result.status,
      templateId: result.templateId,
      ...(result.reason ? { reason: result.reason } : {}),
      ...(result.event ? { event: result.event } : {}),
    }).toEqual(expected[name])
  })

  it('every parsed event leaves a trace of where its fields came from', async () => {
    for (const name of fixtures) {
      const { result } = await parseEmail(readFileSync(join(DIR, name)), ADAPTERS)
      if (result.status === 'parsed') expect(result.trace.map((t) => t.field), name).toContain('amount')
    }
  })
})
