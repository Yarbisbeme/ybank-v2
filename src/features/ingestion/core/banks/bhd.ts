import { date, defineBank, event, label, last4, money, subject, time } from './kit.ts'
import { domainsOf } from './catalog.ts'

// Banco BHD. Fixtures: __fixtures__/BHD. Amounts without a currency are in pesos.

export const bhd = defineBank('bhd', domainsOf('bhd'), [
  {
    id: 'recurring-service-payment',
    matches: (c) => subject(c, /pago\s+de\s+servicio/i) || /pago\s+de\s+servicio\s+recurrente\s+fue\s+realizado/i.test(c.text),
    extract(c) {
      const provider = label(c, 'merchant', ['Proveedor del servicio'])
      const service = label(c, 'service', ['Servicio'])
      const when = label(c, 'date', ['Fecha y hora'])
      return event(c, {
        eventType: 'bill_payment',
        money: money(label(c, 'amount', ['Monto']), 'DOP'),
        occurredOn: date(when, 'DD/MM/YYYY'),
        occurredAt: time(when),
        accountLast4: last4(label(c, 'accountLast4', ['Producto origen'])),
        merchant: [provider, service].filter(Boolean).join(' · ') || undefined,
        reference: label(c, 'reference', ['Número de confirmación']),
      })
    },
  },
  {
    id: 'instant-transfer-in',
    matches: (c) => /has\s+recibido\s+una\s+transferencia/i.test(c.text),
    extract(c) {
      const when = label(c, 'date', ['Fecha y hora de la transacción', 'Fecha y hora'])
      return event(c, {
        eventType: 'transfer_in',
        money: money(label(c, 'amount', ['Monto']), 'DOP'),
        occurredOn: date(when, 'DD/MM/YYYY'),
        occurredAt: time(when),
        accountLast4: last4(label(c, 'accountLast4', ['Producto'])),
        counterpartyName: label(c, 'counterpartyName', ['Ordenante']),
      })
    },
  },
])
