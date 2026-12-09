import { date, defineBank, event, label, last4, money, statementReceived, subject, time } from './kit.ts'
import { domainsOf } from './catalog.ts'

// Banco BHD. Fixtures: __fixtures__/BHD. Amounts without a currency are in pesos.

export const bhd = defineBank('bhd', domainsOf('bhd'), [
  {
    // Savings statement, PDF attached with a password ("Estado de cuenta de tu cuenta de ahorro del BHD").
    id: 'account-statement',
    matches: (c) => subject(c, /estado\s+de\s+cuenta/i) || /reciba\s+adjunto\s+el\s+estado\s+de\s+su\s+cuenta/i.test(c.text),
    extract: (c) => statementReceived(c),
  },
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
    // Money sent to another BHD product or another bank ("Transacciones entre productos BHD y a
    // otros Bancos"): source and destination masked, the beneficiary, a confirmation number.
    id: 'transfer-out',
    matches: (c) =>
      subject(c, /transacciones\s+entre\s+productos/i) ||
      /tipo\s+de\s+transacci[oó]n:?\s*transacciones\s+entre\s+productos/i.test(c.text),
    extract(c) {
      const when = label(c, 'date', ['Fecha y hora de la transacción', 'Fecha y hora'])
      return event(c, {
        eventType: 'transfer_out',
        money: money(label(c, 'amount', ['Monto']), 'DOP'),
        occurredOn: date(when, 'DD/MM/YYYY'),
        occurredAt: time(when),
        accountLast4: last4(label(c, 'accountLast4', ['Producto origen'])),
        counterpartyLast4: last4(label(c, 'counterpartyLast4', ['Producto destino'])),
        counterpartyName: label(c, 'counterpartyName', ['Beneficiario']),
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
