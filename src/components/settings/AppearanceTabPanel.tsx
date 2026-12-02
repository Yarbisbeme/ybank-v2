'use client';

import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useTheme } from '@teispace/next-themes';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { themeLiquidFrames } from '@/lib/card-liquid';
import {
  HomePreviewSkeleton,
  type AppearancePreviewMode,
} from '@/components/organisms';

const emptySubscribe = () => () => { };

const APPEARANCE_ORDER: AppearancePreviewMode[] = ['light', 'dark', 'auto'];


const THEME_PALETTES: Record<
  'light' | 'dark',
  { name: 'bone' | 'surface' | 'ink' | 'ultramarine' | 'lime'; hex: string; swatchClass: string }[]
> = {
  light: [
    { name: 'bone', hex: '#F4F3EF', swatchClass: 'bg-canvas' },
    { name: 'surface', hex: '#FFFFFF', swatchClass: 'bg-surface' },
    { name: 'ink', hex: '#0E0E10', swatchClass: 'bg-ink' },
    { name: 'ultramarine', hex: '#1F4BFF', swatchClass: 'bg-action' },
    { name: 'lime', hex: '#C6F432', swatchClass: 'bg-lime' },
  ],
  dark: [
    { name: 'ink', hex: '#0E0E10', swatchClass: 'bg-canvas' },
    { name: 'surface', hex: '#17171A', swatchClass: 'bg-surface' },
    { name: 'bone', hex: '#F4F3EF', swatchClass: 'bg-ink' },
    { name: 'ultramarine', hex: '#7C9BFF', swatchClass: 'bg-action' },
    { name: 'lime', hex: '#C6F432', swatchClass: 'bg-lime' },
  ],
};

export interface AppearanceTabPanelProps {
  value: AppearancePreviewMode;
  primaryCardColor?: string | null;
  onChange: (nextMode: AppearancePreviewMode) => void;
}

/** Immersive Home skeleton with in-frame theme button, the new theme rising as ink, and active palette swatches. */
export function AppearanceTabPanel({
  value,
  primaryCardColor,
  onChange,
}: AppearanceTabPanelProps) {
  const { resolvedTheme } = useTheme();
  const isHydrated = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const t = useTranslations('prefs.appearance');
  const meta = { title: t(`modes.${value}.title`), desc: t(`modes.${value}.desc`) };

  const paletteMode: 'light' | 'dark' =
    value === 'auto'
      ? isHydrated && resolvedTheme === 'dark'
        ? 'dark'
        : 'light'
      : value;
  const swatches = THEME_PALETTES[paletteMode];

    const handleCycleTheme = () => {
      const idx = APPEARANCE_ORDER.indexOf(value);
      const nextMode = APPEARANCE_ORDER[(idx + 1) % APPEARANCE_ORDER.length];

      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (
        typeof document.startViewTransition !== 'function' ||
        prefersReducedMotion
      ) {
        onChange(nextMode);
        return;
      }

      const root = document.documentElement;
      root.classList.add('y2-theme-transition');

      const transition = document.startViewTransition(() => {
        flushSync(() => {
          onChange(nextMode);
        });
      });

      // The new theme rises over the old one like ink, the same liquid that fills the cards.
      void transition.ready.then(() => {
        const { frames, duration } = themeLiquidFrames(window.innerWidth, window.innerHeight);
        root.animate(
          { clipPath: frames },
          { duration: duration * 1000, easing: 'linear', fill: 'forwards', pseudoElement: '::view-transition-new(root)' },
        );
      });

      void transition.finished.finally(() => {
        root.classList.remove('y2-theme-transition');
      });
    };

    return (
      <div className="flex flex-col gap-5">
        <div className="w-full border-b border-line overflow-hidden">
          <HomePreviewSkeleton
            mode={value}
            primaryCardColor={primaryCardColor}
            onCycleTheme={handleCycleTheme}
          />
        </div>

        <div className="mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="title text-ink">{meta.title}</h2>
              <p className="small text-ink-2 mt-0.5">{meta.desc}</p>
            </div>

            <span className="label text-ink-2">
              {t('hint')}
            </span>
          </div>

          <div
            data-theme={paletteMode}
            aria-label={t('palette', { name: meta.title })}
            className="grid grid-cols-2 sm:grid-cols-5 gap-3"
          >
            {swatches.map((swatch) => (
              <div
                key={swatch.name}
                className="flex flex-col gap-1.5 rounded-tile border border-line bg-surface p-2.5"
              >
                <div
                  aria-hidden="true"
                  className={cn(
                    'h-8 w-full rounded-control border border-line',
                    swatch.swatchClass,
                  )}
                />
                <div className="flex items-baseline justify-between gap-2">
                  <span className="label font-semibold text-ink">
                    {t(`swatches.${swatch.name}`)}
                  </span>
                  <span className="font-mono nav text-ink-2 tabular-nums">
                    {swatch.hex}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }
