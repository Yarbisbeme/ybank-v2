'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LogOut, Moon, Plus, Sun, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getFocusableElements, getNextTrappedFocusIndex } from '@/lib/focus-trap';
import { Button, IconButton, YMark } from '@/components/atoms';
import { NAV_ITEMS, isRouteActive } from './nav-items';
import { NavCount } from './NavCount';
import type { SidebarUser } from './Sidebar';
import { useSheetLinger } from './Sheet';
import { LICENSE_LABEL, SOURCE_CODE_URL } from '@/shared/config/app';

export interface MobileNavDrawerProps {
  open: boolean;
  onClose: () => void;
  onNewTransaction: () => void;
  onNewAccount: () => void;
  onSignOut: () => void;
  user?: SidebarUser;
  theme?: string;
  onToggleTheme?: () => void;
  badges?: Partial<Record<string, number>>;
}

/** Slide-over navigation drawer bridging tablet (<lg) and mobile navigation. */
export function MobileNavDrawer({
  open,
  onClose,
  onNewTransaction,
  onNewAccount,
  onSignOut,
  user,
  theme,
  onToggleTheme,
  badges,
}: MobileNavDrawerProps) {
  const pathname = usePathname();
  const t = useTranslations();
  const drawerRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  // Stays drawn while it slides out, so closing is never a cut (owner, 2026-12-17).
  const { present } = useSheetLinger(open);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') {
      return;
    }

    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusables = drawerRef.current ? getFocusableElements(drawerRef.current) : [];
    (focusables[0] ?? drawerRef.current)?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !drawerRef.current) {
        return;
      }

      const focusables = getFocusableElements(drawerRef.current);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      const currentIndex = active ? focusables.indexOf(active) : -1;
      const nextIndex = getNextTrappedFocusIndex(
        focusables.length,
        currentIndex,
        event.shiftKey,
      );
      if (nextIndex !== -1) {
        event.preventDefault();
        focusables[nextIndex]?.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  if (!present || typeof document === 'undefined') {
    return null;
  }

  const motion = open ? 'open' : 'closing';
  const initial = user?.name?.trim().charAt(0).toUpperCase() || 'Y';

  return createPortal(
    <div
      data-testid="nav-drawer"
      data-motion={motion}
      // While it slides out it no longer takes taps, so a tap meant for the page lands there.
      className={cn('fixed inset-0 z-drawer flex lg:hidden', !open && 'pointer-events-none')}
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        data-motion={motion}
        className="y2-drawer-backdrop fixed inset-0 bg-black/50"
      />

      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('nav.menu')}
        tabIndex={-1}
        data-testid="nav-drawer-panel"
        data-motion={motion}
        className="y2-drawer-panel relative z-drawer flex h-full w-72 max-w-full flex-col border-r border-line-strong bg-surface shadow-overlay focus:outline-none"
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-4">
          <YMark lockup size={24} />
          <div className="flex items-center gap-1">
            {onToggleTheme ? (
              <IconButton
                variant="ghost"
                size="sm"
                aria-label={
                  theme === 'dark'
                    ? t('header.themeToLight')
                    : t('header.themeToDark')
                }
                onClick={onToggleTheme}
              >
                {theme === 'dark' ? (
                  <Sun size={16} strokeWidth={2} />
                ) : (
                  <Moon size={16} strokeWidth={2} />
                )}
              </IconButton>
            ) : null}
            <IconButton
              variant="ghost"
              size="sm"
              aria-label={t('nav.closeMenu')}
              onClick={onClose}
            >
              <X size={18} strokeWidth={2} />
            </IconButton>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 flex flex-col gap-1">
          {NAV_ITEMS.map((item) => {
            const active = isRouteActive(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                data-testid={`drawer-${item.labelKey}`}
                aria-current={active ? 'page' : undefined}
                onClick={onClose}
                className={cn(
                  'flex items-center gap-3 rounded-control px-3 py-2.5 body-strong transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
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

        <div className="flex flex-col gap-2 border-t border-line p-4">
          <Button
            variant="primary"
            fullWidth
            leftIcon={<Plus size={16} strokeWidth={2} />}
            onClick={() => {
              onClose();
              onNewTransaction();
            }}
          >
            {t('actions.newMovement')}
          </Button>
          <Button
            variant="secondary"
            fullWidth
            leftIcon={<Plus size={16} strokeWidth={2} />}
            onClick={() => {
              onClose();
              onNewAccount();
            }}
          >
            {t('actions.newAccount')}
          </Button>

          {user ? (
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {user.avatarUrl ? (
                  <Image
                    src={user.avatarUrl}
                    alt={user.name}
                    width={32}
                    height={32}
                    unoptimized
                    className="h-8 w-8 shrink-0 rounded-tile border border-line object-cover"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-tile border border-line bg-surface label text-ink"
                  >
                    {initial}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="small text-ink truncate">{user.name}</p>
                  {user.email ? (
                    <p className="nav text-ink-2 truncate">{user.email}</p>
                  ) : null}
                </div>
              </div>

              <IconButton
                variant="ghost"
                size="sm"
                aria-label={t('actions.signOut')}
                onClick={() => {
                  onClose();
                  onSignOut();
                }}
              >
                <LogOut size={16} strokeWidth={2} />
              </IconButton>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              fullWidth
              leftIcon={<LogOut size={16} strokeWidth={2} />}
              onClick={() => {
                onClose();
                onSignOut();
              }}
              className="justify-start text-ink-2 hover:text-ink"
            >
              {t('actions.signOut')}
            </Button>
          )}
          <a
            href={SOURCE_CODE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 block px-2 nav text-ink-2 hover:text-ink transition-colors"
          >
            {t('footer.sourceCode')} · {LICENSE_LABEL}
          </a>
        </div>
      </div>
    </div>,
    document.body,
  );
}
