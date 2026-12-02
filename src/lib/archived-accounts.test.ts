import { describe, expect, it } from 'vitest';
import { archivedAccountRows, cardsOnTheTable, type ArchivedAccountLike } from './archived-accounts';

const account = (over: Partial<ArchivedAccountLike> & { id: string }): ArchivedAccountLike => ({
  name: over.id,
  currency: 'DOP',
  linked_card_id: null,
  institution: { name: 'Banco Popular' },
  ...over,
});

describe('archivedAccountRows', () => {
  it('one row per account, its bank and currency, in name order', () => {
    const rows = archivedAccountRows(
      [account({ id: 'b', name: 'Nómina' }), account({ id: 'a', name: 'Ahorro', currency: 'USD', institution: null })],
      { a: 0, b: 3 },
    );
    expect(rows).toEqual([
      expect.objectContaining({ id: 'a', name: 'Ahorro', bankName: null, currencies: ['USD'], familyIds: ['a'], canDelete: true }),
      expect.objectContaining({ id: 'b', name: 'Nómina', bankName: 'Banco Popular', currencies: ['DOP'], familyIds: ['b'], canDelete: false }),
    ]);
  });

  it('a dual card is one row: the dollar side never appears alone', () => {
    const rows = archivedAccountRows(
      [account({ id: 'visa', name: 'Visa' }), account({ id: 'visa-usd', name: 'Visa USD', currency: 'USD', linked_card_id: 'visa' })],
      { visa: 0, 'visa-usd': 0 },
    );
    expect(rows).toEqual([
      expect.objectContaining({ id: 'visa', name: 'Visa', bankName: 'Banco Popular', currencies: ['DOP', 'USD'], familyIds: ['visa', 'visa-usd'], canDelete: true }),
    ]);
  });

  it('a dual card with movements only on its dollar side cannot be deleted', () => {
    const rows = archivedAccountRows(
      [account({ id: 'visa' }), account({ id: 'visa-usd', currency: 'USD', linked_card_id: 'visa' })],
      { visa: 0, 'visa-usd': 2 },
    );
    expect(rows[0].canDelete).toBe(false);
  });

  it('keeps the whole card account, so the sheet can draw its real face', () => {
    const card = account({ id: 'visa', name: 'Visa', color: '#e8542f' } as Partial<ArchivedAccountLike> & { id: string })
    expect(archivedAccountRows([card], {})[0].account).toBe(card)
  })

  it('an unknown count never offers delete (the server decides anyway)', () => {
    expect(archivedAccountRows([account({ id: 'x' })], {})[0].canDelete).toBe(false);
  });
});

describe('cardsOnTheTable', () => {
  const card = (id: string, name: string) => ({ id, name });

  it('a reactivated card stays in its place although it is no longer archived', () => {
    expect(cardsOnTheTable([card('a', 'Ahorro'), card('v', 'Visa')], [card('n', 'Nómina')]).map((c) => c.id)).toEqual(['a', 'n', 'v']);
  });

  it('never shows it twice while the list has not caught up, or after undoing', () => {
    expect(cardsOnTheTable([card('a', 'Ahorro')], [card('a', 'Ahorro')])).toEqual([card('a', 'Ahorro')]);
  });
});
