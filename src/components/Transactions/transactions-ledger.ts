import { format, subDays } from 'date-fns';
import { es } from 'date-fns/locale';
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

/** Formats a transaction date string into a quiet day header label ("Hoy", "Ayer", "25 nov"). */
export function formatDayGroupLabel(
  isoDate: string,
  today: Date = new Date(),
): string {
  const isoPart = isoDate.split('T')[0];
  const parsed = parseLocalDate(isoPart);
  if (!parsed) {
    return isoPart;
  }

  const normalized = normalizeLocalToday(today);
  const todayIso = formatLocalDate(normalized);
  if (isoPart === todayIso) {
    return 'Hoy';
  }

  const yesterdayIso = formatLocalDate(subDays(normalized, 1));
  if (isoPart === yesterdayIso) {
    return 'Ayer';
  }

  if (parsed.getFullYear() === normalized.getFullYear()) {
    return format(parsed, 'd MMM', { locale: es });
  }

  return format(parsed, 'd MMM yyyy', { locale: es });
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
