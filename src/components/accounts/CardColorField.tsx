'use client';

import { useState } from 'react';
import { Check, Lock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Segmented } from '@/components/molecules';
import { CARD_PALETTE, getCardTextTone } from '@/components/organisms';
import {
  freeFieldBackground,
  freePointFromHex,
  hexFromFreePoint,
  type FreeColorPoint,
} from '@/lib/card-unlocks';

export type CardColorMode = 'swatches' | 'free';

const PALETTE = Object.entries(CARD_PALETTE);
const COLUMNS = 6;
const ROWS = Math.ceil(PALETTE.length / COLUMNS);
/** The grid's gap (gap-2.5), used to find where the chosen swatch sits. */
const GAP = '10px';

/** The hue strip, from 0 at the bottom to 360 at the top (ArrowUp raises the hue). */
const HUE_STRIP = `linear-gradient(to top, ${[0, 60, 120, 180, 240, 300, 360]
  .map((hue) => `hsl(${hue} 100% 50%)`)
  .join(', ')})`;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export function isPaletteColor(hex: string | null | undefined): boolean {
  return Boolean(hex) && PALETTE.some(([, color]) => color.toLowerCase() === hex!.toLowerCase());
}

/**
 * Where the free picker grows from: the chosen swatch's own square, so the color the person
 * had is the one that opens (owner 2026-12-20). A free color grows from the middle.
 */
function growFrom(hex: string): string {
  const index = PALETTE.findIndex(([, color]) => color.toLowerCase() === hex.toLowerCase());
  if (index < 0) return 'inset(35% 40% round var(--radius-control))';
  const col = index % COLUMNS;
  const row = Math.floor(index / COLUMNS);
  const cellW = `((100% - ${COLUMNS - 1} * ${GAP}) / ${COLUMNS})`;
  const cellH = `((100% - ${ROWS - 1} * ${GAP}) / ${ROWS})`;
  const left = `calc(${col} * (${cellW} + ${GAP}))`;
  const right = `calc(100% - ${col} * (${cellW} + ${GAP}) - ${cellW})`;
  const topEdge = `calc(${row} * (${cellH} + ${GAP}))`;
  const bottom = `calc(100% - ${row} * (${cellH} + ${GAP}) - ${cellH})`;
  return `inset(${topEdge} ${right} ${bottom} ${left} round var(--radius-control))`;
}

export interface CardColorFieldProps {
  /** Prefix of every test id inside (e.g. "main-color"). */
  testId: string;
  label: string;
  /** "Nuevo" when the free color was just earned. */
  badge?: React.ReactNode;
  value: string;
  onChange: (hex: string) => void;
  canUseFree: boolean;
  initialMode: CardColorMode;
  swatchAria: (key: string) => string;
  labels: {
    swatches: string;
    free: string;
    field: string;
    fieldValue: (vivid: number, dark: number) => string;
    hue: string;
  };
  /** Shown under the swatches while the free color is not earned yet. */
  lockedHint?: React.ReactNode;
}

/**
 * One color of the card: the twelve swatches, or (once earned) a picker as in an image editor.
 * Both fill the same space, so switching never moves the sheet (owner 2026-12-20).
 */
export function CardColorField({
  testId,
  label,
  badge,
  value,
  onChange,
  canUseFree,
  initialMode,
  swatchAria,
  labels,
  lockedHint,
}: CardColorFieldProps) {
  const [chosenMode, setChosenMode] = useState<CardColorMode>(initialMode);
  // Grows only when the person switches here, not when the editor opens already in Libre.
  const [grows, setGrows] = useState(false);
  const mode: CardColorMode = canUseFree ? chosenMode : 'swatches';
  const free = mode === 'free';

  return (
    <div className="flex flex-col gap-2" data-testid={testId} data-mode={mode}>
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2">
          <span className="label text-ink-2">{label}</span>
          {badge}
        </span>
        <Segmented<CardColorMode>
          size="sm"
          aria-label={label}
          data-testid={`${testId}-mode`}
          value={mode}
          onChange={(next) => {
            setGrows(next === 'free');
            setChosenMode(next);
          }}
          options={[
            { value: 'swatches', label: labels.swatches, testId: `${testId}-mode-swatches` },
            {
              value: 'free',
              label: labels.free,
              disabled: !canUseFree,
              icon: canUseFree ? undefined : <Lock size={12} strokeWidth={2} aria-hidden="true" />,
              testId: `${testId}-mode-free`,
            },
          ]}
        />
      </div>

      <div className="relative">
        <div
          inert={free}
          data-testid={`${testId}-swatches`}
          className={cn(
            'grid grid-cols-6 gap-2.5 transition-opacity duration-150 motion-reduce:transition-none',
            free && 'opacity-0',
          )}
        >
          {PALETTE.map(([key, hex]) => {
            const isSelected = value.toLowerCase() === hex.toLowerCase();
            const isDarkInk = getCardTextTone(hex) === 'dark';
            return (
              <button
                key={key}
                type="button"
                data-testid={`${testId}-swatch-${key}`}
                aria-label={swatchAria(key)}
                aria-pressed={isSelected}
                style={{ backgroundColor: hex }}
                onClick={() => onChange(hex)}
                className={cn(
                  'aspect-square flex items-center justify-center rounded-control transition-transform duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                  isSelected ? 'border-2 border-ink scale-105' : 'border border-line-strong',
                )}
              >
                {isSelected ? (
                  <Check
                    size={16}
                    strokeWidth={2.5}
                    className={isDarkInk ? 'text-lime-ink' : 'text-white'}
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        {free ? (
          <FreePicker
            testId={testId}
            value={value}
            onChange={onChange}
            labels={labels}
            className={cn('absolute inset-0', grows && 'color-grow')}
            style={grows ? ({ '--grow-from': growFrom(value) } as React.CSSProperties) : undefined}
          />
        ) : null}
      </div>

      {!canUseFree ? lockedHint : null}
    </div>
  );
}

interface FreePickerProps {
  testId: string;
  value: string;
  onChange: (hex: string) => void;
  labels: CardColorFieldProps['labels'];
  className?: string;
  style?: React.CSSProperties;
}

/** The field (vivid across, light to dark down) and the hue strip beside it. */
function FreePicker({ testId, value, onChange, labels, className, style }: FreePickerProps) {
  // Starts on the color the card has (a swatch or an earlier free color).
  const [point, setPoint] = useState<FreeColorPoint>(() => freePointFromHex(value));

  const commit = (next: FreeColorPoint) => {
    setPoint(next);
    onChange(hexFromFreePoint(next));
  };

  const fromField = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    commit({
      ...point,
      x: clamp01((event.clientX - box.left) / box.width),
      y: clamp01((event.clientY - box.top) / box.height),
    });
  };

  const fromHue = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.height === 0) return;
    commit({ ...point, hue: Math.round(clamp01((box.bottom - event.clientY) / box.height) * 359) });
  };

  const drag = (handler: (event: React.PointerEvent<HTMLDivElement>) => void) => ({
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      handler(event);
    },
    onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) handler(event);
    },
  });

  const fieldKeys = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const moves: Record<string, Partial<FreeColorPoint>> = {
      ArrowRight: { x: clamp01(point.x + step) },
      ArrowLeft: { x: clamp01(point.x - step) },
      ArrowUp: { y: clamp01(point.y - step) },
      ArrowDown: { y: clamp01(point.y + step) },
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    commit({ ...point, ...move });
  };

  const hueKeys = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 15 : 2;
    const moves: Record<string, number> = {
      ArrowUp: point.hue + step,
      ArrowRight: point.hue + step,
      ArrowDown: point.hue - step,
      ArrowLeft: point.hue - step,
      Home: 0,
      End: 359,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    commit({ ...point, hue: Math.min(359, Math.max(0, moves[event.key])) });
  };

  const color = hexFromFreePoint(point);

  return (
    <div className={cn('flex gap-2.5', className)} style={style} data-testid={`${testId}-picker`}>
      <div
        role="slider"
        tabIndex={0}
        aria-label={labels.field}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(point.x * 100)}
        aria-valuetext={labels.fieldValue(Math.round(point.x * 100), Math.round(point.y * 100))}
        data-testid={`${testId}-field`}
        data-x={point.x.toFixed(2)}
        data-y={point.y.toFixed(2)}
        onKeyDown={fieldKeys}
        {...drag(fromField)}
        className="relative flex-1 cursor-crosshair touch-none rounded-control border border-line-strong focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
        style={{ background: freeFieldBackground(point.hue) }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35),0_1px_3px_rgb(0_0_0/0.3)]"
          style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%`, backgroundColor: color }}
        />
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={labels.hue}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={point.hue}
        data-testid={`${testId}-hue`}
        data-hue={point.hue}
        onKeyDown={hueKeys}
        {...drag(fromHue)}
        className="relative w-8 shrink-0 cursor-pointer touch-none rounded-control border border-line-strong focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
        style={{ background: HUE_STRIP }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 h-6 w-6 -translate-x-1/2 translate-y-1/2 rounded-full border-[3px] border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35),0_1px_3px_rgb(0_0_0/0.3)]"
          style={{ bottom: `${(point.hue / 359) * 100}%`, backgroundColor: `hsl(${point.hue} 100% 50%)` }}
        />
      </div>
    </div>
  );
}
