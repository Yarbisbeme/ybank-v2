import { describe, expect, it } from 'vitest';
import { SEARCH_SETTLE_MS, searchCommitDelay, searchFilterValue } from './draft-search';

describe('searchFilterValue', () => {
  it('keeps a typed query as written', () => {
    expect(searchFilterValue('super')).toBe('super');
  });

  it('treats a blank box as no search', () => {
    expect(searchFilterValue('')).toBeNull();
    expect(searchFilterValue('   ')).toBeNull();
  });
});

describe('searchCommitDelay', () => {
  it('waits for typing to settle before filtering', () => {
    expect(searchCommitDelay('sup', null)).toBe(SEARCH_SETTLE_MS);
    expect(searchCommitDelay('super', 'sup')).toBe(SEARCH_SETTLE_MS);
  });

  it('brings the whole list back at once when the box is emptied', () => {
    expect(searchCommitDelay('', 'super')).toBe(0);
  });

  it('does nothing when the filter already holds the query', () => {
    expect(searchCommitDelay('super', 'super')).toBeNull();
    expect(searchCommitDelay('  ', null)).toBeNull();
  });
});
