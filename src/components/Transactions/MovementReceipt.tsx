'use client';

import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowLeftRight, ChevronRight, CircleAlert, FileText, Hash, Mail, Tag as TagIcon, WifiOff } from 'lucide-react';
import type { Account, Category, Tag } from '@/types';
import { useIsOnline } from '@/hooks/useIsOnline';
import { useMovementEmailId } from '@/hooks/useIngestion';
import { cn, getCategoryIcon } from '@/lib/utils';
import { shortDate } from '@/shared/i18n/format';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales';
import { Button, Money, Skeleton, formatMoney } from '@/components/atoms';
import { YCard } from '@/components/organisms';
import { getAccountCardStyle, mapDbPatternToCardShape } from '@/components/organisms/y-card';
import { ScheduleOriginLine } from '@/components/Scheduled/ScheduleOriginLine';
import { extractTransactionTagNames, receiptView, type MovementRow, type ReceiptPartLabel } from './movement-receipt';

/** Longer figures step down one size so they never leave the paper on a phone. */
const LONG_FIGURE = 14;

const LINE = 'flex min-h-9 w-full items-center gap-2.5 text-left small text-ink';
const LINE_ICON = 'shrink-0 text-ink-2 [&_svg]:size-4';

export interface MovementReceiptProps {
  movement: MovementRow;
  accounts: Account[];
  tags?: Tag[];
  categories?: Category[];
  /** 'loading' and 'failed': the row is known, the rest of the movement is not (yet). */
  status?: 'ready' | 'loading' | 'failed';
  onRetry?: () => void;
  onEdit: () => void;
  onViewEmail: (emailId: string) => void;
}

/** The person's card, without its balance: it changes with every movement and this one is not about it. */
function ReceiptCard({ account, name }: { account?: Account; name: string }) {
  // An archived account is not in the catalog: its name is all that is known, so nothing else is shown.
  if (!account) return <YCard name={name} balance={0} noBalance bankOnly />;
  return (
    <YCard
      name={account.name}
      balance={account.current_balance}
      noBalance
      currency={account.currency}
      accountType={account.type}
      bankName={account.institution?.name}
      bankLogoUrl={account.institution?.logo_url}
      last4={account.last_4_digits}
      color={account.color || account.institution?.brand_color_primary}
      {...getAccountCardStyle(account)}
      shape={mapDbPatternToCardShape(account.custom_pattern || account.institution?.card_pattern, account.type)}
    />
  );
}

function Line({ icon, children, ...rest }: { icon: ReactNode; children: ReactNode; 'data-testid'?: string; role?: string }) {
  return (
    <p className={LINE} {...rest}>
      <span aria-hidden="true" className={LINE_ICON}>{icon}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </p>
  );
}

/** «Llegó en un correo del banco»: the email behind it, once it is known which one. */
function EmailLine({ transactionId, onView }: { transactionId: string | null; onView: (emailId: string) => void }) {
  const t = useTranslations('movementForm.receipt');
  const { data: emailId } = useMovementEmailId(transactionId);
  return (
    <button
      type="button"
      data-testid="receipt-email"
      disabled={!emailId}
      onClick={() => emailId && onView(emailId)}
      className={cn(LINE, 'min-h-11 rounded-control enabled:cursor-pointer focus-visible:outline-2 focus-visible:outline-action')}
    >
      <span aria-hidden="true" className={LINE_ICON}><Mail strokeWidth={2} /></span>
      <span className="min-w-0 flex-1">{t('fromEmail')}</span>
      {emailId ? <ChevronRight size={14} strokeWidth={2} aria-hidden="true" className="shrink-0 text-ink-2" /> : null}
    </button>
  );
}

/**
 * A recorded movement: its receipt with the person's card (docs: ybank-design › Lenguaje de objetos).
 * The same paper as the Buzón's. Spending comes out from under the card, income goes into it, and a
 * transfer goes from one card to the other. Nothing moves on opening: reading is not a change.
 */
export default function MovementReceipt({
  movement,
  accounts,
  tags = [],
  categories = [],
  status = 'ready',
  onRetry,
  onEdit,
  onViewEmail,
}: MovementReceiptProps) {
  const t = useTranslations('movementForm.receipt');
  const tc = useTranslations('common');
  const rawLocale = useLocale();
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;
  const isOnline = useIsOnline();
  const view = receiptView(movement, accounts);
  const ready = status === 'ready';

  // Until it is read whole, a transfer received is known by what arrived.
  const currency = ready ? view.currency : (movement.transfer_to_account?.currency ?? view.currency);
  const figure = formatMoney(movement.amount, { currency, sign: view.sign });
  const category = movement.category ?? categories.find((c) => c.id === movement.category_id);
  const tagNames = extractTransactionTagNames(
    movement.tags as Parameters<typeof extractTransactionTagNames>[0],
    tags,
  );
  const label = (part: ReceiptPartLabel) =>
    part.key === 'name' ? part.name : part.key === 'tax' && part.rate ? t('taxAt', { rate: part.rate }) : t(part.key);

  const source = (
    <ReceiptCard
      account={accounts.find((a) => a.id === view.sourceCardId)}
      name={movement.account?.name ?? t('unknownAccount')}
    />
  );
  const isPlain = view.kind === 'expense' || view.kind === 'income';

  const lines = !ready ? (
    status === 'failed' && isOnline ? (
      <Line role="alert" data-testid="receipt-failed" icon={<CircleAlert strokeWidth={2} />}>{t('failed')}</Line>
    ) : isOnline ? (
      <div className={LINE}><Skeleton variant="line" label={t('loading')} className="w-1/2" /></div>
    ) : null
  ) : (
    <>
      {view.parts.length > 0 ? (
        <ul data-testid="detail-items" data-count={view.parts.length} aria-label={t('parts')} className="divide-y divide-line">
          {view.parts.map((part) => (
            <li key={part.id} data-testid="detail-item" className="flex min-h-11 items-center justify-between gap-3">
              <span data-testid="detail-item-name" className="body min-w-0 truncate text-ink">{label(part.label)}</span>
              <Money value={part.amount} currency={view.currency} className="shrink-0 whitespace-nowrap" />
            </li>
          ))}
        </ul>
      ) : isPlain ? (
        <Line data-testid="receipt-category" icon={category ? getCategoryIcon(category.icon) : <TagIcon strokeWidth={2} />}>
          {category?.name ?? t('noCategory')}
        </Line>
      ) : null}
      {view.arrived ? (
        <Line data-testid="receipt-arrived" icon={<ArrowLeftRight strokeWidth={2} />}>
          {view.arrived.rate
            ? t('arrivedAt', {
                amount: formatMoney(view.arrived.amount, { currency: view.arrived.currency }),
                rate: view.arrived.rate.toFixed(2),
              })
            : t('arrived', { amount: formatMoney(view.arrived.amount, { currency: view.arrived.currency }) })}
        </Line>
      ) : null}
      {tagNames.length > 0 ? (
        <Line data-testid="detail-tags" icon={<Hash strokeWidth={2} />}>{tagNames.join(', ')}</Line>
      ) : null}
      {view.fromEmail ? <EmailLine transactionId={movement.id ?? null} onView={onViewEmail} /> : null}
      {view.fromStatement ? <Line icon={<FileText strokeWidth={2} />}>{t('fromStatement')}</Line> : null}
      {view.fromSchedule ? <ScheduleOriginLine transactionId={movement.id ?? null} /> : null}
    </>
  );
  const offline = isOnline ? null : (
    <Line data-testid="receipt-offline" icon={<WifiOff strokeWidth={2} />}>{t('offline')}</Line>
  );
  const printsSomething =
    !isOnline || !ready || isPlain || view.parts.length > 0 || Boolean(view.arrived) || tagNames.length > 0 ||
    view.fromEmail || view.fromStatement || view.fromSchedule;

  const entersBelow = view.direction !== 'out';
  const leavesAbove = view.direction !== 'in';

  return (
    <div
      data-testid="transaction-detail"
      data-kind={view.kind}
      data-direction={view.direction}
      data-status={status}
      data-breakdown={view.parts.length > 0}
      className="isolate mx-auto w-full max-w-[330px] md:max-w-[380px]"
    >
      {leavesAbove ? <div data-testid="receipt-card-source" className="relative z-20">{source}</div> : null}

      <article
        data-testid="receipt-paper"
        className={cn(
          'relative z-10 mx-3 flex flex-col gap-3 border border-line-strong bg-surface-raised p-4 shadow-card-flat md:mx-3.5 md:px-5',
          leavesAbove ? '-mt-3.5 pt-[30px]' : 'rounded-t-panel',
          entersBelow ? '-mb-3.5 pb-[30px]' : 'rounded-b-panel',
        )}
      >
        <p className="label text-ink-2">{shortDate(movement.date, locale, { withYear: true })}</p>
        <div className="flex flex-col gap-1.5">
          <Money
            value={movement.amount}
            currency={currency}
            size={figure.length > LONG_FIGURE ? 'card' : 'l'}
            tone={view.kind === 'income' ? 'income' : 'default'}
            sign={view.sign}
            className="whitespace-nowrap"
          />
          <h3 data-testid="receipt-title" className="title-s text-ink break-words">
            {movement.description || t('noDescription')}
          </h3>
        </div>

        {printsSomething ? (
          <div className="flex flex-col border-t border-dashed border-line-strong pt-1.5">
            {lines}
            {offline}
          </div>
        ) : null}

        <div className="flex items-center">
          {status === 'failed' && isOnline ? (
            <Button variant="secondary" size="sm" data-testid="receipt-retry" onClick={onRetry}>{tc('retry')}</Button>
          ) : (
            <Button variant="secondary" size="sm" data-testid="receipt-edit" disabled={!isOnline || !ready} onClick={onEdit}>
              {t('edit')}
            </Button>
          )}
        </div>
      </article>

      {view.direction === 'in' ? <div data-testid="receipt-card-source" className="relative z-20">{source}</div> : null}
      {view.direction === 'between' ? (
        // On a phone it peeks from the bottom edge: enough to know which card it is.
        <div data-testid="receipt-card-destination" className="relative z-20 -mx-5 h-[132px] overflow-hidden px-5 md:mx-0 md:h-auto md:overflow-visible md:px-0">
          <ReceiptCard
            account={accounts.find((a) => a.id === view.destinationCardId)}
            name={movement.transfer_to_account?.name ?? t('unknownAccount')}
          />
        </div>
      ) : null}
    </div>
  );
}
