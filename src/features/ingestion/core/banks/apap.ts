import { date, defineBank, event, grab, ignored, label, last4, money, sentInRd, subject, time } from './kit.ts'

// Asociación Popular de Ahorros y Préstamos. Fixtures: __fixtures__/apap.
const ENDING = /terminad[ao]\s+en\s*\**\s*(\d{4})/i
const currencyOf = (raw: string | undefined) => (/d[oó]lar|\bUS\b|USD/i.test(raw ?? '') ? 'USD' : 'DOP')

export const apap = defineBank('apap', ['apap.com.do'], [
  {
    // Monthly statement (statements.apap.com.do, PDF attached): no single movement to record.
    id: 'account-statement',
    matches: (c) => subject(c, /estado\s+de\s+cuenta/i),
    extract: (c) => ignored(c, 'account_statement'),
  },
  {
    // "Tu tarjeta de Débito … terminada en 1234 presenta una transacción"
    id: 'card-transaction',
    matches: (c) => /tarjeta\s+de\s+(d[eé]bito|cr[eé]dito)[\s\S]{0,80}?presenta\s+una\s+transacci[oó]n/i.test(c.text),
    extract(c) {
      const status = label(c, 'status', ['Estado'])
      if (status && !/aprobad/i.test(status)) return ignored(c, 'declined')
      return event(c, {
        eventType: 'purchase',
        money: money(label(c, 'amount', ['Monto']), currencyOf(label(c, 'currency', ['Moneda']))),
        occurredOn: date(label(c, 'date', ['Fecha']), 'DD/MM/YYYY'),
        occurredAt: time(label(c, 'time', ['Hora'])),
        accountLast4: last4(grab(c, 'accountLast4', ENDING)),
        merchant: label(c, 'merchant', ['Comercio']),
      })
    },
  },
  {
    // Certificate interest: the net is credited to an account the email does not name, so it is
    // informative (review queue: the user picks the account).
    id: 'certificate-interest',
    matches: (c) => subject(c, /dep[oó]sito\s+de\s+intereses/i) || /presenta\s+un\s+pago\s+de\s+intereses/i.test(c.text),
    extract(c) {
      const tax = money(label(c, 'taxCharged', ['Impuesto retenido']), 'DOP')
      return event(c, {
        eventType: 'informative',
        money: money(label(c, 'amount', ['Neto pagado']), currencyOf(label(c, 'currency', ['Moneda']))),
        ...sentInRd(c),
        accountLast4: last4(grab(c, 'accountLast4', ENDING)),
        merchant: 'Intereses de certificado',
        taxCharged: tax?.amount,
      })
    },
  },
  {
    id: 'atm-withdrawal',
    matches: (c) => /retiro\s+con\s+pin/i.test(c.text) || subject(c, /retiro/i),
    extract(c) {
      return event(c, {
        eventType: 'cash_withdrawal',
        money: money(label(c, 'amount', ['Monto RD$', 'Monto']), 'DOP'),
        occurredOn: date(label(c, 'date', ['Fecha']), 'DD/MM/YYYY'),
        occurredAt: time(label(c, 'time', ['Hora'])),
        accountLast4: last4(grab(c, 'accountLast4', ENDING)),
        merchant: label(c, 'merchant', ['Cajero']),
        reference: label(c, 'reference', ['Número de referencia']),
      })
    },
  },
  {
    id: 'instant-transfer-in',
    matches: (c) => subject(c, /entrante/i) || /pago\s+al\s+instante\s+bcrd\s+entrante/i.test(c.text),
    extract(c) {
      return event(c, {
        eventType: 'transfer_in',
        money: money(label(c, 'amount', ['Monto RD$', 'Monto']), 'DOP'),
        occurredOn: date(label(c, 'date', ['Fecha']), 'DD/MM/YYYY'),
        occurredAt: time(label(c, 'time', ['Hora'])),
        accountLast4: last4(grab(c, 'accountLast4', ENDING)),
        reference: label(c, 'reference', ['Número de referencia']),
      })
    },
  },
])
