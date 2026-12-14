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
import { getNavFillColor, getNavMarkColor } from './y-card';

export interface BottomNavProps {
  onNewTransaction: () => void;
  /** Counts of things waiting for the person, by route (e.g. emails to review). */
  badges?: Partial<Record<string, number>>;
  className?: string;
}

/**
 * Mobile bottom navigation: a bar that floats over the content, with the four tabs together and
 * the + set apart on the right. The active tab widens to show its name, and its icon fills with
 * the colour of the card in focus (a soft ink when none is, or when that colour would get lost on
 * the bar), so it reads apart from the others by shape and name, not only by colour. Nothing
 * slides between tabs: each one changes in place.
 */
export function BottomNav({ onNewTransaction, badges, className }: BottomNavProps) {
  const pathname = usePathname();
  const t = useTranslations();
  const focusedId = useCardInFocusStore((s) => s.accountId);
  const { data: accounts = [] } = useAccounts();
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === 'dark' ? 'dark' : 'light';
  const focused = focusedId ? accounts.find((a) => a.id === focusedId) : undefined;
  const markColor = getNavMarkColor(
    focused?.color || focused?.institution?.brand_color_primary,
    theme,
  );
  const fillColor = getNavFillColor(markColor, theme);

  return (
    <nav
      aria-label={t('nav.mobile')}
      className={cn(
        'y2-vt-bottom-nav md:hidden fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-sticky flex h-[66px] items-center gap-2 rounded-sheet border border-line bg-surface-raised px-2 shadow-overlay',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {NAV_ITEMS.map((item) => {
          const active = isRouteActive(pathname, item.href);
          const Icon = item.icon;
          const label = t(`nav.${item.labelKey}`);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              data-active={active ? 'true' : undefined}
              className={cn(
                'relative flex h-[50px] min-w-11 basis-0 select-none items-center justify-center gap-1 rounded-tile px-1.5 transition-[flex-grow,color] duration-250 ease-[var(--ease-standard)] motion-reduce:transition-none [-webkit-tap-highlight-color:transparent] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                active ? 'grow-[2.6] text-ink' : 'grow text-ink-2 hover:text-ink',
              )}
            >
              <span className="relative flex h-[22px] w-7 shrink-0 items-center justify-center">
                <Icon
                  size={20}
                  strokeWidth={2}
                  aria-hidden="true"
                  data-testid={active ? 'bottom-nav-active-icon' : undefined}
                  style={{ fill: active ? fillColor : 'transparent' }}
                  className={cn(
                    'transition-[fill,transform] duration-150 ease-[var(--ease-standard)] motion-reduce:transition-none',
                    active ? 'scale-[1.12]' : 'scale-100',
                  )}
                />
                <NavCount count={badges?.[item.href]} className="absolute -top-2 -right-3" />
              </span>
              <span
                data-testid={active ? 'bottom-nav-active-label' : undefined}
                className={active ? 'label truncate' : 'sr-only'}
              >
                {label}
              </span>
            </Link>
          );
        })}
      </div>

      <span aria-hidden="true" className="h-8 w-px shrink-0 bg-line" />

      <IconButton
        data-tour="new-transaction"
        data-testid="new-transaction-mobile"
        variant="primary"
        size="lg"
        aria-label={t('actions.newMovement')}
        onClick={onNewTransaction}
        className="h-[50px] w-[50px] shrink-0 rounded-tile [-webkit-tap-highlight-color:transparent]"
      >
        <Plus size={22} strokeWidth={2.2} />
      </IconButton>
    </nav>
  );
}
