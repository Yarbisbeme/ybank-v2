import { below, date, defineBank, event, grab, ignored, last4, money, subject, time, type Ctx } from './kit.ts'
import { domainsOf } from './catalog.ts'

// Banreservas. Fixtures: __fixtures__/banreservas. Every field is a line with its label
// ("Monto:") and the value on the line below. Card alerts share the subject "Notificaciones
// Banreservas" and say what happened in their first lines; App receipts name it in the subject.
// Dates: "30/11/2026 12:03 PM" on card alerts, "29 de Noviembre de 2026 - 5:28 PM" on receipts.
const CARD = /tarjeta\s+\S*\s*[•*]+\s*(\d{4})/i

function when(c: Ctx, format: 'DD/MM/YYYY' | 'D MMM YYYY') {
  const raw = below(c, 'date', ['Fecha de transacción', 'Fecha'])
  return { occurredOn: date(raw, format), occurredAt: time(raw) }
}

/** "PERSONA DEMO, Cuenta de ahorro DOP ** - 1234" -> the person and the account digits. */
function party(c: Ctx, field: 'source' | 'destination') {
  const raw = below(c, field, [field === 'source' ? 'Origen' : 'Destino'])
  if (!raw) return {}
  const [head, ...rest] = raw.split(',')
  const account = rest.join(',')
  return /\d/.test(head) ? { last4: last4(head) } : { name: head.trim(), last4: last4(account) }
}

function cardAlert(c: Ctx, kind: 'purchase' | 'cash_withdrawal') {
  const status = below(c, 'status', ['Estado'])
  if (status && !/aprobad/i.test(status)) return ignored(c, 'declined')
  return event(c, {
    eventType: kind,
    money: money(below(c, 'amount', ['Monto']), 'DOP'),
    ...when(c, 'DD/MM/YYYY'),
    accountLast4: last4(grab(c, 'accountLast4', CARD)),
    merchant: below(c, 'merchant', ['Comercio']),
    reference: below(c, 'reference', ['Número de aprobación']),
  })
}

export const banreservas = defineBank('banreservas', domainsOf('banreservas'), [
  {
    id: 'card-withdrawal',
    matches: (c) => /presenta\s+un\s+retiro/i.test(c.text),
    extract: (c) => cardAlert(c, 'cash_withdrawal'),
  },
  {
    id: 'card-purchase',
    matches: (c) => /presenta\s+un\s+consumo/i.test(c.text),
    extract: (c) => cardAlert(c, 'purchase'),
  },
  {
    // A card of the same customer: the card is the account, the source account the counterparty
    // (same shape as the other banks' card payments).
    id: 'card-payment',
    matches: (c) => /pago\s+de\s+tarjeta\s+de\s+cr[eé]dito/i.test(c.text),
    extract(c) {
      const source = party(c, 'source')
      return event(c, {
        eventType: 'card_payment',
        money: money(below(c, 'amount', ['Monto']), 'DOP'),
        ...when(c, 'D MMM YYYY'),
        accountLast4: last4(below(c, 'accountLast4', ['Destino'])),
        counterpartyLast4: source.last4,
        taxCharged: money(below(c, 'taxCharged', ['Impuestos']), 'DOP')?.amount,
        reference: below(c, 'reference', ['Número de transacción']),
      })
    },
  },
  {
    id: 'third-party-transfer',
    matches: (c) => subject(c, /transferencia\s+a\s+terceros/i) || /transferencia\s+a\s+tercero/i.test(c.text),
    extract(c) {
      const source = party(c, 'source')
      const destination = party(c, 'destination')
      return event(c, {
        eventType: 'transfer_out',
        money: money(below(c, 'amount', ['Monto']), 'DOP'),
        ...when(c, 'D MMM YYYY'),
        accountLast4: source.last4,
        counterpartyLast4: destination.last4,
        counterpartyName: destination.name,
        taxCharged: money(below(c, 'taxCharged', ['Impuestos']), 'DOP')?.amount,
        reference: below(c, 'reference', ['Número de transacción']),
      })
    },
  },
  {
    id: 'transfer-received',
    matches: (c) => /transferencia\s+recibida/i.test(c.text),
    extract(c) {
      const source = party(c, 'source')
      return event(c, {
        eventType: 'transfer_in',
        money: money(below(c, 'amount', ['Monto']), 'DOP'),
        ...when(c, 'DD/MM/YYYY'),
        accountLast4: last4(below(c, 'accountLast4', ['Destino'])),
        counterpartyName: source.name,
        merchant: below(c, 'merchant', ['Transacción']),
      })
    },
  },
])
