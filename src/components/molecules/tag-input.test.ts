import { describe, expect, it } from 'vitest';
import {
  filterAvailableTags,
  findExactTagMatch,
  normalizeTagText,
} from './tag-input';

const TAGS = [
  { id: 't1', name: 'Café' },
  { id: 't2', name: 'Supermercado' },
  { id: 't3', name: 'Teléfono' },
];

describe('normalizeTagText', () => {
  it('folds accents and whitespace for case-insensitive matching', () => {
    expect(normalizeTagText('  Café  ')).toBe('cafe');
    expect(normalizeTagText('TELÉFONO')).toBe('telefono');
  });
});

describe('filterAvailableTags', () => {
  it('matches accented tags from unaccented queries and excludes selected ids', () => {
    expect(filterAvailableTags(TAGS, [], 'cafe').map((t) => t.id)).toEqual(['t1']);
    expect(filterAvailableTags(TAGS, ['t1'], 'cafe')).toEqual([]);
    expect(filterAvailableTags(TAGS, ['t2'], '').map((t) => t.id)).toEqual(['t1', 't3']);
  });
});

describe('findExactTagMatch', () => {
  it('detects accent-folded duplicates regardless of case', () => {
    expect(findExactTagMatch(TAGS, 'cafe')?.id).toBe('t1');
    expect(findExactTagMatch(TAGS, 'TELEFONO')?.id).toBe('t3');
    expect(findExactTagMatch(TAGS, 'Viaje')).toBeUndefined();
    expect(findExactTagMatch(TAGS, '   ')).toBeUndefined();
  });
});
