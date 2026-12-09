import { date, defineBank, event, grab, ignored, label, last4, money, sentInRd, statementReceived, subject, time } from './kit.ts'
import { domainsOf } from './catalog.ts'

// Banco LAFISE. Fixtures: __fixtures__/lafise. Three senders: card alerts (lafise.com.do),
// LAFISE Digital (notificaciones.lafise.com) and instant payments (lafise.com).
const AMOUNT = String.raw`((?:USD|DOP|US\$|RD\$|\$)\s?[\d.,]+)`

export const lafise = defineBank('lafise', domainsOf('lafise'), [
  {
    // Card statement with the PDF attached ("Estado de Cuenta de Tarjeta …, Fecha de Corte …").
    id: 'account-statement',
    matches: (c) => subject(c, /estado\s+de\s+cuenta\s+de\s+tarjeta/i),
    extract: (c) => statementReceived(c),
  },
  {
    // Sent with every instant payment: the LBTR schedule, no movement data.
    id: 'schedule-notice',
    matches: (c) => subject(c, /horario/i) && /pagos?\s+al\s+instante/i.test(c.text),
    extract: (c) => ignored(c, 'schedule_notice'),
  },
  {
    // "¡Bienvenido a Bancanet!": a new online banking session. No money; like any access notice,
    // the pipeline does not keep its text (security_notice).
    id: 'security-notice',
    matches: (c) => subject(c, /bienvenido\s+(a\s+)?bancanet/i) || /se\s+ha\s+iniciado\s+una\s+nueva\s+sesi[oó]n\s+en\s+bancanet/i.test(c.text),
    extract: (c) => ignored(c, 'security_notice'),
  },
  {
    // "consumo realizado con tu tarjeta … Terminal 1234"
    id: 'card-purchase',
    matches: (c) => /consumo\s+realizado\s+con\s+tu\s+tarjeta/i.test(c.text),
    extract(c) {
      return event(c, {
        eventType: 'purchase',
        money: money(label(c, 'amount', ['MONTO'])),
        occurredOn: date(label(c, 'date', ['FECHA']), 'DD/MM/YYYY'),
        accountLast4: last4(grab(c, 'accountLast4', /Terminal\s+(\d{4})/i)),
        merchant: label(c, 'merchant', ['COMERCIO']),
      })
    },
  },
  {
    id: 'card-payment',
    matches: (c) => subject(c, /pago\s+a\s+tu\s+tarjeta/i) || /acabas\s+de\s+pagar/i.test(c.text),
    extract(c) {
      return event(c, {
        eventType: 'card_payment',
        money: money(grab(c, 'amount', new RegExp(String.raw`acabas\s+de\s+pagar\s+${AMOUNT}`, 'i'))),
        ...sentInRd(c),
        accountLast4: last4(grab(c, 'accountLast4', /tarjeta\s+de\s+cr[eé]dito[\s\S]{0,40}?termina\s+en\s+(\d{4})/i)),
        counterpartyLast4: last4(grab(c, 'counterpartyLast4', /desde\s+tu\s+cuenta:?\s*(\d{4,})/i)),
        reference: grab(c, 'reference', /n[uú]mero\s+de\s+referencia:?\s*(\w+)/i),
      })
    },
  },
  {
    id: 'instant-transfer-in',
    matches: (c) => subject(c, /transferencia\s+entrante/i) || /pago\s+al\s+instante[\s\S]{0,40}?recibida/i.test(c.text),
    extract(c) {
      const when = label(c, 'date', ['Fecha/Hora', 'Fecha'])
      return event(c, {
        eventType: 'transfer_in',
        money: money(label(c, 'amount', ['Monto total', 'Monto']), 'DOP'),
        occurredOn: date(when, 'DD/MM/YYYY'),
        occurredAt: time(when),
        accountLast4: last4(label(c, 'accountLast4', ['Número de cuenta'])),
        counterpartyName: label(c, 'counterpartyName', ['Ordenante']),
      })
    },
  },
  {
    // The source account is not in the email: matched by the database or sent to review.
    id: 'transfer-out',
    matches: (c) => subject(c, /transferencia\s+exitosa/i) || /acabas\s+de\s+realizar\s+una\s+transferencia/i.test(c.text),
    extract(c) {
      return event(c, {
        eventType: 'transfer_out',
        money: money(grab(c, 'amount', new RegExp(String.raw`transferencia\s+de\s+${AMOUNT}`, 'i'))),
        ...sentInRd(c),
        counterpartyLast4: last4(grab(c, 'counterpartyLast4', /a\s+la\s+cuenta\s+(\d{4,})/i)),
        counterpartyName: grab(c, 'counterpartyName', /a\s+la\s+cuenta\s+\d+\s+de\s+(.+?)\s+y\s+el\s+motivo/i),
        reference: grab(c, 'reference', /n[uú]mero\s+de\s+referencia:?\s*(\w+)/i),
      })
    },
  },
])
