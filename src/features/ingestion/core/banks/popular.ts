import { column, date, defineBank, event, grab, ignored, last4, money, sentInRd, statementReceived, subject, type Ctx } from './kit.ts'
import { domainsOf } from './catalog.ts'

// Banco Popular Dominicano. Fixtures: __fixtures__/popular. The details are a column table: a
// row of headers ("Monto", "Moneda", "Fecha", "Comercio", "Estatus") and a row of values below.
// Dates DD/MM/YYYY without time ("27/9/2026"). "RD 1,234.56" is pesos, "US$" dollars.
const HEADERS = ['Monto', 'Moneda', 'Fecha', 'Comercio', 'Estatus', 'Estado', 'Canal']

const cell = (c: Ctx, field: string, header: string) => column(c, field, header, HEADERS)

function occurredOn(c: Ctx) {
  return date(cell(c, 'date', 'Fecha'), 'DD/MM/YYYY') ?? sentInRd(c).occurredOn
}

function declined(c: Ctx) {
  const status = cell(c, 'status', 'Estatus') ?? cell(c, 'status', 'Estado')
  return Boolean(status && !/aprobad/i.test(status))
}

export const popular = defineBank('popular', domainsOf('popular'), [
  {
    // Account statement with the PDF attached ("Cuenta: XXXX-123 | Fecha: …"); no reader for it yet.
    id: 'account-statement',
    matches: (c) => subject(c, /^\s*cuenta:\s*[x*\d-]+\s*\|\s*fecha:/i) || /anexo\s+le\s+enviamos\s+el\s+estado\s+de\s+su\s+cuenta/i.test(c.text),
    extract: (c) => statementReceived(c),
  },
  {
    // Cash taken at an ATM with a code generated in the app: no card, so no account digits.
    id: 'cash-code-withdrawal',
    matches: (c) => subject(c, /c[oó]digo\s+cash/i),
    extract(c) {
      if (declined(c)) return ignored(c, 'declined')
      return event(c, {
        eventType: 'cash_withdrawal',
        money: money(cell(c, 'amount', 'Monto'), 'DOP'),
        occurredOn: occurredOn(c),
        merchant: 'Código Cash',
      })
    },
  },
  {
    // Money deposited at a branch counter ("Canal" names the branch). It can be the user's own cash
    // or someone else's, so it is recorded as money received: if the user already wrote it as a
    // transfer into this account, ingest_record_event pairs it instead of adding it twice.
    id: 'branch-deposit',
    matches: (c) => subject(c, /dep[oó]sito\s+recibido\s+en\s+sucursal/i),
    extract(c) {
      const branch = cell(c, 'branch', 'Canal')
      return event(c, {
        eventType: 'transfer_in',
        money: money(cell(c, 'amount', 'Monto'), 'DOP'),
        occurredOn: occurredOn(c),
        accountLast4: last4(grab(c, 'accountLast4', /terminada\s+en\s+(\d{4})/i)),
        merchant: ['Depósito en sucursal', branch].filter(Boolean).join(' · '),
      })
    },
  },
  {
    id: 'card-purchase',
    matches: (c) => subject(c, /notificaci[oó]n\s+de\s+consumo/i) || /gracias\s+por\s+utilizar\s+su\s+tarjeta/i.test(c.text),
    extract(c) {
      if (declined(c)) return ignored(c, 'declined')
      return event(c, {
        eventType: 'purchase',
        money: money(cell(c, 'amount', 'Monto'), 'DOP'),
        occurredOn: occurredOn(c),
        accountLast4: last4(grab(c, 'accountLast4', /terminada\s+en\s+(\d{4})/i)),
        merchant: cell(c, 'merchant', 'Comercio'),
      })
    },
  },
])
