import { subDays } from 'date-fns';
import type { CurrencyCode } from '@/components/atoms/money-format';
import {
  formatLocalDate,
  getCalendarPresets,
  parseLocalDate,
} from '@/components/molecules/date-picker';

export type PeriodPreset = 'all' | 'month' | 'lastMonth' | '7d';

export interface DateBounds {
  startDate: string | null;
  endDate: string | null;
}

export interface SummaryRowLike {
  amount?: number | string | null;
  type?: string | null;
  is_split_child?: boolean;
  currency?: CurrencyCode;
  account?: { currency?: CurrencyCode } | null;
}

export interface CurrencySummary {
  currency: CurrencyCode;
  net: number;
  transfer: number;
  count: number;
}

export interface MultiCurrencySummary {
  count: number;
  currencies: CurrencySummary[];
}

function normalizeLocalToday(today: Date): Date {
  return new Date(today.getFullYear(), today.getMonth(), today.getDate());
}

/** Resolves a quick period preset into local RD YYYY-MM-DD bounds. */
export function resolvePeriodRange(
  preset: PeriodPreset,
  today: Date = new Date(),
): DateBounds {
  if (preset === 'all') {
    return { startDate: null, endDate: null };
  }

  const normalized = normalizeLocalToday(today);
  const presets = getCalendarPresets(normalized);

  if (preset === 'month') {
    return { startDate: presets.thisMonthStart, endDate: presets.today };
  }
  if (preset === 'lastMonth') {
    return { startDate: presets.lastMonthStart, endDate: presets.lastMonthEnd };
  }

  return {
    startDate: formatLocalDate(subDays(normalized, 6)),
    endDate: presets.today,
  };
}

/** Infers whether the active date bounds match a quick preset or a custom range. */
export function inferPeriodPreset(
  startDate: string | null,
  endDate: string | null,
  today: Date = new Date(),
): PeriodPreset | 'custom' {
  if (!startDate && !endDate) {
    return 'all';
  }

  const candidates: PeriodPreset[] = ['month', 'lastMonth', '7d'];
  for (const preset of candidates) {
    const bounds = resolvePeriodRange(preset, today);
    if (bounds.startDate === startDate && bounds.endDate === endDate) {
      return preset;
    }
  }

  return 'custom';
}

export type DayGroup = { key: 'today' | 'yesterday' | 'date'; isoDate: string; sameYear: boolean };

/**
 * The quiet day header of a list ("Hoy", "Ayer", "25 nov"), as a key and the date: each app words
 * it in its language. sameYear tells whether the date needs its year.
 */
export function dayGroup(isoDate: string, today: Date = new Date()): DayGroup {
  const isoPart = isoDate.split('T')[0];
  const normalized = normalizeLocalToday(today);
  const parsed = parseLocalDate(isoPart);
  const sameYear = parsed ? parsed.getFullYear() === normalized.getFullYear() : true;
  if (isoPart === formatLocalDate(normalized)) return { key: 'today', isoDate: isoPart, sameYear };
  if (isoPart === formatLocalDate(subDays(normalized, 1))) return { key: 'yesterday', isoDate: isoPart, sameYear };
  return { key: 'date', isoDate: isoPart, sameYear };
}

/** Aggregates transaction amounts strictly per currency so DOP and USD never mix. */
export function summarizeByCurrency(
  rows: SummaryRowLike[],
  fallbackCurrency: CurrencyCode = 'DOP',
): MultiCurrencySummary {
  const buckets = new Map<CurrencyCode, CurrencySummary>();

  for (const tx of rows) {
    const currency = tx.currency ?? tx.account?.currency ?? fallbackCurrency;
    const entry = buckets.get(currency) ?? {
      currency,
      net: 0,
      transfer: 0,
      count: 0,
    };
    const amount = Number(tx.amount) || 0;

    entry.count += 1;
    if (tx.is_split_child || tx.type === 'expense') {
      entry.net -= amount;
    } else if (tx.type === 'income') {
      entry.net += amount;
    } else if (tx.type === 'transfer') {
      entry.transfer += amount;
    }

    buckets.set(currency, entry);
  }

  const ordered: CurrencySummary[] = [];
  for (const preferred of ['DOP', 'USD'] as CurrencyCode[]) {
    const match = buckets.get(preferred);
    if (match) {
      ordered.push(match);
      buckets.delete(preferred);
    }
  }
  for (const rest of buckets.values()) {
    ordered.push(rest);
  }

  return { count: rows.length, currencies: ordered };
}

export type FilterChipKind = 'tag' | 'account' | 'type' | 'category' | 'date';

export interface ActiveFilterChip {
  id: FilterChipKind;
  value: string;
}

export interface BuildActiveFilterChipsInput {
  type: 'income' | 'expense' | 'transfer' | null;
  categoryId: string | null;
  startDate: string | null;
  endDate: string | null;
  tagId: string | null;
  accountId: string | null;
  categories?: { id: string; name: string; subcategories?: { id: string; name: string }[] }[];
  tags?: { id: string; name: string }[];
  accounts?: { id: string; name: string }[];
  typeLabels?: Record<'income' | 'expense' | 'transfer', string>;
  dateRangeLabel?: (start: string | null, end: string | null) => string;
}

/** Counts active ledger filters beyond the search box (matches FilterBar badge). */
export function countLedgerFilters(
  input: Pick<BuildActiveFilterChipsInput, 'type' | 'categoryId' | 'startDate' | 'endDate' | 'tagId' | 'accountId'>,
): number {
  return (
    (input.type ? 1 : 0) +
    (input.categoryId && input.type !== 'transfer' ? 1 : 0) +
    (input.startDate || input.endDate ? 1 : 0) +
    (input.tagId ? 1 : 0) +
    (input.accountId ? 1 : 0)
  );
}

/** Builds visible removable chips so URL filters (?tagId, ?accountId) never stay hidden. */
export function buildActiveFilterChips(input: BuildActiveFilterChipsInput): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];

  if (input.tagId) {
    const tag = input.tags?.find((item) => item.id === input.tagId);
    if (tag) {
      chips.push({ id: 'tag', value: tag.name });
    }
  }

  if (input.accountId) {
    const account = input.accounts?.find((item) => item.id === input.accountId);
    if (account) {
      chips.push({ id: 'account', value: account.name });
    }
  }

  if (input.type) {
    chips.push({
      id: 'type',
      value: input.typeLabels?.[input.type] ?? input.type,
    });
  }

  if (input.categoryId && input.type !== 'transfer') {
    let categoryName: string | null = null;
    for (const parent of input.categories ?? []) {
      if (parent.id === input.categoryId) {
        categoryName = parent.name;
        break;
      }
      const sub = parent.subcategories?.find((child) => child.id === input.categoryId);
      if (sub) {
        categoryName = sub.name;
        break;
      }
    }
    if (categoryName) {
      chips.push({ id: 'category', value: categoryName });
    }
  }

  if (input.startDate || input.endDate) {
    const label = input.dateRangeLabel
      ? input.dateRangeLabel(input.startDate, input.endDate)
      : [input.startDate ?? '…', input.endDate ?? '…'].join(' – ');
    chips.push({ id: 'date', value: label });
  }

  return chips;
}
