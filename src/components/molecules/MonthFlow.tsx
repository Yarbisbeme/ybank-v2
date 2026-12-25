'use client';

import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TOUCH_AREA } from '@/components/atoms';
import { detectSwipeAxis } from '@/lib/review-queue';
import { barTravel, monthViews, type MonthCompareShape, type MonthFlowShape, type MonthView } from '@/lib/month-flow';

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const TRAVEL_MS = 460;
const GROW_MS = 420;
const GROW_DELAY_MS = 140;
const SHRINK_MS = 300;

const boxOf = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width };
};

export interface MonthFlowCompare {
  shape: MonthCompareShape;
  /** Short month names ("dic", "nov"), next to their bars. */
  currentMonth: string;
  previousMonth: string;
  current: ReactNode;
  previous: ReactNode;
  /** The comparison in words, for screen readers. */
  label: string;
}

export interface MonthFlowProps {
  /** Test ids start with it: `${testId}-flow`, `${testId}-compare`, `${testId}-view-flow`… */
  testId: string;
  /** "Entró", left; null when it cannot be added up (no rate). */
  inFigure: ReactNode | null;
  /** "Salió", right. */
  outFigure: ReactNode;
  /** A line about the figures (only one currency added up), under the views. */
  note?: ReactNode;
  flow: MonthFlowShape | null;
  flowLabel: string;
  compare: MonthFlowCompare | null;
  labels: { carousel: string; flow: string; compare: string };
}

const SWIPE_MIN = 40;

/**
 * The month (owner picked option A of the mockup on 2026-12-25). One bar is what came in: green
 * what is still there, ink at the right end what went out, right under "Salió". A swipe, a tap on
 * the bar or the dots switch to this month's spending next to the whole of last month.
 * The switch ("la barra crece", picked the same day): the ink piece that is "Salió" travels and
 * grows into this month's bar while the green shrinks away and last month grows in under it; back
 * the other way on the return. Nothing moves when the page opens, and with reduced motion the
 * views just swap.
 */
export function MonthFlow({ testId, inFigure, outFigure, note, flow, flowLabel, compare, labels }: MonthFlowProps) {
  const views = monthViews(inFigure !== null, compare !== null);
  const [picked, setPicked] = useState<MonthView>(views[0] ?? 'flow');
  const active: MonthView = views.includes(picked) ? picked : (views[0] ?? 'flow');
  const start = useRef<{ x: number; y: number } | null>(null);
  // A swipe that ends on a figure must not also press it (in Cuentas a figure filters movements).
  const swiped = useRef(false);
  const carousel = views.length > 1;
  const keptRef = useRef<HTMLDivElement>(null);
  const overRef = useRef<HTMLDivElement>(null);
  const outRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLSpanElement>(null);
  const previousRef = useRef<HTMLSpanElement>(null);
  const shown = useRef<MonthView>(active);

  // Runs only when the person switched: the first render has no view to come from.
  useLayoutEffect(() => {
    const from = shown.current;
    shown.current = active;
    if (from === active || !carousel) return;
    if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const toCompare = active === 'compare';
    const start = toCompare ? outRef.current : currentRef.current;
    const end = toCompare ? currentRef.current : outRef.current;
    if (start && end && typeof end.animate === 'function') {
      const travel = barTravel(boxOf(start), boxOf(end));
      if (travel) {
        end.animate(
          [{ transform: `translate(${travel.x}px, ${travel.y}px) scaleX(${travel.scaleX})` }, { transform: 'none' }],
          { duration: TRAVEL_MS, easing: EASE },
        );
      }
    }
    const grow = toCompare ? [previousRef.current] : [keptRef.current, overRef.current];
    const shrink = toCompare ? [keptRef.current, overRef.current] : [previousRef.current];
    for (const el of grow) {
      el?.animate?.([{ transform: 'scaleX(0)' }, { transform: 'none' }], {
        duration: GROW_MS,
        delay: GROW_DELAY_MS,
        easing: EASE,
        fill: 'backwards',
      });
    }
    // No fill: the view hides before this ends, so the bar is whole again when it comes back.
    for (const el of shrink) {
      el?.animate?.([{ transform: 'none' }, { transform: 'scaleX(0)' }], { duration: SHRINK_MS, easing: EASE });
    }
  }, [active, carousel]);

  const figures = (
    // "Entró" first, at the left: the money comes in, then goes out. "Salió" sits right above the
    // ink end of the bar that stands for it.
    // When both don't fit on one line, "Salió" goes under "Entró", still at the right, never off
    // the screen.
    <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
      {inFigure}
      <div className={cn('flex min-w-0', inFigure !== null && 'ml-auto justify-end text-right')}>{outFigure}</div>
    </div>
  );

  const flowBar = flow ? (
    <div
      role="img"
      aria-label={flowLabel}
      data-testid={`${testId}-flow`}
      data-kept={flow.keptPct}
      data-out={flow.outPct}
      data-over={flow.overPct}
      data-overspent={flow.overspent ? 'true' : 'false'}
      className="flex h-2.5 w-full gap-0.5"
    >
      {flow.overPct > 0 ? (
        <div
          ref={overRef}
          data-testid={`${testId}-flow-over`}
          className="h-full origin-left rounded-chip bg-pending"
          style={{ width: `${flow.overPct}%` }}
        />
      ) : null}
      {flow.keptPct > 0 ? (
        <div
          ref={keptRef}
          data-testid={`${testId}-flow-kept`}
          className="h-full origin-left rounded-chip bg-credit"
          style={{ width: `${flow.keptPct}%` }}
        />
      ) : null}
      {flow.outPct > 0 ? (
        <div
          ref={outRef}
          data-testid={`${testId}-flow-out`}
          data-month-bar="moves"
          className="h-full flex-1 origin-left rounded-chip bg-ink"
        />
      ) : null}
    </div>
  ) : null;

  const compareBars = compare ? (
    <div
      role="img"
      aria-label={compare.label}
      data-testid={`${testId}-compare`}
      data-current={compare.shape.currentPct}
      data-previous={compare.shape.previousPct}
      className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2.5"
    >
      <span data-month-fade className="caption text-ink-2">{compare.currentMonth}</span>
      <span className="flex items-center gap-2 min-w-0">
        <span className="flex-1 min-w-0">
          <span
            ref={currentRef}
            data-testid={`${testId}-compare-current`}
            data-month-bar="moves"
            className="block h-2.5 origin-left rounded-chip bg-ink"
            style={{ width: `${compare.shape.currentPct}%` }}
          />
        </span>
        <span data-month-fade className="amount text-ink whitespace-nowrap">{compare.current}</span>
      </span>
      <span data-month-fade className="caption text-ink-2">{compare.previousMonth}</span>
      <span className="flex items-center gap-2 min-w-0">
        <span className="flex-1 min-w-0">
          <span
            ref={previousRef}
            data-testid={`${testId}-compare-previous`}
            className="block h-2.5 origin-left rounded-chip bg-ink-3"
            style={{ width: `${compare.shape.previousPct}%` }}
          />
        </span>
        <span data-month-fade className="amount text-ink-2 whitespace-nowrap">{compare.previous}</span>
      </span>
    </div>
  ) : null;

  // Without what came in there is only one view: "Salió", the line under it and the comparison.
  if (inFigure === null) {
    return (
      <div className="flex flex-col gap-3">
        {figures}
        {note}
        {compareBars}
      </div>
    );
  }

  if (!carousel) {
    return (
      <div className="flex flex-col gap-3">
        {figures}
        {flowBar}
        {note}
      </div>
    );
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    start.current = { x: e.clientX, y: e.clientY };
    swiped.current = false;
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const from = start.current;
    start.current = null;
    if (!from) return;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    const axis = detectSwipeAxis(dx, dy);
    swiped.current = axis === 'horizontal';
    if (axis === 'horizontal' && Math.abs(dx) >= SWIPE_MIN) {
      setPicked(dx < 0 ? 'compare' : 'flow');
      return;
    }
    // A tap on the bars switches too; a tap on a figure is the figure's (Cuentas filters by it).
    if (axis === null && !(e.target as HTMLElement).closest('button, a')) {
      setPicked(active === 'flow' ? 'compare' : 'flow');
    }
  };

  const view = (name: MonthView, content: ReactNode) => (
    <div
      key={name}
      data-testid={`${testId}-${name}-view`}
      data-view={name}
      data-active={active === name ? 'true' : 'false'}
      aria-hidden={active === name ? undefined : true}
      inert={active !== name}
      className="y2-month-view flex flex-col justify-center gap-3"
    >
      {content}
    </div>
  );

  const dot = (name: MonthView, label: string) => (
    <button
      type="button"
      data-testid={`${testId}-view-${name}`}
      aria-label={label}
      aria-pressed={active === name}
      onClick={() => setPicked(name)}
      className={`${TOUCH_AREA} relative px-0.5 py-1.5 cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2`}
    >
      <span aria-hidden="true" />
    </button>
  );

  const arrow = (name: MonthView, label: string, icon: ReactNode) => (
    <button
      type="button"
      aria-label={label}
      disabled={active === name}
      onClick={() => setPicked(name)}
      className="hidden md:inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-2 hover:text-ink hover:bg-ink/4 disabled:opacity-40 disabled:cursor-default cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
    >
      {icon}
    </button>
  );

  return (
    <div className="flex flex-col gap-2">
      <div
        role="group"
        aria-roledescription="carrusel"
        aria-label={labels.carousel}
        data-testid={`${testId}-views`}
        data-active-view={active}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          start.current = null;
        }}
        onClickCapture={(e) => {
          if (!swiped.current) return;
          swiped.current = false;
          e.preventDefault();
          e.stopPropagation();
        }}
        className="grid touch-pan-y select-none"
      >
        {view(
          'flow',
          <>
            <div data-month-fade>{figures}</div>
            {flowBar}
          </>,
        )}
        {view('compare', compareBars)}
      </div>
      {note}
      <div className="y2-month-dots flex items-center justify-center gap-1">
        {arrow('flow', labels.flow, <ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />)}
        {dot('flow', labels.flow)}
        {dot('compare', labels.compare)}
        {arrow('compare', labels.compare, <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />)}
      </div>
    </div>
  );
}
