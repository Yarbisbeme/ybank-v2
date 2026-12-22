'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Moon, Plus, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, IconButton, YMark } from '@/components/atoms';
import { NAV_ITEMS, isRouteActive } from './nav-items';
import { NavCount } from './NavCount';

export interface SidebarUser {
  name: string;
  email?: string;
  avatarUrl?: string;
}

export interface SidebarProps {
  onNewTransaction: () => void;
  onSignOut: () => void;
  user?: SidebarUser;
  theme?: string;
  onToggleTheme?: () => void;
  /** Counts of things waiting for the person, by route (e.g. emails to review). */
  badges?: Partial<Record<string, number>>;
  className?: string;
}

/** Fixed 240px canvas sidebar with inverted-ink active item and bottom primary CTA. */
export function Sidebar({
  onNewTransaction,
  onSignOut,
  theme,
  onToggleTheme,
  badges,
  className,
}: SidebarProps) {
  const pathname = usePathname();
  const t = useTranslations();

  return (
    <aside
      aria-label={t('nav.main')}
      className={cn(
        'flex h-full w-60 shrink-0 flex-col gap-7 border-r border-line bg-canvas px-4 py-6',
        className,
      )}
    >
        <div className="px-3">
          <Link
            href="/dashboard"
            aria-label={t('nav.homeLink')}
            className="inline-flex items-center rounded-control focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            <YMark lockup size={30} />
          </Link>
        </div>

          <nav className="flex flex-col gap-0.5">
            {NAV_ITEMS.map((item) => {
              const active = isRouteActive(pathname, item.href);
              const Icon = item.icon;

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  // Same as the bottom bar: the main pages load ahead so a click opens them at once.
                  prefetch
                  data-testid={`sidebar-${item.labelKey}`}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex h-10 items-center gap-3 rounded-control px-3 body-strong transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                    active
                        ? 'bg-ink text-canvas'
                        : 'text-ink-2 hover:bg-surface-sunk hover:text-ink',
                  )}
                >
                  <Icon size={18} strokeWidth={2} className="shrink-0" />
                  <span>{t(`nav.${item.labelKey}`)}</span>
                  <NavCount count={badges?.[item.href]} className="ml-auto" />
                </Link>
              );
            })}
          </nav>

            <div className="mt-auto flex flex-col gap-2">
              <Button
                data-tour="new-transaction"
                data-testid="new-transaction"
                variant="primary"
                fullWidth
                leftIcon={<Plus size={18} strokeWidth={2.2} />}
                onClick={onNewTransaction}
              >
                {t('actions.newMovement')}
              </Button>

              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onSignOut}
                  className="flex-1 justify-start px-3 text-ink-2 hover:text-ink"
                >
                  {t('actions.signOut')}
                </Button>

                {/* The theme is only known once the page has loaded; its slot is held from the first
                    paint so the row never moves when the button arrives (owner, 2026-12-17). */}
                <span data-testid="sidebar-theme-slot" className="flex h-8 w-8 shrink-0 items-center justify-center">
                  {onToggleTheme ? (
                    <IconButton
                      variant="ghost"
                      size="sm"
                      data-testid="sidebar-theme"
                      data-theme={theme}
                      aria-label={theme === 'dark' ? t('header.themeToLight') : t('header.themeToDark')}
                      onClick={onToggleTheme}
                    >
                      {theme === 'dark' ? <Sun size={16} strokeWidth={2} /> : <Moon size={16} strokeWidth={2} />}
                    </IconButton>
                  ) : null}
                </span>
              </div>
            </div>
          </aside>
          );
}
