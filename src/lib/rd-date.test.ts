import { describe, expect, it } from 'vitest';
import { rdDateOf } from './rd-date';

describe('rdDateOf', () => {
  it('a timestamp late in the RD evening is still that RD day, not the next UTC one', () => {
    // 10:18 p. m. on Dec 1 in RD is 02:18 UTC on Dec 2.
    expect(rdDateOf('2026-12-02T02:18:00Z')).toBe('2026-12-01');
    expect(rdDateOf('2026-12-02T02:18:00.123456+00:00')).toBe('2026-12-01');
  });

  it('a daytime timestamp keeps its day', () => {
    expect(rdDateOf('2026-12-01T15:00:00Z')).toBe('2026-12-01');
  });

  it('a date without time is already an RD date: it is kept as is', () => {
    expect(rdDateOf('2026-12-01')).toBe('2026-12-01');
  });

  it('something unreadable falls back to its first 10 characters', () => {
    expect(rdDateOf('not a date')).toBe('not a date');
  });
});
