'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useTheme } from '@teispace/next-themes';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAccounts } from '@/hooks/useCatalogs';
import { useCardInFocusStore } from '@/store/useCardInFocusStore';
import { IconButton } from '@/components/atoms';
import { NAV_ITEMS, isRouteActive } from './nav-items';
import { NavCount } from './NavCount';
import { getNavMarkColor } from './y-card';

export interface BottomNavProps {
  onNewTransaction: () => void;
  /** Counts of things waiting for the person, by route (e.g. emails to review). */
  badges?: Partial<Record<string, number>>;
  className?: string;
}

/**
 * Mobile bottom navigation bar. The active tab carries a short bar on top, in the colour of the
 * card in focus (ink when none is, or when that colour would get lost on the bar), so it reads
 * apart from the others even without colour.
 */
export function BottomNav({ onNewTransaction, badges, className }: BottomNavProps) {
  const pathname = usePathname();
  const t = useTranslations();
  const leftItems = NAV_ITEMS.slice(0, 2);
  const rightItems = NAV_ITEMS.slice(2, 4);
  const focusedId = useCardInFocusStore((s) => s.accountId);
  const { data: accounts = [] } = useAccounts();
  const { resolvedTheme } = useTheme();
  const focused = focusedId ? accounts.find((a) => a.id === focusedId) : undefined;
  const markColor = getNavMarkColor(
    focused?.color || focused?.institution?.brand_color_primary,
    resolvedTheme === 'dark' ? 'dark' : 'light',
  );
  const activeMark = (
    <span
      aria-hidden="true"
      data-testid="bottom-nav-active-mark"
      className="absolute top-0 left-1/2 h-[3px] w-5 -translate-x-1/2 rounded-chip transition-colors duration-250"
      style={{ backgroundColor: markColor ?? 'var(--ink)' }}
    />
  );

  return (
    <nav
      aria-label={t('nav.mobile')}
      className={cn(
        'y2-vt-bottom-nav md:hidden fixed inset-x-0 bottom-0 z-sticky border-t border-line bg-surface px-2 pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))]',
        className,
      )}
    >
      <div className="grid grid-cols-5 items-center gap-1">
        {leftItems.map((item) => {
          const active = isRouteActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex min-h-12 flex-col items-center justify-center gap-1 rounded-control py-1.5 nav transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                active ? 'text-ink font-semibold' : 'text-ink-2 hover:text-ink',
              )}
            >
              {active ? activeMark : null}
              <span className="relative">
                <Icon size={20} strokeWidth={2} />
                <NavCount count={badges?.[item.href]} className="absolute -top-2 -right-3" />
              </span>
              <span className="truncate">{t(`nav.${item.labelKey}`)}</span>
            </Link>
          );
        })}

        <div className="flex items-center justify-center">
          <IconButton
            data-tour="new-transaction"
            data-testid="new-transaction-mobile"
            variant="primary"
            size="lg"
            aria-label={t('actions.newMovement')}
            onClick={onNewTransaction}
            className="h-13 w-13 rounded-tile"
          >
            <Plus size={22} strokeWidth={2.2} />
          </IconButton>
        </div>

        {rightItems.map((item) => {
          const active = isRouteActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex min-h-12 flex-col items-center justify-center gap-1 rounded-control py-1.5 nav transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                active ? 'text-ink font-semibold' : 'text-ink-2 hover:text-ink',
              )}
            >
              {active ? activeMark : null}
              <span className="relative">
                <Icon size={20} strokeWidth={2} />
                <NavCount count={badges?.[item.href]} className="absolute -top-2 -right-3" />
              </span>
              <span className="truncate">{t(`nav.${item.labelKey}`)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
