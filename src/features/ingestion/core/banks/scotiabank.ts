import { defineBank, event, grab, label, last4, money, sentInRd, statementReceived, subject, time, type Ctx } from './kit.ts'
import { domainsOf } from './catalog.ts'

// Scotiabank República Dominicana. Fixtures: __fixtures__/Scotiabank. The body gives the time but
// not the date (taken from the Date header), and a bare "$" means pesos.
const ACCOUNT = /cuenta\s+(?:terminada\s+en\s+)?\*+\s*(\d{4})/i
const AMOUNT = String.raw`(\$\s?[\d.,]+(?:\s*(?:DOP|USD))?|US\$\s?[\d.,]+)`

function when(c: Ctx) {
  const header = sentInRd(c)
  return { ...header, occurredAt: time(grab(c, 'time', /a\s+las\s+(\d{1,2}:\d{2}\s*[ap]\.?m\.?)/i)) ?? header.occurredAt }
}

export const scotiabank = defineBank('scotiabank', domainsOf('scotiabank'), [
  {
    // Account statement with the PDF attached ("Estado de su cuenta Scotiabank: …").
    id: 'account-statement',
    matches: (c) => subject(c, /estado\s+de\s+su\s+cuenta/i),
    extract: (c) => statementReceived(c),
  },
  {
    id: 'atm-withdrawal',
    matches: (c) => subject(c, /retiro\s+de\s+cajero/i) || /retiro\s+de\s+efectivo\s+en\s+cajero/i.test(c.text),
    extract(c) {
      return event(c, {
        eventType: 'cash_withdrawal',
        money: money(grab(c, 'amount', new RegExp(String.raw`monto\s+de\s+${AMOUNT}`, 'i')), 'DOP'),
        ...when(c),
        accountLast4: last4(grab(c, 'accountLast4', ACCOUNT)),
      })
    },
  },
  {
    id: 'instant-transfer-out',
    matches: (c) => subject(c, /pago\s+al\s+instante\s+realizado/i),
    extract(c) {
      return event(c, {
        eventType: 'transfer_out',
        money: money(label(c, 'amount', ['Monto']), 'DOP'),
        ...when(c),
        accountLast4: last4(grab(c, 'accountLast4', /desde\s+su\s+cuenta\s+\**\s*(\d{4})/i)),
        counterpartyLast4: last4(label(c, 'counterpartyLast4', ['Cuenta destino'])),
        reference: label(c, 'reference', ['Número de Referencia']),
      })
    },
  },
  {
    id: 'third-party-transfer',
    matches: (c) => subject(c, /transferencias?\s+a\s+terceros/i),
    extract(c) {
      return event(c, {
        eventType: 'transfer_out',
        money: money(grab(c, 'amount', new RegExp(String.raw`cantidad\s+de\s+${AMOUNT}`, 'i')), 'DOP'),
        ...when(c),
        accountLast4: last4(grab(c, 'accountLast4', ACCOUNT)),
      })
    },
  },
  {
    id: 'payroll-deposit',
    matches: (c) => subject(c, /n[oó]mina/i) || /dep[oó]sito\s+de\s+n[oó]mina/i.test(c.text),
    extract(c) {
      return event(c, {
        eventType: 'transfer_in',
        money: money(grab(c, 'amount', new RegExp(String.raw`monto\s+de\s+${AMOUNT}`, 'i')), 'DOP'),
        ...when(c),
        accountLast4: last4(grab(c, 'accountLast4', ACCOUNT)),
        merchant: 'Nómina',
      })
    },
  },
])
