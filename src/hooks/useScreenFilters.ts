'use client';

import { useEffect } from 'react';
import { useFilterStore } from '@/store/useFilterStore';

/**
 * The movement filters belong to the screen that set them: they stay while the person is on it
 * and are cleared when they leave. Without this, the ledger lens set on Cuentas came along to
 * Movimientos (audit M9).
 */
export function useClearFiltersOnLeave() {
  const clearFilters = useFilterStore((s) => s.clearFilters);
  useEffect(() => () => clearFilters(), [clearFilters]);
}
