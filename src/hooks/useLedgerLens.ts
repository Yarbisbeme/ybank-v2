'use client';

import { useFilterStore } from '@/store/useFilterStore';
import { activeLens, lensFilters, type LedgerLens } from '@/lib/ledger-lens';

/**
 * Cuentas, component 2b: the ledger row the Movimientos list is showing, and how to change it.
 * The lens lives in the movements' own filters, so the list, its segmented control and the
 * ledger always agree; it stays when the person swipes to another account.
 */
export function useLedgerLens() {
  const type = useFilterStore((s) => s.type);
  const startDate = useFilterStore((s) => s.startDate);
  const endDate = useFilterStore((s) => s.endDate);
  const categoryId = useFilterStore((s) => s.categoryId);
  const tagId = useFilterStore((s) => s.tagId);
  const search = useFilterStore((s) => s.search);
  const setFilters = useFilterStore((s) => s.setFilters);

  const lens = activeLens({ type, startDate, endDate, categoryId, tagId, search }, new Date());
  const setLens = (next: LedgerLens | null) => setFilters(lensFilters(next, new Date()));
  /** Tapping the marked row again takes the lens off. */
  const toggleLens = (next: LedgerLens) => setLens(lens === next ? null : next);

  return { lens, setLens, toggleLens };
}

/**
 * Phone: the list sits below the panel. After a lens is set, bring its title into view, only if
 * it is not on screen already; without animation when the person asked for less motion.
 */
export function revealMovements() {
  const section = document.querySelector<HTMLElement>('[data-testid="accounts-movements"]');
  if (!section) return;
  // Its title (and a row under it) must clear the bottom nav: 120 px of margin.
  const { top } = section.getBoundingClientRect();
  if (top >= 0 && top < window.innerHeight - 120) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The app scrolls inside its shell, not the window: scrollIntoView moves whichever box holds it.
  section.style.scrollMarginTop = '16px';
  section.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
}
