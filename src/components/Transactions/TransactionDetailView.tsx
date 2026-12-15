'use client';

import { ArrowRight, Hash, Pencil } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { Account, Tag, TransactionFormData } from '@/types';
import { getCategoryIcon } from '@/lib/utils';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales';
import { shortDate } from '@/shared/i18n/format';
import { Button, CategoryChip, Money, formatMoney } from '@/components/atoms';
import { ScheduleOriginLine } from '@/components/Scheduled/ScheduleOriginLine';
import {
  getAccountCardStyle,
  getCardBackgroundStyle,
  getCardInkHex,
} from '@/components/organisms/y-card';
import {
  extractTransactionTagNames,
  resolveDetailMeta,
} from './transaction-detail';

export interface TransactionDetailViewProps {
  transaction: TransactionFormData;
  accounts: Account[];
  tags?: Tag[];
  onEditRequest: () => void;
}

function AccountMiniCard({ account }: { account?: Account }) {
  if (!account) {
    return null;
  }
  const color = account.color || account.institution?.brand_color_primary;
  const style = getAccountCardStyle(account);
  const bgStyle = getCardBackgroundStyle({
    base: style.base,
    color,
    secondaryColor: style.secondaryColor,
    finish: style.finish,
  });
  const ink = getCardInkHex(color, style.finish, style.base, style.secondaryColor);

  return (
    <span
      aria-hidden="true"
      style={{ ...bgStyle, color: ink }}
      className="relative inline-flex h-7 w-11 shrink-0 overflow-hidden rounded-chip border border-line shadow-card-flat"
    >
      <svg
        viewBox="0 0 44 28"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-25"
      >
        <circle cx="42" cy="30" r="18" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="42" cy="30" r="27" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </span>
  );
}

/** Flat receipt-style detail view covering itemized expenses, DGII transfers, and subtransactions. */
export default function TransactionDetailView({
  transaction,
  accounts,
  tags: catalogTags = [],
  onEditRequest,
}: TransactionDetailViewProps) {
  const t = useTranslations('movementForm.detail');
  const rawLocale = useLocale();
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;
  const items = transaction.items ?? [];
  const meta = resolveDetailMeta(transaction);
  const isTransfer =
    meta.kind === 'transferOwn' || meta.kind === 'transferThirdParty';

  const originAccount =
    accounts.find((acc) => acc.id === transaction.account_id) ??
    transaction.account;
  const originAccountName = originAccount?.name ?? t('unknownAccount');

  const destAccountId = transaction.transfer_to_account_id;
  const destAccount = destAccountId
    ? (accounts.find((acc) => acc.id === destAccountId) ??
      transaction.transfer_to_account)
    : undefined;
  const destAccountName = destAccountId
    ? (destAccount?.name ?? t('destinationFallback'))
    : t('thirdParty');

  const currency = originAccount?.currency ?? 'DOP';
  const tagNames = extractTransactionTagNames(
    transaction.tags as Parameters<typeof extractTransactionTagNames>[0],
    catalogTags,
  );
  const dateLabel = shortDate(transaction.date, locale, { withYear: true });

  const typeLabel =
    meta.kind === 'transferOwn'
      ? t('transferOwnType')
      : meta.kind === 'transferThirdParty'
        ? t('transferThirdPartyType')
        : meta.kind === 'income'
          ? meta.showBreakdown
            ? t('incomeSplitType')
            : t('incomeType')
          : meta.showBreakdown
            ? t('expenseSplitType')
            : t('expenseType');

  const moneyTone =
    meta.kind === 'income'
      ? 'income'
      : meta.kind === 'transferOwn'
        ? 'default'
        : 'expense';
  const moneySign =
    meta.kind === 'income'
      ? 'positive'
      : meta.kind === 'transferOwn'
        ? 'none'
        : 'negative';

  return (
    <div
      data-testid="transaction-detail"
      data-kind={meta.kind}
      data-breakdown={meta.showBreakdown}
      className="flex flex-col gap-5"
    >
      <div className="flex flex-col gap-1.5">
        <p className="small text-ink-2">
          {dateLabel} · {typeLabel}
        </p>
        <h3 className="title text-ink">
          {transaction.description || t('noDescription')}
        </h3>
        <Money
          value={transaction.amount}
          currency={currency}
          size="l"
          tone={moneyTone}
          sign={moneySign}
          className="mt-1"
        />
      </div>

      {isTransfer ? (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <AccountMiniCard account={originAccount} />
            <div className="flex flex-col min-w-0">
              <span className="label text-ink-2">{t('origin')}</span>
              <span className="body-strong text-ink truncate">
                {originAccountName}
              </span>
            </div>
          </div>

          <ArrowRight size={16} strokeWidth={2} className="text-ink-2 shrink-0" />

          <div className="flex items-center gap-2.5 min-w-0">
            {destAccount ? <AccountMiniCard account={destAccount} /> : null}
            <div className="flex flex-col min-w-0">
              <span className="label text-ink-2">{t('destination')}</span>
              <span className="body-strong text-ink truncate">
                {destAccountName}
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <span className="inline-flex items-center gap-2.5 min-w-0">
            <AccountMiniCard account={originAccount} />
            <span className="body-strong text-ink truncate">
              {originAccountName}
            </span>
          </span>

          {transaction.category ? (
            <CategoryChip
              label={transaction.category.name}
              icon={getCategoryIcon(transaction.category.icon)}
            />
          ) : null}
        </div>
      )}

      {tagNames.length > 0 ? (
        <div data-testid="detail-tags" className="flex flex-wrap items-center gap-1.5">
          {tagNames.map((tag) => (
            <CategoryChip
              key={tag}
              label={tag}
              icon={<Hash size={12} strokeWidth={2} />}
            />
          ))}
        </div>
      ) : null}

      {meta.showBreakdown ? (
        <section
          aria-label={t('items')}
          data-testid="detail-items"
          data-count={items.length}
          className="border-t border-dashed border-line-strong pt-4 flex flex-col gap-2"
        >
          <div className="flex items-baseline justify-between gap-2">
            <h4 className="label text-ink-2">
              {t('subtransactionsCount', { count: items.length })}
            </h4>
            <span className="label text-ink-2 tabular-nums">
              {t('total', {
                amount: formatMoney(meta.itemsTotal, { currency }),
              })}
            </span>
          </div>

          <div className="divide-y divide-line">
            {items.map((item, idx) => (
              <div
                key={item.id ?? `${idx}`}
                data-testid="detail-item"
                className="flex items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <p data-testid="detail-item-name" className="body-strong text-ink truncate">
                    {item.name || t('item')}
                  </p>
                  <p className="small text-ink-2 truncate">
                    {item.category?.name || t('noCategory')}
                  </p>
                </div>

                <Money
                  value={item.unit_price ?? 0}
                  currency={currency}
                  size="small"
                  className="shrink-0"
                />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* «Viene de» shares the edit row, which keeps its height, so nothing moves when it shows up. */}
      <div className="flex min-h-11 items-center justify-end gap-3 border-t border-line pt-4">
        <div className="min-w-0 flex-1">
          <ScheduleOriginLine transactionId={transaction.id ?? null} />
        </div>
        <Button
          variant="secondary"
          leftIcon={<Pencil size={14} strokeWidth={2} />}
          onClick={onEditRequest}
        >
          {isTransfer ? t('editTransfer') : t('editMovement')}
        </Button>
      </div>
    </div>
  );
}
