'use client';

import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useTheme } from '@teispace/next-themes';
import { cn } from '@/lib/utils';
import {
  HomePreviewSkeleton,
  type AppearancePreviewMode,
} from '@/components/organisms';

const emptySubscribe = () => () => { };

const APPEARANCE_ORDER: AppearancePreviewMode[] = ['light', 'dark', 'auto'];

const APPEARANCE_META: Record<
  AppearancePreviewMode,
  { title: string; desc: string }
> = {
  light: {
    title: 'Hueso',
    desc: 'Material claro cálido para usar de día con tus tarjetas teñidas.',
  },
  dark: {
    title: 'Tinta',
    desc: 'Material oscuro nocturno donde los acabados de tarjeta resaltan más.',
  },
  auto: {
    title: 'Automático',
    desc: 'Cambia solo entre Hueso y Tinta siguiendo la configuración de tu equipo.',
  },
};

const THEME_PALETTES: Record<
  'light' | 'dark',
  { name: string; hex: string; swatchClass: string }[]
> = {
  light: [
    { name: 'Hueso', hex: '#F4F3EF', swatchClass: 'bg-canvas' },
    { name: 'Superficie', hex: '#FFFFFF', swatchClass: 'bg-surface' },
    { name: 'Tinta', hex: '#0E0E10', swatchClass: 'bg-ink' },
    { name: 'Ultramar', hex: '#1F4BFF', swatchClass: 'bg-action' },
    { name: 'Lima', hex: '#C6F432', swatchClass: 'bg-lime' },
  ],
  dark: [
    { name: 'Tinta', hex: '#0E0E10', swatchClass: 'bg-canvas' },
    { name: 'Superficie', hex: '#17171A', swatchClass: 'bg-surface' },
    { name: 'Hueso', hex: '#F4F3EF', swatchClass: 'bg-ink' },
    { name: 'Ultramar', hex: '#7C9BFF', swatchClass: 'bg-action' },
    { name: 'Lima', hex: '#C6F432', swatchClass: 'bg-lime' },
  ],
};

export interface AppearanceTabPanelProps {
  value: AppearancePreviewMode;
  primaryCardColor?: string | null;
  onChange: (nextMode: AppearancePreviewMode) => void;
}

/** Immersive Home skeleton with in-frame theme button, radial View Transition, and active palette swatches. */
export function AppearanceTabPanel({
  value,
  primaryCardColor,
  onChange,
}: AppearanceTabPanelProps) {
  const { resolvedTheme } = useTheme();
  const isHydrated = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const meta = APPEARANCE_META[value];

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
              Toca el botón dentro de la vista previa para cambiar
            </span>
          </div>

          <div
            data-theme={paletteMode}
            aria-label={`Paleta de colores ${meta.title}`}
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
                    {swatch.name}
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
