'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/atoms';
import {
  getCardWashAlpha,
  hexToWash,
  resolveCardHex,
} from './y-card';

export type AppearancePreviewMode = 'light' | 'dark' | 'auto';

export interface HomePreviewSkeletonProps {
  mode: AppearancePreviewMode;
  primaryCardColor?: string | null;
  onCycleTheme?: () => void;
  className?: string;
}

function ModeIcon({ mode }: { mode: AppearancePreviewMode }) {
  if (mode === 'dark') {
    return <Moon size={14} strokeWidth={2} />;
  }
  if (mode === 'auto') {
    return <Monitor size={14} strokeWidth={2} />;
  }
  return <Sun size={14} strokeWidth={2} />;
}

function HomeSkeletonFrame({
  theme,
  cardHex,
  badgeLabel,
  activeMode,
  onCycleTheme,
}: {
  theme: 'light' | 'dark';
  cardHex: string;
  badgeLabel?: string;
  activeMode: AppearancePreviewMode;
  onCycleTheme?: () => void;
}) {
  const t = useTranslations('prefs.appearance');
  const isDark = theme === 'dark';
  const washBg = hexToWash(cardHex, getCardWashAlpha(isDark));

  return (
    <div
      data-theme={theme}
      className="relative bg-canvas text-ink p-4 md:p-6 flex flex-col gap-4 transition-colors duration-200"
    >
      {/* Top greeting + interactive theme button skeleton */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-7 w-7 shrink-0 rounded-control bg-ink opacity-90" />
          <div className="flex flex-col gap-1">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-2 w-32" />
          </div>
        </div>

        <div className="flex items-center gap-2">
          {badgeLabel ? (
            <span className="rounded-chip border border-line-strong bg-surface px-2 py-0.5 label text-ink">
              {badgeLabel}
            </span>
          ) : null}

          <Skeleton className="hidden sm:block h-8 w-32 rounded-control border border-line bg-surface" />

          {onCycleTheme ? (
            <button
              type="button"
              onClick={onCycleTheme}
              aria-label={t('cycle', { mode: t(`modes.${activeMode}.title`) })}
              className="inline-flex h-8 items-center gap-1.5 rounded-control border border-line-strong bg-surface px-2.5 label text-ink hover:border-action active:scale-95 transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              <ModeIcon mode={activeMode} />
              <span>{t(`modes.${activeMode}.title`)}</span>
            </button>
          ) : (
            <Skeleton className="h-8 w-8 rounded-control border border-line bg-surface" />
          )}
        </div>
      </div>

      {/* Main Home responsive grid mirroring dashboard/page.tsx */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-stretch">
        {/* HeroBalance */}
        <div className="md:col-span-8 md:rounded-panel md:border md:border-line md:bg-surface md:p-4 flex flex-col justify-between gap-3 py-1">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-2.5 w-28" />
            <Skeleton className="h-5 w-20 rounded-control" />
          </div>
          <Skeleton className="h-8 w-44 rounded-control bg-ink opacity-85" />
          <Skeleton className="h-2.5 w-48" />
        </div>

        {/* CreditHealthBento */}
        <div className="md:col-span-4 rounded-panel border health-card-ink p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="h-2 w-20 rounded-chip bg-current opacity-40" />
            <span className="h-3.5 w-10 rounded-chip bg-lime" />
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
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-6 w-16 rounded-control border border-line bg-surface" />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div
              style={{ backgroundColor: cardHex }}
              className="aspect-iso-card rounded-card p-3 flex flex-col justify-between shadow-card-flat"
            >
              <span className="h-2 w-12 rounded-chip bg-white opacity-70" />
              <span className="h-4 w-20 rounded-chip bg-white opacity-95" />
            </div>

            <Skeleton variant="card" className="border border-line bg-surface" />
            <Skeleton
              variant="card"
              className="hidden md:block border border-line bg-surface"
            />
          </div>
        </div>

        {/* Actividad reciente + Categorías */}
        <div className="md:col-span-8 flex flex-col gap-2 pt-1">
          <Skeleton className="h-3 w-28 mb-1" />
          <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-7 w-7 rounded-tile" />
              <Skeleton className="h-3 w-28" />
            </div>
            <Skeleton className="h-3 w-16" />
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-7 w-7 rounded-tile" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-3 w-14 bg-credit opacity-65" />
          </div>
        </div>

        <div className="hidden md:flex md:col-span-4 flex-col gap-2.5 rounded-panel border border-line bg-surface p-3.5">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-2.5 w-full" />
          <Skeleton className="h-2.5 w-4/5" />
          <Skeleton className="h-2.5 w-3/5" />
        </div>
      </div>
    </div>
  );
}

/** Responsive miniature skeleton of the YBank Home dashboard with optional interactive theme switch. */
export function HomePreviewSkeleton({
  mode,
  primaryCardColor,
  onCycleTheme,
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
          activeMode={mode}
          onCycleTheme={onCycleTheme}
        />
        <HomeSkeletonFrame
          theme="dark"
          cardHex={cardHex}
          badgeLabel={t('night')}
          activeMode={mode}
          onCycleTheme={onCycleTheme}
        />
      </div>
    );
  }

  return (
    <div className={cn('overflow-hidden', className)}>
      <HomeSkeletonFrame
        theme={mode}
        cardHex={cardHex}
        activeMode={mode}
        onCycleTheme={onCycleTheme}
      />
    </div>
  );
}
