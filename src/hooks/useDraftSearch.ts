'use client';

import { useEffect, useState } from 'react';
import { searchCommitDelay, searchFilterValue } from './draft-search';

/**
 * The search box shows every key at once, while the list filters only once typing settles, so the
 * rows do not shake with each letter. A change made elsewhere (clearing filters, a link) wins.
 */
export function useDraftSearch(
  committed: string | null,
  commit: (value: string | null) => void,
): [string, (next: string) => void] {
  const [state, setState] = useState({ committed, draft: committed ?? '' });

  if (committed !== state.committed) {
    setState({
      committed,
      // Our own commit arrives with the box already saying it; only a change from elsewhere resets it.
      draft: searchFilterValue(state.draft) === committed ? state.draft : (committed ?? ''),
    });
  }

  const draft = state.draft;

  useEffect(() => {
    const delay = searchCommitDelay(draft, committed);
    if (delay === null) return;
    const timer = window.setTimeout(() => commit(searchFilterValue(draft)), delay);
    return () => window.clearTimeout(timer);
  }, [draft, committed, commit]);

  return [draft, (next) => setState((current) => ({ ...current, draft: next }))];
}
