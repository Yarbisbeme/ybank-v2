import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { ingestionKeys } from './ingestion-keys'
import { restorePendingReviews } from './pending-queue'
import type { ReviewRow } from './review-queue'
import { entersCard, matchAccountId, noticeTitle, withAnswered, withoutPairedOutgoing, type InboxMatch } from './inbox-matches'

const row = (id: string, event: object = {}, over: Partial<ReviewRow> = {}): ReviewRow => ({
  id, status: 'needs_review', reason: null, subject: 's', received_at: '2026-12-08T10:00:00Z', event, ...over,
})
const match = (over: Partial<InboxMatch> = {}): InboxMatch => ({
  transaction_id: 't', how: 'same', type: 'expense', amount: 350, currency: 'DOP', date: '2026-12-08', description: 'Almuerzo',
  account_id: 'mine', transfer_to_account_id: null, category_id: null, origin: 'manual', ...over,
})

describe('what the notice says', () => {
  it('names the merchant only when the email does', () => {
    expect(noticeTitle(row('a', { eventType: 'purchase', merchant: 'Comedor Ana' }))).toEqual({ key: 'purchaseAt', merchant: 'Comedor Ana' })
    expect(noticeTitle(row('a', { eventType: 'purchase' })).key).toBe('purchase')
    expect(noticeTitle(row('a', { eventType: 'transfer_in' })).key).toBe('arrived')
  })
})

describe('whose card it is', () => {
  it('spending comes out of the account it left', () => {
    const purchase = row('a', { eventType: 'purchase' })
    expect(entersCard(purchase, match())).toBe(false)
    expect(matchAccountId(purchase, match())).toBe('mine')
  })
  it('the arrival of a transfer goes into the account it reached', () => {
    const transfer = match({ type: 'transfer', transfer_to_account_id: 'savings' })
    expect(entersCard(row('a', { eventType: 'transfer_in' }), transfer)).toBe(true)
    expect(matchAccountId(row('a', { eventType: 'transfer_in' }), transfer)).toBe('savings')
    expect(matchAccountId(row('a', { eventType: 'transfer_out' }), transfer)).toBe('mine')
  })
  it('an arrival recorded alone shows the account that has it', () => {
    const income = match({ how: 'arrival', type: 'income', account_id: 'savings' })
    expect(entersCard(row('a', { eventType: 'transfer_out' }), income)).toBe(true)
    expect(matchAccountId(row('a', { eventType: 'transfer_out' }), income)).toBe('savings')
  })
})

describe('the pile', () => {
  const out = row('out')
  const arrival = row('in', {}, { reason_code: 'own_transfer_to_confirm', reason_params: { outgoingEmailId: 'out' } })
  const ids = (rows: ReviewRow[]) => rows.map((r) => r.id)

  it('asks once for the two emails of a transfer', () => {
    expect(ids(withoutPairedOutgoing([arrival, out, row('x')]))).toEqual(['in', 'x'])
    expect(ids(withoutPairedOutgoing([out]))).toEqual(['out'])
  })
  it('keeps the answered email in its place until the person moves on', () => {
    const answered = { rows: [row('b')], matches: [], at: 1 }
    expect(ids(withAnswered([row('a'), row('c')], answered))).toEqual(['a', 'b', 'c'])
    // Not refreshed yet: it is not shown twice.
    expect(ids(withAnswered([row('a'), row('b'), row('c')], answered))).toEqual(['a', 'b', 'c'])
    expect(ids(withAnswered([row('a')], null))).toEqual(['a'])
  })
  it('Undo brings its emails back at once, in order', () => {
    const client = new QueryClient()
    const at = (id: string, received_at: string) => row(id, {}, { received_at })
    client.setQueryData(ingestionKeys.pending, [at('new', '2026-12-09T00:00:00Z'), at('old', '2026-12-01T00:00:00Z')])
    restorePendingReviews(client, [at('mid', '2026-12-05T00:00:00Z')])
    expect(ids(client.getQueryData<ReviewRow[]>(ingestionKeys.pending)!)).toEqual(['new', 'mid', 'old'])
  })
})
