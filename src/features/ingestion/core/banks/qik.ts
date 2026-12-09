import { date, defineBank, event, grab, ignored, label, last4, money, statementReceived, subject, time } from './kit.ts'
import { domainsOf } from './catalog.ts'

// Qik Banco Digital. Fixtures: __fixtures__/qik. Two senders: card alerts (qik.do, dates
// MM-DD-YYYY) and account movements such as Toke (qik.com.do, dates "30 de nov. 2026").
const CARD = /termina\s+en\s*([\d*]*\d{4})/i
const merchantOf = (c: Parameters<typeof label>[0]) => label(c, 'merchant', ['Comercio', 'Localidad', 'Lugar'])

export const qik = defineBank('qik', domainsOf('qik'), [
  {
    // Card statement with the PDF attached ("Estado de cuenta de tu Tarjeta de Crédito QIK").
    id: 'account-statement',
    matches: (c) => subject(c, /estado\s+de\s+cuenta/i),
    extract: (c) => statementReceived(c),
  },
  {
    // "Has recibido RD$ … por parte de X en tu Cuenta en pesos *1234." (Toke, Qik's P2P transfer)
    id: 'toke-received',
    matches: (c) => subject(c, /te\s+han\s+enviado/i) || /has\s+recibido[\s\S]{0,60}?por\s+parte\s+de/i.test(c.text),
    extract(c) {
      return event(c, {
        eventType: 'transfer_in',
        money: money(label(c, 'amount', ['Monto'])),
        occurredOn: date(label(c, 'date', ['Fecha']), 'D MMM YYYY'),
        accountLast4: last4(grab(c, 'accountLast4', /tu\s+cuenta\s+en\s+(?:pesos|d[oó]lares)\s*\*?\s*(\d{4})/i)),
        counterpartyName: label(c, 'counterpartyName', ['Realizado por']),
        merchant: label(c, 'merchant', ['Método de envío']),
      })
    },
  },
  {
    id: 'card-reversal',
    matches: (c) => subject(c, /revers/i),
    extract(c) {
      const when = label(c, 'date', ['Fecha y hora'])
      return event(c, {
        eventType: 'reversal',
        money: money(label(c, 'amount', ['Monto'])),
        occurredOn: date(when, 'MM/DD/YYYY'),
        occurredAt: time(when),
        accountLast4: last4(grab(c, 'accountLast4', CARD)),
        merchant: merchantOf(c),
      })
    },
  },
  {
    id: 'card-transaction',
    matches: (c) => subject(c, /usaste\s+tu\s+tarjeta|se\s+hizo\s+una\s+transacci[oó]n/i),
    extract(c) {
      const status = label(c, 'status', ['Status', 'Estatus', 'Estado'])
      if (status && /declinad|rechazad|denegad/i.test(status)) return ignored(c, 'declined')
      const when = label(c, 'date', ['Fecha y hora'])
      return event(c, {
        eventType: 'purchase',
        money: money(label(c, 'amount', ['Monto'])),
        occurredOn: date(when, 'MM/DD/YYYY'),
        occurredAt: time(when),
        accountLast4: last4(grab(c, 'accountLast4', CARD)),
        merchant: merchantOf(c),
      })
    },
  },
])
