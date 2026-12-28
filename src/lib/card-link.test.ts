import { describe, expect, it } from 'vitest';
import { accountAnsweringTo, cardLinkChoice } from './card-link';

// Buzón (owner 2026-12-27): a debit card purchase whose digits YBank does not know can be linked
// to one of the person's savings or checking accounts, so it and the next ones land there.

const account = (id: string, patch: Record<string, unknown> = {}) => ({
  id,
  name: id,
  type: 'savings',
  currency: 'DOP',
  is_active: true,
  institution_id: 'inst-popular',
  institution: { name: 'Banco Popular' },
  last_4_digits: null,
  ...patch,
});

const offer = { institutionId: 'inst-popular', currency: 'DOP' };

describe('cardLinkChoice', () => {
  it('offers active savings and checking accounts in that currency, the ones at that bank first', () => {
    const accounts = [
      account('Zeta BHD', { institution_id: 'inst-bhd', institution: { name: 'Banco BHD' } }),
      account('Nómina', { type: 'checking' }),
      account('Ahorro'),
      account('Visa', { type: 'credit_card' }),
      account('Efectivo', { type: 'cash', institution_id: null, institution: null }),
      account('Dólares', { currency: 'USD' }),
      account('Archivada', { is_active: false }),
    ];
    const { targets } = cardLinkChoice(offer, accounts, []);
    expect(targets.map((t) => t.accountId)).toEqual(['Ahorro', 'Nómina', 'Zeta BHD']);
    expect(targets.map((t) => t.sameBank)).toEqual([true, true, false]);
    expect(targets[2].bankName).toBe('Banco BHD');
  });

  it('preselects the account only when it is the single one at that bank', () => {
    expect(cardLinkChoice(offer, [account('Ahorro'), account('Otra', { institution_id: 'x' })], []).suggestedId).toBe('Ahorro');
    expect(cardLinkChoice(offer, [account('Ahorro'), account('Nómina')], []).suggestedId).toBeNull();
    expect(cardLinkChoice(offer, [account('Otra', { institution_id: 'x' })], []).suggestedId).toBeNull();
  });

  it('says which card an account has now, since linking replaces it', () => {
    const aliases = [
      { account_id: 'Ahorro', last4: '5678', is_current: true },
      { account_id: 'Ahorro', last4: '1111', is_current: false },
    ];
    const { targets } = cardLinkChoice(offer, [account('Ahorro'), account('Nómina')], aliases);
    expect(targets.find((t) => t.accountId === 'Ahorro')?.currentCard).toBe('5678');
    expect(targets.find((t) => t.accountId === 'Nómina')?.currentCard).toBeNull();
  });

  it('with no account that can take a card, there is nothing to choose', () => {
    expect(cardLinkChoice(offer, [account('Visa', { type: 'credit_card' })], [])).toEqual({ targets: [], suggestedId: null });
  });
});

describe('accountAnsweringTo', () => {
  it('finds the one active account with those digits as its number, its card or its history', () => {
    const accounts = [account('Ahorro', { last_4_digits: '9999' }), account('Nómina')];
    expect(accountAnsweringTo('9999', 'DOP', accounts, [])?.id).toBe('Ahorro');
    expect(accountAnsweringTo('1234', 'DOP', accounts, [{ account_id: 'Nómina', last4: '1234', is_current: false }])?.id).toBe('Nómina');
  });

  it('none when they are unknown, in another currency, archived or on two accounts', () => {
    const aliases = [{ account_id: 'Ahorro', last4: '1234', is_current: true }];
    expect(accountAnsweringTo('1234', 'DOP', [account('Nómina')], aliases)).toBeNull();
    expect(accountAnsweringTo('1234', 'USD', [account('Ahorro')], aliases)).toBeNull();
    expect(accountAnsweringTo('1234', 'DOP', [account('Ahorro', { is_active: false })], aliases)).toBeNull();
    expect(accountAnsweringTo('1234', 'DOP', [account('Ahorro'), account('Nómina', { last_4_digits: '1234' })], aliases)).toBeNull();
    expect(accountAnsweringTo(null, 'DOP', [account('Ahorro')], aliases)).toBeNull();
  });
});
