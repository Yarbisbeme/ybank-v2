import { describe, expect, it } from 'vitest';
import {
  LIST_STAGGER_CAP,
  LIST_STAGGER_STEP_MS,
  planListMotion,
  type ListSnapshot,
} from './list-motion';

const snap = (key: string, ids: string[], ready = true): ListSnapshot => ({
  key,
  ids,
  ready,
});

describe('planListMotion', () => {
  it('arriving at a screen animates nothing', () => {
    const plan = planListMotion(null, snap('all|1', ['a', 'b']));
    expect(plan.rows.size).toBe(0);
    expect(plan.exiting).toEqual([]);
  });

  it('the first load after the skeleton animates nothing', () => {
    const plan = planListMotion(snap('all|1', [], false), snap('all|1', ['a', 'b']));
    expect(plan.rows.size).toBe(0);
  });

  it('a new query (filter, search, page) staggers its rows top to bottom', () => {
    const plan = planListMotion(snap('all|1', ['a', 'b']), snap('expense|1', ['b', 'c', 'd']));
    expect(plan.rows.get('b')).toEqual({ kind: 'enter', delayMs: 0 });
    expect(plan.rows.get('c')).toEqual({ kind: 'enter', delayMs: LIST_STAGGER_STEP_MS });
    expect(plan.rows.get('d')).toEqual({ kind: 'enter', delayMs: 2 * LIST_STAGGER_STEP_MS });
    expect(plan.exiting).toEqual([]);
  });

  it('caps the stagger so long lists never take longer than the eighth row', () => {
    const ids = Array.from({ length: 20 }, (_, i) => `r${i}`);
    const plan = planListMotion(snap('all|1', ['x']), snap('all|2', ids));
    const lastDelay = (LIST_STAGGER_CAP - 1) * LIST_STAGGER_STEP_MS;
    expect(plan.rows.get('r7')).toEqual({ kind: 'enter', delayMs: lastDelay });
    expect(plan.rows.get('r19')).toEqual({ kind: 'enter', delayMs: lastDelay });
  });

  it('a new movement in the same list highlights only that row', () => {
    const plan = planListMotion(snap('all|1', ['a', 'b']), snap('all|1', ['n', 'a', 'b']));
    expect([...plan.rows.entries()]).toEqual([['n', { kind: 'highlight' }]]);
  });

  it('a deleted movement collapses at its previous position', () => {
    const plan = planListMotion(snap('all|1', ['a', 'b', 'c']), snap('all|1', ['a', 'c']));
    expect(plan.rows.size).toBe(0);
    expect(plan.exiting).toEqual([{ id: 'b', index: 1 }]);
  });

  it('a new movement on a full page highlights it; the row pushed off the end just leaves', () => {
    const page = ['a', 'b', 'c', 'd'];
    const plan = planListMotion(snap('all|1', page), snap('all|1', ['n', 'a', 'b', 'c']));
    expect([...plan.rows.entries()]).toEqual([['n', { kind: 'highlight' }]]);
    expect(plan.exiting).toEqual([]);
  });

  it('after a deletion, the row pulled up from the next page is not "new"', () => {
    // Optimistic delete first (collapse), then the server refills the page.
    const plan = planListMotion(snap('all|1', ['a', 'c', 'd']), snap('all|1', ['a', 'c', 'd', 'e']));
    expect(plan.rows.size).toBe(0);
    expect(plan.exiting).toEqual([]);
  });

  it('deleting the last row of the list still collapses it', () => {
    const plan = planListMotion(snap('all|1', ['a', 'b', 'c']), snap('all|1', ['a', 'b']));
    expect(plan.exiting).toEqual([{ id: 'c', index: 2 }]);
  });

  it('a movement dated in the middle of the list is still highlighted', () => {
    const plan = planListMotion(snap('all|1', ['a', 'b', 'c']), snap('all|1', ['a', 'm', 'b', 'c']));
    expect([...plan.rows.entries()]).toEqual([['m', { kind: 'highlight' }]]);
  });

  it('a background refresh with the same rows animates nothing', () => {
    const plan = planListMotion(snap('all|1', ['a', 'b']), snap('all|1', ['a', 'b']));
    expect(plan.rows.size).toBe(0);
    expect(plan.exiting).toEqual([]);
  });

  it('the server replacing an optimistic row is the same row: it keeps its highlight, no collapse', () => {
    const plan = planListMotion(
      snap('all|1', ['temp-id-123', 'a']),
      snap('all|1', ['real-1', 'a']),
    );
    // Reported so the table keeps the same element (its running highlight goes on
    // instead of restarting or vanishing when the key changes).
    expect(plan.replaced).toEqual([{ from: 'temp-id-123', to: 'real-1' }]);
    expect([...plan.rows.entries()]).toEqual([['real-1', { kind: 'highlight' }]]);
    expect(plan.exiting).toEqual([]);
  });

  it('while the next query is loading the shown list does not change its plan', () => {
    // Same key: the table keeps showing the previous query's rows (dimmed).
    const prev = snap('all|1', ['a', 'b']);
    const plan = planListMotion(prev, snap('all|1', ['a', 'b']));
    expect(plan.rows.size).toBe(0);
  });
});
