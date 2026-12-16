import type { ReactNode } from 'react';
import type { Account } from '@/types';
import { cn } from '@/lib/utils';
import { Money, formatMoney, type CurrencyCode } from '@/components/atoms';
import type { MoneySignMode } from '@/components/atoms/money-format';
import { YCard } from '@/components/organisms';
import { getAccountCardStyle, mapDbPatternToCardShape } from '@/components/organisms/y-card';

/** Longer figures step down one size so they never leave the paper on a phone. */
const LONG_FIGURE = 14;

export const RECEIPT_LINE = 'flex min-h-9 w-full items-center gap-2.5 text-left small text-ink';
export const RECEIPT_LINE_ICON = 'shrink-0 text-ink-2 [&_svg]:size-4';
/** Cards and papers share this column, in a movement's receipt and in the Buzón. */
export const RECEIPT_COLUMN = 'isolate mx-auto w-full max-w-[330px] md:max-w-[380px]';

/** The person's card, without its balance: it changes with every movement and this one is not about it. */
export function ReceiptCard({ account, name }: { account?: Account; name: string }) {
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

export function ReceiptLine({ icon, children, ...rest }: { icon: ReactNode; children: ReactNode; 'data-testid'?: string; role?: string }) {
  return (
    <p className={RECEIPT_LINE} {...rest}>
      <span aria-hidden="true" className={RECEIPT_LINE_ICON}>{icon}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </p>
  );
}

/**
 * Paper that meets a card is something already recorded (docs: ybank-design › Lenguaje de objetos):
 * it tucks under the card above it, the one below it, or both.
 */
export function ReceiptPaper({ under, over, children }: { under: boolean; over: boolean; children: ReactNode }) {
  return (
    <article
      data-testid="receipt-paper"
      className={cn(
        'relative z-10 mx-3 flex flex-col gap-3 border border-line-strong bg-surface-raised p-4 shadow-card-flat md:mx-3.5 md:px-5',
        under ? '-mt-3.5 pt-[30px]' : 'rounded-t-panel',
        over ? '-mb-3.5 pb-[30px]' : 'rounded-b-panel',
      )}
    >
      {children}
    </article>
  );
}

export function ReceiptFigure({ amount, currency, sign, income }: { amount: number; currency: CurrencyCode; sign: MoneySignMode; income: boolean }) {
  return (
    <Money
      value={amount}
      currency={currency}
      size={formatMoney(amount, { currency, sign }).length > LONG_FIGURE ? 'card' : 'l'}
      tone={income ? 'income' : 'default'}
      sign={sign}
      className="whitespace-nowrap"
    />
  );
}
