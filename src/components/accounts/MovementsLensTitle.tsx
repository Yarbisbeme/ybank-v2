'use client';

import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useAccounts, useProfile } from '@/hooks/useCatalogs';
import { useLedgerLens } from '@/hooks/useLedgerLens';
import { monthName } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { sortAccountsByPrimary } from './account-carousel';

/**
 * Cuentas, component 2b: the Movimientos title says what the list shows. With a ledger row as the
 * lens it reads "Gastos de diciembre" ("Consumos" on a credit card, as its panel says); a narrow
 * header shows only the kind instead of wrapping and pushing the list down.
 */
export function useMovementsLensTitle(fallback: string): React.ReactNode {
  const t = useTranslations('accounts.ledger');
  const locale = useLocale() as Locale;
  const { lens } = useLedgerLens();
  const urlAccountId = useSearchParams().get('accountId');
  const { data: accounts = [] } = useAccounts();
  const { data: profile } = useProfile();

  const isCard = useMemo(() => {
    const sorted = sortAccountsByPrimary(accounts, profile?.primary_account_id);
    const active = sorted.find((a) => a.id === urlAccountId) ?? sorted[0];
    return active?.type === 'credit_card';
  }, [accounts, profile?.primary_account_id, urlAccountId]);

  if (!lens) return fallback;
  const key = isCard && lens === 'expense' ? 'cardExpense' : lens;
  return (
    <span data-testid="accounts-movements-title" data-lens={lens} data-kind={key}>
      <span className="max-[359px]:hidden">{t(`lensTitle.${key}`, { month: monthName(new Date().getMonth(), locale) })}</span>
      <span className="hidden max-[359px]:inline">{t(`lensTitleShort.${key}`)}</span>
    </span>
  );
}
