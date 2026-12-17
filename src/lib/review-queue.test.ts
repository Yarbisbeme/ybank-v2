import { describe, expect, it } from 'vitest'
import {
  PENDING_REVIEW_STATUSES,
  canAnnotateNotice,
  detectSwipeAxis,
  partitionReviewRows,
  prefillFromEvent,
  reasonText,
  resolveSwipeAction,
  reviewItemKind,
  reviewItemView,
  receiptSign,
  ownAccountConfirmation,
  ownAccountPayload,
  ownTransferConfirmation,
  otherIncomePrefill,
  transferDestinationConfirmation,
  transferDestinationPayload,
  resolveTransferDestinationState,
  reviewReason,
  reviewPreview,
} from './review-queue'

// Review queue for bank emails (doc 06 §3.3): what each pending email says and how it
// pre-fills the movement form. The DB decides what is pending and records it on confirm.

describe('PENDING_REVIEW_STATUSES', () => {
  it('what still needs the person', () => {
    expect(PENDING_REVIEW_STATUSES).toEqual(['needs_review', 'unknown_template', 'failed'])
  })
})

describe('reasonText', () => {
  it('reasons from the DB are already Spanish sentences', () => {
    expect(reasonText('No encontramos una cuenta DOP terminada en 1234', 'needs_review'))
      .toBe('No encontramos una cuenta DOP terminada en 1234')
  })

  it('codes are translated, never shown raw', () => {
    expect(reasonText('declined', 'needs_review')).toBe('El banco rechazó esta operación.')
    expect(reasonText('schedule_notice', 'needs_review')).toBe('Es un aviso de un pago programado, no un movimiento.')
    expect(reasonText('paired_with_existing_movement', 'recorded')).toBe('Emparejado con un movimiento que ya existía.')
    expect(reasonText('repeat_of_deleted_movement', 'ignored')).toBe('Es otro aviso de un movimiento que borraste.')
  })

  it('without a reason, the status explains it', () => {
    expect(reasonText(null, 'unknown_template')).toBe('Aún no reconocemos este formato de correo.')
    expect(reasonText(null, 'failed')).toBe('No pudimos leer este correo.')
    expect(reasonText(null, 'needs_review')).toBe('Revísalo antes de registrarlo.')
  })
})

describe('reviewItemView', () => {
  const row = (event: Record<string, unknown> | null) => ({
    id: 'e1',
    status: 'needs_review',
    reason: null,
    subject: 'Notificación de consumo',
    received_at: '2026-11-30T14:00:00Z',
    event,
  })

  it('leads with the amount; the merchant or the counterparty names it', () => {
    expect(reviewItemView(row({ amount: '1234.50', currency: 'DOP', occurredOn: '2026-11-29', merchant: 'SUPERMERCADO X' })))
      .toMatchObject({ amount: 1234.5, currency: 'DOP', title: 'SUPERMERCADO X', date: '2026-11-29' })
    expect(reviewItemView(row({ amount: '50.00', currency: 'USD', occurredOn: '2026-11-29', counterpartyName: 'Ana' })).title)
      .toBe('Ana')
  })

  it('nothing to name it: no title (the screen words it), never a Spanish placeholder', () => {
    expect(reviewItemView({ ...row(null), subject: null }).title).toBeNull()
  })

  it('without its own date, the item takes the RD day the email arrived (not the UTC one)', () => {
    // 10:18 p. m. on Dec 1 in RD; it used to read "2 dic".
    expect(reviewItemView({ ...row(null), received_at: '2026-12-02T02:18:00Z' }).date).toBe('2026-12-01')
  })

  it('an email nobody could read shows its subject and no amount', () => {
    expect(reviewItemView(row(null))).toMatchObject({
      amount: null,
      title: 'Notificación de consumo',
      date: '2026-11-30',
    })
  })
})

describe('receipt sign (M15)', () => {
  const row = (eventType: string | undefined) => ({
    id: 'e1',
    status: 'needs_review',
    reason: null,
    subject: null,
    received_at: '2026-11-30T14:00:00Z',
    event: eventType ? { amount: '100.00', currency: 'DOP', eventType } : null,
  })

  it('the receipt is what the movement would be: money out, money in, or between accounts', () => {
    expect(['purchase', 'fee', 'bill_payment'].map((e) => reviewItemView(row(e)).type)).toEqual(['expense', 'expense', 'expense'])
    expect(['transfer_in', 'reversal', 'informative'].map((e) => reviewItemView(row(e)).type)).toEqual(['income', 'income', 'income'])
    expect(['transfer_out', 'card_payment', 'cash_withdrawal'].map((e) => reviewItemView(row(e)).type)).toEqual(['transfer', 'transfer', 'transfer'])
  })

  it('an email nobody could read is treated as a spend, as its form opens', () => {
    expect(reviewItemView(row(undefined)).type).toBe('expense')
    expect(reviewItemView(row('something_new')).type).toBe('expense')
  })

  it('a spend shows minus, money in shows plus, a transfer shows no sign', () => {
    expect(receiptSign('expense')).toBe('negative')
    expect(receiptSign('income')).toBe('positive')
    expect(receiptSign('transfer')).toBe('none')
  })
})

describe('prefillFromEvent', () => {
  const accounts = [
    { id: 'pop', currency: 'DOP', last_4_digits: '1234', is_active: true },
    { id: 'pop-usd', currency: 'USD', last_4_digits: '1234', is_active: true },
    { id: 'qik', currency: 'DOP', last_4_digits: '2172', is_active: true },
    { id: 'old', currency: 'DOP', last_4_digits: '9999', is_active: false },
  ]
  const aliases = [{ account_id: 'qik', last4: '5555' }]

  it('a purchase: expense on the account with those digits and that currency', () => {
    expect(
      prefillFromEvent(
        { eventType: 'purchase', amount: '850.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '1234', merchant: 'FARMACIA' },
        accounts,
        aliases,
      ),
    ).toEqual({ type: 'expense', amount: 850, date: '2026-11-29', account_id: 'pop', transfer_to_account_id: null, description: 'FARMACIA' })
  })

  it('digits learned for an account (aliases) also suggest it', () => {
    expect(prefillFromEvent({ eventType: 'purchase', amount: '1.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '5555' }, accounts, aliases).account_id)
      .toBe('qik')
  })

  it('a certificate\'s money back (informative) is filled in as income on its account, never as an expense', () => {
    expect(
      prefillFromEvent(
        { eventType: 'informative', amount: '6931.33', currency: 'DOP', occurredOn: '2026-12-01', accountLast4: '1234', merchant: 'Cancelación de certificado' },
        accounts,
        [],
      ),
    ).toEqual({ type: 'income', amount: 6931.33, date: '2026-12-01', account_id: 'pop', transfer_to_account_id: null, description: 'Cancelación de certificado' })
  })

  it('money in is income; money out to another account is a transfer with its destination', () => {
    expect(prefillFromEvent({ eventType: 'transfer_in', amount: '10.00', currency: 'DOP', occurredOn: '2026-11-29' }, accounts, []).type).toBe('income')
    expect(
      prefillFromEvent(
        { eventType: 'transfer_out', amount: '10.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '1234', counterpartyLast4: '2172' },
        accounts,
        [],
      ),
    ).toMatchObject({ type: 'transfer', account_id: 'pop', transfer_to_account_id: 'qik' })
  })

  describe('a card payment: from the account the money left, to the card', () => {
    const withCard = [
      ...accounts,
      { id: 'card', currency: 'DOP', last_4_digits: '0802', is_active: true },
      { id: 'card-usd', currency: 'USD', last_4_digits: '0802', is_active: true },
      { id: 'savings', currency: 'DOP', last_4_digits: '9287', is_active: true },
    ]

    it('in the same currency: source is the account (counterparty), destination the card', () => {
      expect(
        prefillFromEvent(
          { eventType: 'card_payment', amount: '2500.00', currency: 'DOP', occurredOn: '2026-12-04', accountLast4: '0802', counterpartyLast4: '9287' },
          withCard,
          [],
        ),
      ).toEqual({ type: 'transfer', amount: 2500, date: '2026-12-04', account_id: 'savings', transfer_to_account_id: 'card', description: '' })
    })

    const dollarPayment = { eventType: 'card_payment', amount: '35.48', currency: 'USD', occurredOn: '2026-12-07', accountLast4: '0802', counterpartyLast4: '9287' }

    it('in dollars from pesos (staging, 2026-12-07): the pesos that leave at the app rate, never the dollars as pesos', () => {
      expect(prefillFromEvent(dollarPayment, withCard, [], 62.9)).toEqual({
        type: 'transfer',
        amount: 2231.69,
        exchange_rate: 62.9,
        date: '2026-12-07',
        account_id: 'savings',
        transfer_to_account_id: 'card-usd',
        description: '',
      })
    })

    it('in dollars from pesos with no rate known: the amount is left for the person', () => {
      const prefill = prefillFromEvent(dollarPayment, withCard, [])
      expect(prefill.amount).toBe(0)
      expect(prefill.exchange_rate).toBeUndefined()
      expect(prefill.transfer_to_account_id).toBe('card-usd')
    })

    it('never the card as the source, even when the account is unknown', () => {
      const prefill = prefillFromEvent(
        { eventType: 'card_payment', amount: '10.00', currency: 'USD', occurredOn: '2026-12-07', accountLast4: '0802', counterpartyLast4: '0000' },
        withCard,
        [],
      )
      expect(prefill.account_id).toBe('')
      expect(prefill.transfer_to_account_id).toBe('card-usd')
      expect(prefill.amount).toBe(10)
    })
  })

  it('no suggestion when the digits match none, several, or only an archived account', () => {
    expect(prefillFromEvent({ eventType: 'purchase', amount: '1.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '0000' }, accounts, []).account_id).toBe('')
    expect(prefillFromEvent({ eventType: 'purchase', amount: '1.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '9999' }, accounts, []).account_id).toBe('')
  })
})

describe('reviewItemKind and partitionReviewRows', () => {
  const makeRow = (
    id: string,
    overrides: Partial<{ status: string; reason: string | null; event: unknown }> = {},
  ) => ({
    id,
    status: overrides.status ?? 'needs_review',
    reason: overrides.reason ?? null,
    subject: 'Correo',
    received_at: '2026-11-30T14:00:00Z',
    event:
      overrides.event !== undefined
        ? overrides.event
        : { amount: '500.00', currency: 'DOP', merchant: 'COMERCIO' },
  })

  it('classifies actionable bank drafts vs informative/unreadable notices', () => {
    expect(reviewItemKind(makeRow('1'))).toBe('draft')
    expect(reviewItemKind(makeRow('2', { reason: 'declined' }))).toBe('notice')
    expect(reviewItemKind(makeRow('3', { reason: 'schedule_notice' }))).toBe('notice')
    expect(reviewItemKind(makeRow('4', { status: 'failed', event: null }))).toBe('notice')
    expect(reviewItemKind(makeRow('5', { status: 'unknown_template', event: null }))).toBe('notice')
    expect(reviewItemKind(makeRow('6', { event: { merchant: 'Sin monto' } }))).toBe('notice')
  })

  it('allows manual entry only on unknown_template and failed notices', () => {
    expect(canAnnotateNotice({ status: 'unknown_template', reason: null })).toBe(true)
    expect(canAnnotateNotice({ status: 'failed', reason: null })).toBe(true)
    expect(canAnnotateNotice({ status: 'needs_review', reason: 'declined' })).toBe(false)
  })

  it('partitions rows preserving relative order', () => {
    const rows = [
      makeRow('d1'),
      makeRow('n1', { reason: 'declined' }),
      makeRow('d2'),
      makeRow('n2', { status: 'failed', event: null }),
    ]
    const { drafts, notices } = partitionReviewRows(rows)
    expect(drafts.map((r) => r.id)).toEqual(['d1', 'd2'])
    expect(notices.map((r) => r.id)).toEqual(['n1', 'n2'])
  })

  it('a statement by email is its own group, never a note nor a draft (phase F)', () => {
    const statement = { ...makeRow('s1', { reason: 'statement_received', event: null }), reason_code: 'statement_received', bank_id: 'bhd' }
    expect(reviewItemKind(statement)).toBe('statement')
    const { drafts, notices, statements } = partitionReviewRows([makeRow('d1'), statement, makeRow('n1', { reason: 'declined' })])
    expect(statements.map((r) => r.id)).toEqual(['s1'])
    expect(notices.map((r) => r.id)).toEqual(['n1'])
    expect(drafts.map((r) => r.id)).toEqual(['d1'])
  })
})

describe('swipe axis and action thresholds', () => {
  it('stays unlocked under jitter and separates horizontal vs vertical gestures', () => {
    expect(detectSwipeAxis(4, 3)).toBeNull()
    expect(detectSwipeAxis(24, 8)).toBe('horizontal')
    expect(detectSwipeAxis(-24, 10)).toBe('horizontal')
    expect(detectSwipeAxis(10, 24)).toBe('vertical')
  })

  it('triggers left/right actions only past threshold and when right swipe is allowed', () => {
    expect(resolveSwipeAction(-60, 360, { allowRight: true })).toBeNull()
    expect(resolveSwipeAction(-105, 360, { allowRight: true })).toBe('left')
    expect(resolveSwipeAction(105, 360, { allowRight: true })).toBe('right')
    expect(resolveSwipeAction(105, 360, { allowRight: false })).toBeNull()
  })
})

describe('reviewReason (i18n: the code and its params, the Spanish text as fallback)', () => {
  const base = { status: 'needs_review', reason: null as string | null }
  it('reason_code and reason_params come first', () => {
    expect(reviewReason({ ...base, reason: 'unknown sender x', reason_code: 'unknown_sender', reason_params: { domain: 'mail.example' } }))
      .toEqual({ code: 'unknown_sender', params: { domain: 'mail.example' }, text: 'unknown sender x' })
  })
  it('older rows: a reason that is already a code becomes the code', () => {
    expect(reviewReason({ ...base, reason: 'declined' })).toMatchObject({ code: 'declined', text: 'El banco rechazó esta operación.' })
  })
  it('without any reason, the status gives the code', () => {
    expect(reviewReason({ status: 'failed', reason: null })).toMatchObject({ code: 'failed', text: 'No pudimos leer este correo.' })
    expect(reviewReason({ status: 'needs_review', reason: null })).toMatchObject({ code: 'needs_review' })
  })
  it('a Spanish sentence without a code keeps its text and no code', () => {
    expect(reviewReason({ ...base, reason: 'Algo que dijo la BD' })).toEqual({ code: null, params: {}, text: 'Algo que dijo la BD' })
  })
  it('params that are not plain values are dropped', () => {
    expect(reviewReason({ ...base, reason_code: 'x', reason_params: { a: 'b', n: 2, o: { deep: 1 } } }).params).toEqual({ a: 'b', n: '2' })
  })
})

describe('reviewItemKind with reason_code (doc 06 §5.6)', () => {
  const row = (reason_code: string | null) => ({
    status: 'needs_review', reason: null, reason_code,
    event: { amount: '500.00', currency: 'DOP', counterpartyName: 'ana lafise' },
  })
  it('a code that is only a notice is a notice even without the legacy reason', () => {
    expect(reviewItemKind(row('declined'))).toBe('notice')
  })
  it('a transfer to what looks like an own account has an amount: it is a draft', () => {
    expect(reviewItemKind(row('own_account_to_confirm'))).toBe('draft')
  })
  it('a bank email forwarded by hand is a draft to confirm, with its own reason (doc 06 §5.7)', () => {
    expect(reviewItemKind(row('forwarded_email'))).toBe('draft')
    expect(reasonText('forwarded_email', 'needs_review')).toBe('Lo reenviaste tú: revisa los datos antes de registrarlo.')
  })
  it('an account statement is only a notice', () => {
    expect(reviewItemKind(row('account_statement'))).toBe('notice')
  })
  it('an email too big to be read is only a notice that says what to do', () => {
    expect(reviewItemKind(row('email_too_large'))).toBe('notice')
    expect(reasonText('email_too_large', 'needs_review')).toContain('Importar estado')
  })
})

describe('ownAccountConfirmation', () => {
  const accounts = [
    { id: 'lafise', type: 'savings', currency: 'DOP', last_4_digits: null, is_active: true, institution: { bank_code: 'lafise' } },
    { id: 'apap', type: 'savings', currency: 'DOP', last_4_digits: '4321', is_active: true, institution: { bank_code: 'apap' } },
    { id: 'apap-usd', type: 'savings', currency: 'USD', last_4_digits: null, is_active: true, institution: { bank_code: 'apap' } },
    { id: 'card', type: 'credit_card', currency: 'DOP', last_4_digits: null, is_active: true, institution: { bank_code: 'lafise' } },
  ]
  const row = (params: Record<string, unknown>, event: Record<string, unknown> = {}) => ({
    id: 'e1', status: 'needs_review', reason: null, subject: null, received_at: '2026-12-01T12:00:00Z',
    reason_code: 'own_account_to_confirm',
    reason_params: { nickname: 'ana apap', ...params },
    event: { eventType: 'transfer_out', bankId: 'lafise', amount: '2500.00', currency: 'DOP', occurredOn: '2026-12-01', counterpartyName: 'ANA APAP', ...event },
  })

  it('suggests the account the DB proposed; the source is the only account at the sending bank', () => {
    expect(ownAccountConfirmation(row({ suggestedAccountId: 'apap', bankName: 'APAP' }), accounts, [])).toEqual({
      nickname: 'ana apap', bankName: 'APAP', amount: 2500, currency: 'DOP', date: '2026-12-01',
      sourceAccountId: 'lafise', destinationAccountId: 'apap',
    })
  })
  it('the digits in the email win to pick the source', () => {
    expect(ownAccountConfirmation(row({ suggestedAccountId: 'lafise' }, { bankId: 'apap', accountLast4: '4321' }), accounts, [])?.sourceAccountId).toBe('apap')
  })
  it('no suggestion, or one the person cannot use (other currency, the source itself): the person chooses', () => {
    expect(ownAccountConfirmation(row({ suggestedAccountId: null, bankName: null }), accounts, [])?.destinationAccountId).toBe('')
    expect(ownAccountConfirmation(row({ suggestedAccountId: 'apap-usd' }), accounts, [])?.destinationAccountId).toBe('')
    expect(ownAccountConfirmation(row({ suggestedAccountId: 'lafise' }), accounts, [])?.destinationAccountId).toBe('')
  })
  it('the source is left to the person when the bank has none or several accounts', () => {
    expect(ownAccountConfirmation(row({}, { bankId: 'scotia' }), accounts, [])?.sourceAccountId).toBe('')
  })
  it('only for own_account_to_confirm', () => {
    expect(ownAccountConfirmation({ ...row({}), reason_code: 'declined' }, accounts, [])).toBeNull()
  })
})

describe('ownAccountPayload', () => {
  const c = { nickname: 'ana apap', bankName: 'APAP', amount: 2500, currency: 'DOP', date: '2026-12-01', sourceAccountId: 'lafise', destinationAccountId: 'apap' }
  it('"Sí, es mía": a transfer between the two accounts', () => {
    expect(ownAccountPayload(c, 'apap')).toEqual({
      type: 'transfer', accountId: 'lafise', destinationAccountId: 'apap', amount: 2500, date: '2026-12-01', note: 'ana apap',
    })
  })
  it('"No, es de otra persona": a transfer out with no destination account', () => {
    expect(ownAccountPayload(c, null)).toMatchObject({ type: 'transfer', accountId: 'lafise', destinationAccountId: null })
  })
})

describe('prefillFromEvent: source by the sending bank when the email has no digits', () => {
  it('the only checking/savings account at that bank in that currency', () => {
    const accounts = [
      { id: 'lafise', type: 'savings', currency: 'DOP', is_active: true, institution: { bank_code: 'lafise' } },
      { id: 'card', type: 'credit_card', currency: 'DOP', is_active: true, institution: { bank_code: 'lafise' } },
    ]
    expect(prefillFromEvent({ eventType: 'purchase', amount: '10.00', currency: 'DOP', bankId: 'lafise' }, accounts, []).account_id).toBe('lafise')
  })
})

describe('ownTransferConfirmation & otherIncomePrefill (doc 06 §5.9 E2/E3)', () => {
  const accounts = [
    { id: 'scotia', name: 'Scotiabank DOP', type: 'savings', currency: 'DOP', last_4_digits: '1111', is_active: true, institution: { bank_code: 'scotiabank', name: 'Scotiabank' } },
    { id: 'lafise', name: 'LAFISE Ahorros', type: 'savings', currency: 'DOP', last_4_digits: '2222', is_active: true, institution: { bank_code: 'lafise', name: 'Banco LAFISE' } },
    { id: 'inactive', name: 'Cerrada', type: 'savings', currency: 'DOP', is_active: false, institution: { bank_code: 'apap' } },
  ]
  const row = (params: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
    id: 'email-in',
    status: 'needs_review',
    reason: null,
    reason_code: 'own_transfer_to_confirm',
    reason_params: {
      sourceAccountId: 'scotia',
      sourceAccountName: 'Scotiabank DOP',
      destinationAccountId: 'lafise',
      date: '2026-11-28',
      ...params,
    },
    subject: 'Transferencia recibida',
    received_at: '2026-12-01T14:00:00Z',
    event: {
      eventType: 'transfer_in',
      bankId: 'lafise',
      amount: '15000.00',
      currency: 'DOP',
      occurredOn: '2026-12-01',
    },
    ...overrides,
  })

  it('builds E3 confirmation when outgoing transfer already exists (transactionId)', () => {
    expect(ownTransferConfirmation(row({ transactionId: 'tx-out' }), accounts)).toEqual({
      amount: 15000,
      currency: 'DOP',
      date: '2026-12-01',
      sentDate: '2026-11-28',
      sourceAccountId: 'scotia',
      sourceAccountName: 'Scotiabank DOP',
      destinationAccountId: 'lafise',
      destinationAccountName: 'LAFISE Ahorros',
      sourceKind: 'transaction',
      transactionId: 'tx-out',
      outgoingEmailId: null,
    })
  })

  it('builds E2 confirmation when outgoing email is waiting in inbox (outgoingEmailId)', () => {
    expect(ownTransferConfirmation(row({ outgoingEmailId: 'email-out' }), accounts)).toMatchObject({
      sourceKind: 'outgoing_email',
      transactionId: null,
      outgoingEmailId: 'email-out',
    })
  })

  it('builds W1 confirmation when the transfer already reaches this account (linked)', () => {
    expect(ownTransferConfirmation(row({ transactionId: 'tx-out', linked: true }), accounts)).toMatchObject({
      sourceKind: 'linked_transfer',
      transactionId: 'tx-out',
      outgoingEmailId: null,
      sentDate: '2026-11-28',
    })
  })

  it('a linked suggestion without its transfer id is not a confirmation', () => {
    expect(ownTransferConfirmation(row({ linked: true }), accounts)).toBeNull()
  })

  it('returns null when reason_code does not match, accounts are inactive/same, or link id is missing', () => {
    expect(ownTransferConfirmation(row({ transactionId: 'tx-1' }, { reason_code: 'declined' }), accounts)).toBeNull()
    expect(ownTransferConfirmation(row({}), accounts)).toBeNull()
    expect(ownTransferConfirmation(row({ transactionId: 'tx-1', destinationAccountId: 'inactive' }), accounts)).toBeNull()
    expect(ownTransferConfirmation(row({ transactionId: 'tx-1', destinationAccountId: 'scotia' }), accounts)).toBeNull()
  })

  it('pre-fills another income directly on destination account', () => {
    const emailRow = row({ transactionId: 'tx-out' })
    const conf = ownTransferConfirmation(emailRow, accounts)!
    expect(otherIncomePrefill(emailRow, conf)).toEqual({
      type: 'income',
      amount: 15000,
      date: '2026-12-01',
      account_id: 'lafise',
      transfer_to_account_id: null,
      description: '',
    })
  })
})

describe('transferDestinationConfirmation & partitionReviewRows (doc 06 §5.9 E1/E5)', () => {
  const accounts = [
    { id: 'scotia', name: 'Scotiabank DOP', type: 'savings', currency: 'DOP', is_active: true, institution: { bank_code: 'scotiabank', name: 'Scotiabank' } },
    { id: 'lafise', name: 'LAFISE Ahorros', type: 'savings', currency: 'DOP', is_active: true, institution: { bank_code: 'lafise', name: 'Banco LAFISE' } },
  ]
  const unknownRow = (id = 'email-out', params: Record<string, unknown> = {}) => ({
    id,
    status: 'needs_review',
    reason: null,
    reason_code: 'transfer_destination_unknown',
    reason_params: { sourceAccountId: 'scotia', sourceAccountName: 'Scotiabank DOP', ...params },
    subject: 'Transferencia a terceros',
    received_at: '2026-11-28T10:00:00Z',
    event: { eventType: 'transfer_out', bankId: 'scotiabank', amount: '8400.00', currency: 'DOP', occurredOn: '2026-11-28' },
  })

  it('extracts source account and builds own or third-party payload', () => {
    const conf = transferDestinationConfirmation(unknownRow(), accounts, [])
    expect(conf).toEqual({
      amount: 8400,
      currency: 'DOP',
      date: '2026-11-28',
      sourceAccountId: 'scotia',
      sourceAccountName: 'Scotiabank DOP',
      bankName: 'Scotiabank',
      note: '',
      suggestedAccountId: '',
      suggestedAccountName: '',
    })
    expect(transferDestinationPayload(conf!, 'lafise')).toEqual({
      type: 'transfer',
      accountId: 'scotia',
      destinationAccountId: 'lafise',
      amount: 8400,
      date: '2026-11-28',
      note: '',
    })
    expect(transferDestinationPayload(conf!, null)).toMatchObject({
      type: 'transfer',
      accountId: 'scotia',
      destinationAccountId: null,
    })
  })

  it('returns null for other reason codes', () => {
    expect(transferDestinationConfirmation({ ...unknownRow(), reason_code: 'needs_review' }, accounts, [])).toBeNull()
  })

  it('#136: offers the account the DB suggests, named as the person calls it today', () => {
    const conf = transferDestinationConfirmation(
      unknownRow('email-out', { suggestedAccountId: 'lafise', suggestedAccountName: 'LAFISE (old name)' }),
      accounts,
      [],
    )
    expect(conf).toMatchObject({ suggestedAccountId: 'lafise', suggestedAccountName: 'LAFISE Ahorros' })
  })

  it('#136: no suggestion the person cannot use (archived, other currency, the source itself, unknown)', () => {
    const more = [
      ...accounts,
      { id: 'old', name: 'Vieja', type: 'savings', currency: 'DOP', is_active: false, institution: null },
      { id: 'usd', name: 'LAFISE USD', type: 'savings', currency: 'USD', is_active: true, institution: null },
    ]
    for (const suggestedAccountId of ['old', 'usd', 'scotia', 'missing']) {
      const conf = transferDestinationConfirmation(
        unknownRow('email-out', { suggestedAccountId, suggestedAccountName: 'X' }),
        more,
        [],
      )
      expect(conf, suggestedAccountId).toMatchObject({ suggestedAccountId: '', suggestedAccountName: '' })
    }
  })

  it('places own_transfer_to_confirm ahead of its linked outgoingEmailId draft', () => {
    const out = unknownRow('email-out')
    const incoming = {
      id: 'email-in',
      status: 'needs_review',
      reason: null,
      reason_code: 'own_transfer_to_confirm',
      reason_params: { outgoingEmailId: 'email-out', sourceAccountId: 'scotia', destinationAccountId: 'lafise' },
      subject: 'Transferencia recibida',
      received_at: '2026-12-01T14:00:00Z',
      event: { eventType: 'transfer_in', amount: '8400.00', currency: 'DOP', occurredOn: '2026-12-01' },
    }
    const { drafts } = partitionReviewRows([out, incoming])
    expect(drafts.map((d) => d.id)).toEqual(['email-in', 'email-out'])
  })

  it('resolveTransferDestinationState synchronizes heading, mode, and canConfirm with the chosen account', () => {
    const conf = { suggestedAccountId: 'lafise', suggestedAccountName: 'LAFISE Ahorros' }
    const list = [
      { id: 'lafise', name: 'LAFISE Ahorros' },
      { id: 'pop', name: 'Popular' },
    ]
    expect(resolveTransferDestinationState(conf, 'lafise', list)).toEqual({
      headingTarget: 'LAFISE Ahorros?',
      mode: 'suggested',
      chosenName: 'LAFISE Ahorros',
      canConfirm: true,
    })
    expect(resolveTransferDestinationState(conf, 'pop', list)).toEqual({
      headingTarget: 'Popular?',
      mode: 'chosen',
      chosenName: 'Popular',
      canConfirm: true,
    })
    expect(resolveTransferDestinationState(conf, '', list)).toEqual({
      headingTarget: '?',
      mode: 'none',
      chosenName: null,
      canConfirm: false,
    })
  })
})

// "Por revisar" on Inicio (tablet and desktop): what came from the bank but does not count yet.
describe('reviewPreview', () => {
  const banks = [{ bank_code: 'lafise', name: 'LAFISE' }, { bank_code: 'apap', name: 'APAP' }]
  const email = (id: string, event: unknown, subject: string | null = null) => ({
    id,
    status: 'needs_review',
    reason: null,
    subject,
    received_at: '2026-12-07T14:00:00Z',
    event,
  })

  it('shows at most 3, newest first as they come, and counts them all', () => {
    const rows = [1, 2, 3, 4].map((n) => email(String(n), { eventType: 'purchase', amount: '10', merchant: 'M' + n }))
    const preview = reviewPreview(rows, banks)
    expect(preview.total).toBe(4)
    expect(preview.items.map((i) => i.id)).toEqual(['1', '2', '3'])
  })

  it('a purchase goes out, a transfer received comes in, each with its bank', () => {
    const { items } = reviewPreview(
      [
        email('a', { eventType: 'purchase', amount: '1245', currency: 'DOP', merchant: 'Supermercados Bravo', bankId: 'lafise' }),
        email('b', { eventType: 'transfer_in', amount: '5000', currency: 'DOP', bankId: 'apap' }, 'Transferencia recibida'),
      ],
      banks,
    )
    expect(items[0]).toMatchObject({ title: 'Supermercados Bravo', bankName: 'LAFISE', amount: 1245, currency: 'DOP', direction: 'out' })
    expect(items[1]).toMatchObject({ title: 'Transferencia recibida', bankName: 'APAP', amount: 5000, direction: 'in' })
  })

  it('an email without an amount shows none (never 0) and no direction', () => {
    const [item] = reviewPreview([email('x', null, 'Aviso')], banks).items
    expect(item).toMatchObject({ amount: null, direction: null, bankName: null, title: 'Aviso' })
  })

  it('nothing to review: empty', () => {
    expect(reviewPreview([], banks)).toEqual({ total: 0, items: [] })
  })
})
