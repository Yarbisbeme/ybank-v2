import { describe, expect, it } from 'vitest'
import { createAnonymizer, FAKE_CLIENT, FAKE_EMAIL, FAKE_FREE_TEXT, FAKE_PERSON } from './anonymize'

// Every input here is fictitious.
function seeded(seed = 42) {
  let s = seed
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
}
const anon = () => createAnonymizer({ names: ['María Fernanda Pérez'], keepEmailDomains: ['demo-bank.test'], random: seeded() })

describe('anonymizer', () => {
  it('replaces amounts, accounts and references but keeps their format', () => {
    const a = anon()
    const out = a.text('Monto: RD$ 1,250.00 cuenta 123-456789-0 tarjeta ****4321 ref. 99887766')
    expect(out).not.toMatch(/1,250\.00|123-456789-0|4321|99887766/)
    expect(out).toMatch(/^Monto: RD\$ [1-9],\d{3}\.\d{2} cuenta \d{3}-\d{6}-\d tarjeta \*{4}\d{4} ref\. \d{8}$/)
  })

  it('gives the same account the same fictitious number everywhere', () => {
    const a = anon()
    const first = a.text('Cuenta ****4321')
    expect(a.text('Su cuenta ****4321 fue debitada')).toContain(first.slice(-8))
  })

  it('keeps dates, times, years and short numbers', () => {
    const a = anon()
    const kept = '25/11/2026 2:05 PM, 2026-11-25 14:05:33, 25 de noviembre de 2026, nov 25, 2026, año 2026, 24 horas'
    expect(a.text(kept)).toBe(kept)
  })

  it('replaces the holder name, greetings and personal emails', () => {
    const a = anon()
    const out = a.text('Estimada MARÍA FERNANDA PÉREZ: escríbanos a servicio@demo-bank.test o a maria.perez@gmail.com. Hola Juan Carlos,')
    expect(out).not.toMatch(/MAR[IÍ]A|FERNANDA|P[EÉ]REZ|Juan|Carlos|maria\.perez/i)
    expect(out).toContain('servicio@demo-bank.test')
    expect(out).toContain(FAKE_EMAIL)
    expect(out).toContain(`Hola ${FAKE_CLIENT},`)
  })

  it('replaces a whole greeting name, with "(a)" and initials ("Estimado (a) JUAN PEREZ GO")', () => {
    const a = anon()
    const out = a.text('Estimado (a) JUAN PEREZ GO  Le informamos que')
    expect(out).not.toMatch(/JUAN|PEREZ|\bGO\b/)
    expect(out).toContain(`Estimado (a) ${FAKE_CLIENT.toUpperCase()}  Le informamos`)
    // A holder name already replaced is replaced as a whole too: no real initial is left behind.
    expect(anon().text('Estimada MARÍA FERNANDA PÉREZ YA:')).not.toMatch(/\bYA\b/)
  })

  it('replaces a person in "Origen"/"Destino", but not an account', () => {
    const a = anon()
    expect(a.labelValue('Destino:', 'SR JUAN PEREZ, Cuenta de ahorro DOP ** - 1234')).toMatch(
      new RegExp(`^${FAKE_PERSON.toUpperCase()}, Cuenta de ahorro DOP \\*\\* - \\d{4}$`),
    )
    expect(a.labelValue('Destino:', 'SR JUAN PEREZ, Cuenta de ahorro DOP ** - 1234')).not.toMatch(/JUAN|PEREZ|1234/)
    expect(a.labelValue('Origen:', 'PEDRO GOMEZ')).toBe(FAKE_PERSON.toUpperCase())
    expect(a.labelValue('Destino:', 'Cuenta de Ahorros •••• 1234')).toMatch(/^Cuenta de Ahorros •••• \d{4}$/)
    expect(a.labelValue('Destino:', 'Visa *1234')).toMatch(/^Visa \*\d{4}$/)
    expect(a.labelValue('Banco Origen:', 'BANK OF NOVA SCOTIA, THE')).toBe('BANK OF NOVA SCOTIA, THE')
  })

  it('replaces names in person fields, keeping the account digits fictitious', () => {
    const a = anon()
    expect(a.labelValue('Beneficiario', 'JUAN PEREZ ****1234')).toMatch(new RegExp(`^${FAKE_PERSON.toUpperCase()} \\*{4}\\d{4}$`))
    expect(a.labelValue('Beneficiario', 'JUAN PEREZ ****1234')).not.toContain('1234')
    expect(a.labelValue('Comercio', 'SUPERMERCADO DEMO')).toBe('SUPERMERCADO DEMO')
  })

  it('replaces a person named after an account and free text the customer typed', () => {
    const a = anon()
    const out = a.text("Acabas de realizar una transferencia de DOP 1,000.00 a la cuenta 1234567890 de Pedro y el motivo fue 'Envio a Pedro'.")
    expect(out).not.toMatch(/Pedro|1234567890|1,000\.00/)
    expect(out).toContain(`de ${FAKE_PERSON} y el motivo fue '${FAKE_FREE_TEXT}'`)
    expect(a.labelValue('Concepto', 'Pago a Pedro Gómez')).toBe(FAKE_FREE_TEXT)
    expect(a.labelValue('Descripción', '')).toBe('')
  })

  it('replaces the sender of money received ("por parte de", "Realizado por"), initials included', () => {
    const a = anon()
    const out = a.text('Has recibido RD$ 500.00 por parte de Pedro J Gómez Ruiz en tu Cuenta en pesos *1234.')
    expect(out).not.toMatch(/Pedro|Gómez|Ruiz|\bJ\b/)
    expect(out).toContain(`por parte de ${FAKE_PERSON} en tu Cuenta`)
    expect(a.labelValue('Realizado por', 'Pedro J Gómez Ruiz')).toBe(FAKE_PERSON)
    expect(a.text('Transferido por Ana María Peña')).toBe(`Transferido por ${FAKE_PERSON}`)
  })

  it('handles a name split from its cue across HTML nodes ("por parte de <b>Name</b>")', () => {
    const a = anon()
    expect(a.endsBeforePerson('Has recibido RD$ 500.00 por parte de ')).toBe(true)
    expect(a.endsBeforePerson('Has recibido RD$ 500.00')).toBe(false)
    expect(a.leadingPerson('Pedro J Gómez Ruiz')).toBe(FAKE_PERSON)
    expect(a.leadingPerson(' Pedro Gómez en tu cuenta')).toBe(` ${FAKE_PERSON} en tu cuenta`)
  })

  it('never hands out a real number as a fake one', () => {
    const a = createAnonymizer({ names: [], keepEmailDomains: [], random: () => 0.5 })
    const first = a.text('cuenta 5555')
    expect(a.text('cuenta 5555')).toBe(first)
    expect(first).not.toBe('cuenta 5555')
  })

  it('replaces mixed letter-digit codes consistently', () => {
    const a = anon()
    const one = a.text('Autorización AB12CD34')
    expect(one).not.toContain('AB12CD34')
    expect(a.text('AB12CD34')).toBe(one.replace('Autorización ', ''))
  })

  it('keeps only the host of links', () => {
    const a = anon()
    expect(a.url('https://click.demo-bank.test/track?id=12345&u=abc')).toBe('https://click.demo-bank.test/')
    expect(a.url('mailto:maria@gmail.com')).toBe(`mailto:${FAKE_EMAIL}`)
    expect(a.url('cid:image001.png@01D')).toBe('')
  })
})
