import { describe, expect, it } from 'vitest';
import { filterCachedMovements, type CachedMovement } from './offline-movements';

const row = (over: Partial<CachedMovement> & { id: string; date: string }): CachedMovement => ({
  type: 'expense',
  description: over.id,
  amount: 10,
  ...over,
});

const PAGE = { page: 1, pageSize: 10 };

describe('filterCachedMovements', () => {
  const today = row({ id: 'a', date: '2026-12-10' });
  const yesterday = row({ id: 'b', date: '2026-12-09', type: 'income' });
  const lastWeek = row({ id: 'c', date: '2026-12-03', category_id: 'food' });

  it('keeps only the movements inside the range, both ends included', () => {
    const res = filterCachedMovements([[today, yesterday, lastWeek]], { startDate: '2026-12-09', endDate: '2026-12-10' }, PAGE);
    expect(res.transactions.map((t) => t.id)).toEqual(['a', 'b']);
    expect(res.total).toBe(2);
    expect(res.offline).toBe(true);
  });

  it('merges every cached list without repeating a movement, newest first', () => {
    const res = filterCachedMovements([[lastWeek, today], [today, yesterday]], {}, PAGE);
    expect(res.transactions.map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });

  it('ignores rows that a category filter split out (they are rebuilt from their parent)', () => {
    const child = row({ id: 'p-item-1', date: '2026-12-10', is_split_child: true });
    expect(filterCachedMovements([[child, today]], {}, PAGE).transactions.map((t) => t.id)).toEqual(['a']);
  });

  it('filters by type; transfers by what they are, even when shown as income or expense of an account', () => {
    const shownAsIncome = row({ id: 't', date: '2026-12-08', type: 'income', original_type: 'transfer' });
    const rows = [[today, yesterday, shownAsIncome]];
    expect(filterCachedMovements(rows, { type: 'income' }, PAGE).transactions.map((t) => t.id)).toEqual(['b', 't']);
    expect(filterCachedMovements(rows, { type: 'transfer' }, PAGE).transactions.map((t) => t.id)).toEqual(['t']);
  });

  it('a category matches the movement, or only the split items of that category with their amount', () => {
    const split = row({
      id: 's',
      date: '2026-12-07',
      description: 'Super',
      amount: 1000,
      items: [
        { id: 'i1', name: 'Comida', unit_price: 600, quantity: 1, category_id: 'food' },
        { id: 'i2', name: 'Libro', unit_price: 400, quantity: 1, category_id: 'books' },
      ],
    });
    const res = filterCachedMovements([[lastWeek, split]], { categoryId: 'food' }, PAGE);
    expect(res.transactions.map((t) => [t.id, t.amount])).toEqual([
      ['s-item-i1', 600],
      ['c', 10],
    ]);
    expect(res.transactions[0].is_split_child).toBe(true);
  });

  it('an item of an income stays an income (like the server)', () => {
    const income = row({ id: 'inc', date: '2026-12-08', type: 'income', items: [{ id: 'i1', name: 'Bono', unit_price: 100, category_id: 'cat-x' }] });
    expect(filterCachedMovements([[income]], { categoryId: 'cat-x' }, { page: 1, pageSize: 10 }).transactions[0].type).toBe('income');
  });

  it('searches the description without caring about case, and filters by tag', () => {
    const tagged = row({ id: 'g', date: '2026-12-05', description: 'Gasolina Shell', tags: [{ tag: { id: 'car' } }] });
    expect(filterCachedMovements([[today, tagged]], { search: 'gasolina' }, PAGE).transactions.map((t) => t.id)).toEqual(['g']);
    expect(filterCachedMovements([[today, tagged]], { tagId: 'car' }, PAGE).transactions.map((t) => t.id)).toEqual(['g']);
  });

  it('pages the result', () => {
    const many = Array.from({ length: 12 }, (_, i) => row({ id: `m${i}`, date: `2026-11-${String(10 + i).padStart(2, '0')}` }));
    const second = filterCachedMovements([many], {}, { page: 2, pageSize: 10 });
    expect(second.total).toBe(12);
    expect(second.transactions.map((t) => t.id)).toEqual(['m1', 'm0']);
  });
});
