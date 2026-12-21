'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCategories } from '@/hooks/useCatalogs';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import type { Locale } from '@/shared/i18n/locales';
import { addDays, ruleSummary, type ScheduleRule } from '@/lib/schedules';

const weekdayDate = (day: number) => new Date(Date.UTC(2026, 10, 29 + day));

/**
 * The words for a rule: its name (what the person wrote, else its category, else its kind), its
 * repeat in a few words and its dates in the person's locale.
 */
export function useRuleText() {
  const t = useTranslations('movements.scheduled');
  const locale = useLocale() as Locale;
  const tag = INTL_LOCALE[locale];
  const { data: tree = [] } = useCategories();
  const categories = new Map(tree.flatMap((c) => [c, ...(c.subcategories ?? [])]).map((c) => [c.id, c.name]));
  const longDay = new Intl.DateTimeFormat(tag, { weekday: 'long', timeZone: 'UTC' });
  const shortDay = new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' });
  const dayMonth = new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const list = new Intl.ListFormat(tag, { style: 'long', type: 'conjunction' });

  const date = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return dayMonth.format(new Date(Date.UTC(y, m - 1, d))).replace(/\./g, '');
  };

  const dayNumber = new Intl.DateTimeFormat(tag, { weekday: 'long', day: 'numeric', timeZone: 'UTC' });
  /** A date of the coming week in words: «Mañana», else the weekday and its number («Martes 23»). */
  const day = (iso: string, today: string) => {
    if (iso === addDays(today, 1)) return t('weekAhead.tomorrow');
    const [y, m, d] = iso.split('-').map(Number);
    const words = dayNumber.format(new Date(Date.UTC(y, m - 1, d))).replace(/,/g, '');
    return words.charAt(0).toLocaleUpperCase(tag) + words.slice(1);
  };

  const name = (rule: Pick<ScheduleRule, 'description' | 'category_id' | 'type'>) =>
    rule.description.trim() ||
    (rule.category_id ? categories.get(rule.category_id) : undefined) ||
    t(`unnamed.${rule.type}`);

  const repeat = (rule: Pick<ScheduleRule, 'frequency' | 'weekdays' | 'month_day'>) => {
    const s = ruleSummary(rule);
    switch (s.key) {
      case 'days':
        return t('rule.days', { days: list.format(s.days.map((d) => shortDay.format(weekdayDate(d)).replace('.', ''))) });
      case 'weekly':
        return t('rule.weekly', { day: longDay.format(weekdayDate(s.day)) });
      case 'monthly':
        return t('rule.monthly', { day: s.day });
      default:
        return t(`rule.${s.key}`);
    }
  };

  /** A part's category name, or null when it has none (it was deleted). */
  const category = (id: string | null) => (id ? (categories.get(id) ?? null) : null);

  return { name, repeat, date, day, category };
}
