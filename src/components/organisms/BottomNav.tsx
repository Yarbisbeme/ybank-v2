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
import { MOBILE_NAV_ITEMS, isRouteActive, mobileNavIndex } from './nav-items';
import { NavCount } from './NavCount';
import { getNavMarkColor, getNavTileColor } from './y-card';

export interface BottomNavProps {
  onNewTransaction: () => void;
  /** Counts of things waiting for the person, by route (e.g. emails to review). */
  badges?: Partial<Record<string, number>>;
  className?: string;
}

/**
 * Mobile bottom navigation, in two pieces that float over the content: a bar with Inicio, Cuentas,
 * Movimientos and Ajustes as icons, and the + set apart on its right at the same height (56px,
 * 8px above the system area, so it covers as little of the page as it can). Each
 * tab keeps its name for screen readers. The active tab sits on a tile tinted with the colour of
 * the card in focus (a quiet ink when none is, or when that colour would get lost on the bar),
 * so it reads apart from the others by shape, not only by colour.
 *
 * The tile is one piece that slides to the new tab (200 ms, no bounce, only the background
 * moves; the icons change colour in place). It sits 6px inside the bar on every side, and its
 * corners are the bar's minus that gap (16px - 6px = 10px, the panel radius), so the two curves
 * run parallel instead of the tile's tighter corner seeming to touch the bar's edge.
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
  const tileColor = getNavTileColor(markColor, theme);
  const markedIndex = mobileNavIndex(pathname);

  return (
    <>
    {/* What scrolls under the floating bar fades out before it reaches it (Ajustes, second phone
        round, 2026-12-22): text showed in the gap below the bar and beside the new button. */}
    <div
      aria-hidden="true"
      data-testid="bottom-nav-scrim"
      className="md:hidden pointer-events-none fixed inset-x-0 bottom-0 z-sticky h-[calc(5.25rem+env(safe-area-inset-bottom))]"
      style={{ background: 'linear-gradient(to top, var(--canvas) 0%, var(--canvas) 72%, transparent 100%)' }}
    />
    <nav
      aria-label={t('nav.mobile')}
      data-testid="bottom-nav"
      className={cn(
        'y2-vt-bottom-nav md:hidden fixed inset-x-3 bottom-[calc(0.5rem+env(safe-area-inset-bottom))] z-sticky flex h-14 items-stretch gap-2',
        className,
      )}
    >
      <div
        data-testid="bottom-nav-bar"
        className="relative flex min-w-0 flex-1 items-center gap-1 rounded-sheet border border-line bg-surface-raised p-1.5 shadow-overlay"
      >
        {/* Four tabs share the bar's inner width with three 4px gaps: (100% - 12px padding - 12px) / 4. */}
        <span
          aria-hidden="true"
          data-testid="bottom-nav-mark"
          data-index={markedIndex}
          className="absolute inset-y-1.5 left-1.5 w-[calc((100%_-_24px)/4)] rounded-panel shadow-[inset_0_0_0_1px_var(--line)] transition-[transform,background-color,opacity] duration-200 ease-[var(--ease-standard)] motion-reduce:transition-none"
          style={{
            backgroundColor: tileColor,
            transform: `translateX(calc(${Math.max(markedIndex, 0)} * (100% + 4px)))`,
            opacity: markedIndex < 0 ? 0 : 1,
          }}
        />
        {MOBILE_NAV_ITEMS.map((item, index) => {
          const current = isRouteActive(pathname, item.href);
          const marked = index === markedIndex;
          const Icon = item.icon;
          const label = t(`nav.${item.labelKey}`);
          return (
            <Link
              key={item.href}
              href={item.href}
              // Load the whole tab ahead, so a tap opens it at once instead of waiting on the server.
              prefetch
              data-testid={`bottom-nav-${item.labelKey}`}
              aria-current={current ? 'page' : undefined}
              data-active={marked ? 'true' : undefined}
              className={cn(
                'relative flex h-[42px] min-w-11 flex-1 basis-0 select-none items-center justify-center rounded-panel transition-colors duration-150 ease-[var(--ease-standard)] motion-reduce:transition-none [-webkit-tap-highlight-color:transparent] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                marked ? 'text-ink' : 'text-ink-2 hover:text-ink',
              )}
            >
              <span className="relative flex h-5 w-7 shrink-0 items-center justify-center">
                <Icon
                  size={20}
                  strokeWidth={2}
                  aria-hidden="true"
                  data-testid={marked ? 'bottom-nav-active-icon' : undefined}
                />
                <NavCount count={badges?.[item.href]} className="absolute -top-2 -right-3" />
              </span>
              <span data-testid={marked ? 'bottom-nav-active-label' : undefined} className="sr-only">
                {label}
              </span>
            </Link>
          );
        })}
      </div>

      <IconButton
        data-tour="new-transaction"
        data-testid="new-transaction-mobile"
        variant="primary"
        size="lg"
        aria-label={t('actions.newMovement')}
        onClick={onNewTransaction}
        className="h-14 w-14 shrink-0 rounded-sheet shadow-overlay [-webkit-tap-highlight-color:transparent]"
      >
        <Plus size={24} strokeWidth={2.2} />
      </IconButton>
    </nav>
    </>
  );
}
