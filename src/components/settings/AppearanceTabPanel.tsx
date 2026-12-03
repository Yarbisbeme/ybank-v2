'use client';

import { flushSync } from 'react-dom';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { themeLiquidFrames } from '@/lib/card-liquid';
import { Segmented } from '@/components/molecules';
import {
  HomePreviewSkeleton,
  type AppearancePreviewMode,
} from '@/components/organisms';

export interface AppearanceTabPanelProps {
  value: AppearancePreviewMode;
  primaryCardColor?: string | null;
  onChange: (nextMode: AppearancePreviewMode) => void;
}

/** Explicit theme segmented selector above a quiet miniature Home preview with liquid ink theme transitions. */
export function AppearanceTabPanel({
  value,
  primaryCardColor,
  onChange,
}: AppearanceTabPanelProps) {
  const t = useTranslations('prefs.appearance');
  const meta = { title: t(`modes.${value}.title`), desc: t(`modes.${value}.desc`) };

  const handleSelectTheme = (nextMode: AppearancePreviewMode) => {
    if (nextMode === value) {
      return;
    }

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
        {
          duration: duration * 1000,
          easing: 'linear',
          fill: 'forwards',
          pseudoElement: '::view-transition-new(root)',
        },
      );
    });

    void transition.finished.finally(() => {
      root.classList.remove('y2-theme-transition');
    });
  };

  return (
    <div className="flex flex-col gap-5 pt-6">
      <div className="mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="max-w-lg">
            <h2 className="title text-ink">{meta.title}</h2>
            <p className="small text-ink-2 mt-0.5">{meta.desc}</p>
          </div>

          <Segmented<AppearancePreviewMode>
            aria-label={t('selectorLabel')}
            value={value}
            onChange={handleSelectTheme}
            className="w-full sm:w-auto [&>button]:flex-1 sm:[&>button]:flex-none"
            options={[
              {
                value: 'light',
                label: t('modes.light.title'),
                icon: <Sun size={14} strokeWidth={2} />,
              },
              {
                value: 'dark',
                label: t('modes.dark.title'),
                icon: <Moon size={14} strokeWidth={2} />,
              },
              {
                value: 'auto',
                label: t('modes.auto.title'),
                icon: <Monitor size={14} strokeWidth={2} />,
              },
            ]}
          />
        </div>
      </div>

      <div className="w-full border-y border-line overflow-hidden">
        <HomePreviewSkeleton
          mode={value}
          primaryCardColor={primaryCardColor}
        />
      </div>
    </div>
  );
}
