import { date, defineBank, event, grab, ignored, label, last4, money, subject, time } from './kit.ts'

// Qik Banco Digital (credit card). Fixtures: __fixtures__/qik. Dates are MM-DD-YYYY.
const CARD = /termina\s+en\s*([\d*]*\d{4})/i
const merchantOf = (c: Parameters<typeof label>[0]) => label(c, 'merchant', ['Comercio', 'Localidad', 'Lugar'])

export const qik = defineBank('qik', ['qik.do'], [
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
