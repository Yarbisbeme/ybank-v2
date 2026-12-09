import { describe, expect, it } from 'vitest';
import { cardExpired, debitCardChanged, debitCardOf, toDbNetwork, type DigitAliasRow } from './debit-card';

const row = (over: Partial<DigitAliasRow>): DigitAliasRow => ({
  account_id: 'a1',
  last4: '7777',
  source: 'manual',
  is_current: false,
  network: null,
  expiry_date: null,
  created_at: '2026-12-01T00:00:00Z',
  ...over,
});

describe('debitCardOf', () => {
  it('an account without rows has no card, nothing learned and no history', () => {
    expect(debitCardOf([], 'a1')).toEqual({ card: null, learned: [], history: [] });
  });

  it('the current row is the card, with its network shown as on the card face', () => {
    const view = debitCardOf([row({ is_current: true, network: 'visa', expiry_date: '03/28' })], 'a1');
    expect(view.card).toEqual({ last4: '7777', network: 'VISA', expiry: '03/28' });
  });

  it('learned digits are offered only while there is no card', () => {
    const learned = row({ last4: '5150', source: 'learned' });
    expect(debitCardOf([learned], 'a1').learned).toEqual(['5150']);
    expect(debitCardOf([learned, row({ is_current: true })], 'a1').learned).toEqual([]);
  });

  it('a replaced or removed card and replaced own digits are history, newest first', () => {
    const view = debitCardOf(
      [
        row({ last4: '3049', source: 'manual', created_at: '2026-01-01T00:00:00Z' }),
        row({ last4: '9031', source: 'replaced', created_at: '2026-06-01T00:00:00Z' }),
        row({ last4: '5150', source: 'manual', is_current: true }),
      ],
      'a1',
    );
    expect(view.history).toEqual(['9031', '3049']);
    expect(view.card?.last4).toBe('5150');
  });

  it('rows of other accounts are ignored', () => {
    expect(debitCardOf([row({ account_id: 'b2', is_current: true })], 'a1').card).toBeNull();
  });
});

describe('toDbNetwork', () => {
  it('maps the card face networks to the DB values', () => {
    expect(toDbNetwork('VISA')).toBe('visa');
    expect(toDbNetwork('Mastercard')).toBe('mastercard');
    expect(toDbNetwork('')).toBeNull();
  });
});

describe('debitCardChanged', () => {
  const saved = { last4: '7777', network: 'VISA' as const, expiry: '03/28' };
  it('a new card is a change', () => {
    expect(debitCardChanged(saved, null)).toBe(true);
  });
  it('the same card is not', () => {
    expect(debitCardChanged({ ...saved }, saved)).toBe(false);
  });
  it('other digits, network or expiry are', () => {
    expect(debitCardChanged({ ...saved, last4: '5150' }, saved)).toBe(true);
    expect(debitCardChanged({ ...saved, network: '' }, saved)).toBe(true);
    expect(debitCardChanged({ ...saved, expiry: '04/29' }, saved)).toBe(true);
  });
});

describe('cardExpired', () => {
  const today = new Date(2026, 11, 8); // December 2026
  it('a card is valid through its expiry month', () => {
    expect(cardExpired('12/26', today)).toBe(false);
    expect(cardExpired('03/28', today)).toBe(false);
  });
  it('a past month is expired', () => {
    expect(cardExpired('10/26', today)).toBe(true);
    expect(cardExpired('01/25', today)).toBe(true);
  });
  it('an incomplete or empty expiry is not expired', () => {
    expect(cardExpired('', today)).toBe(false);
    expect(cardExpired('1/2', today)).toBe(false);
    expect(cardExpired(null, today)).toBe(false);
  });
});
