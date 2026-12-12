'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { YMark } from '@/components/atoms';
import {
  getCardTextTone,
  getCardWashAlpha,
  hexToWash,
  resolveCardHex,
} from './y-card';

export type AppearancePreviewMode = 'light' | 'dark' | 'auto';

export interface HomePreviewSkeletonProps {
  mode: AppearancePreviewMode;
  primaryCardColor?: string | null;
  className?: string;
}

function HomeSkeletonFrame({
  theme,
  cardHex,
  badgeLabel,
}: {
  theme: 'light' | 'dark';
  cardHex: string;
  badgeLabel?: string;
}) {
  const isDark = theme === 'dark';
  const washBg = hexToWash(cardHex, getCardWashAlpha(isDark));
  const cardTone = getCardTextTone(cardHex);
  const cardPrimaryBar =
    cardTone === 'dark' ? 'bg-ink/90' : 'bg-white/95';
  const cardSecondaryBar =
    cardTone === 'dark' ? 'bg-ink/60' : 'bg-white/70';

  return (
    <div
      data-theme={theme}
      className="relative bg-canvas text-ink p-4 md:p-6 flex flex-col gap-4 transition-colors duration-200"
    >
      {/* Top greeting + static navigation shell */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control border border-line bg-surface">
            <YMark size={18} tone="action" />
          </div>
          <div aria-hidden="true" className="flex flex-col gap-1">
            <span className="block h-3 w-24 rounded-chip bg-surface-sunk" />
            <span className="block h-2 w-32 rounded-chip bg-surface-sunk" />
          </div>
        </div>

        <div className="flex items-center gap-2">
          {badgeLabel ? (
            <span
              className="rounded-chip border border-line-strong bg-surface px-2 py-0.5 label text-ink"
              data-testid="preview-frame-badge"
              data-theme={theme}
            >
              {badgeLabel}
            </span>
          ) : null}

          <span
            aria-hidden="true"
            className="hidden sm:block h-8 w-28 rounded-control border border-line bg-surface-sunk"
          />
          <span
            aria-hidden="true"
            className="block h-8 w-8 rounded-control border border-line bg-surface"
          />
        </div>
      </div>

      {/* Main Home responsive grid mirroring dashboard/page.tsx */}
      <div
        aria-hidden="true"
        className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-stretch"
      >
        {/* HeroBalance */}
        <div className="md:col-span-8 md:rounded-panel md:border md:border-line md:bg-surface md:p-4 flex flex-col justify-between gap-3 py-1">
          <div className="flex items-center justify-between gap-2">
            <span className="block h-2.5 w-28 rounded-chip bg-surface-sunk" />
            <span className="block h-5 w-20 rounded-control bg-surface-sunk" />
          </div>
          <span className="block h-8 w-44 rounded-control bg-ink opacity-85" />
          <span className="block h-2.5 w-48 rounded-chip bg-surface-sunk" />
        </div>

        {/* CreditHealthBento */}
        <div className="md:col-span-4 rounded-panel border health-card-ink p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="h-2 w-20 rounded-chip bg-current opacity-40" />
            <span className="h-2.5 w-10 rounded-chip bg-current opacity-20" />
          </div>
          <span className="h-6 w-24 rounded-chip bg-current opacity-85" />
          <div className="h-2 w-full overflow-hidden rounded-chip health-card-ink-track">
            <div className="h-full w-2/3 bg-credit" />
          </div>
        </div>

        {/* Full-bleed AccountCarousel tonal wash */}
        <div
          style={{ backgroundColor: washBg }}
          className="md:col-span-12 -mx-4 md:mx-0 rounded-none md:rounded-panel p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="block h-3 w-24 rounded-chip bg-surface-sunk" />
            <span className="block h-6 w-16 rounded-control border border-line bg-surface" />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div
              style={{ backgroundColor: cardHex }}
              className={cn(
                'aspect-iso-card rounded-card p-3 flex flex-col justify-between shadow-card-flat',
                cardTone === 'dark' && 'border border-line',
              )}
            >
              <span className={cn('h-2 w-12 rounded-chip', cardSecondaryBar)} />
              <span className={cn('h-4 w-20 rounded-chip', cardPrimaryBar)} />
            </div>

            <div className="aspect-iso-card rounded-card border border-line bg-surface" />
            <div className="hidden md:block aspect-iso-card rounded-card border border-line bg-surface" />
          </div>
        </div>

        {/* Actividad reciente + Categorías */}
        <div className="md:col-span-8 flex flex-col gap-2 pt-1">
          <span className="block h-3 w-28 rounded-chip bg-surface-sunk mb-1" />
          <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
            <div className="flex items-center gap-2.5">
              <span className="block h-7 w-7 rounded-tile bg-surface-sunk" />
              <span className="block h-3 w-28 rounded-chip bg-surface-sunk" />
            </div>
            <span className="block h-3 w-16 rounded-chip bg-surface-sunk" />
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
            <div className="flex items-center gap-2.5">
              <span className="block h-7 w-7 rounded-tile bg-surface-sunk" />
              <span className="block h-3 w-24 rounded-chip bg-surface-sunk" />
            </div>
            <span className="block h-3 w-14 rounded-chip bg-credit opacity-65" />
          </div>
        </div>

        <div className="hidden md:flex md:col-span-4 flex-col gap-2.5 rounded-panel border border-line bg-surface p-3.5">
          <span className="block h-3 w-24 rounded-chip bg-surface-sunk" />
          <span className="block h-2.5 w-full rounded-chip bg-surface-sunk" />
          <span className="block h-2.5 w-4/5 rounded-chip bg-surface-sunk" />
          <span className="block h-2.5 w-3/5 rounded-chip bg-surface-sunk" />
        </div>
      </div>
    </div>
  );
}

/** Static miniature composition of the YBank Home dashboard showing how the active theme and card color interact. */
export function HomePreviewSkeleton({
  mode,
  primaryCardColor,
  className,
}: HomePreviewSkeletonProps) {
  const t = useTranslations('prefs.appearance');
  const cardHex = resolveCardHex(primaryCardColor);

  if (mode === 'auto') {
    return (
      <div
        className={cn(
          'grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-line-strong overflow-hidden',
          className,
        )}
      >
        <HomeSkeletonFrame
          theme="light"
          cardHex={cardHex}
          badgeLabel={t('day')}
        />
        <HomeSkeletonFrame
          theme="dark"
          cardHex={cardHex}
          badgeLabel={t('night')}
        />
      </div>
    );
  }

  return (
    <div className={cn('overflow-hidden', className)}>
      <HomeSkeletonFrame theme={mode} cardHex={cardHex} />
    </div>
  );
}
