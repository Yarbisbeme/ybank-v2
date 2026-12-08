'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useProfile, useUpdateProfile } from '@/hooks/useCatalogs';
import { unhideGettingStarted } from '@/hooks/useGettingStarted';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useCardContinuityStore } from '@/store/useCardContinuityStore';
import { Button, YMark } from '@/components/atoms';
import {
  APP_TOUR_STEPS,
  FOCUS_STEPS,
  START_APP_TOUR_EVENT,
  START_FOCUS_EVENT,
  computeTourCardPlacement,
  padTourTargetRect,
  routePath,
  type FocusId,
  type TourRect,
  type TourStepDefinition,
} from './app-tour';

interface TourProfileShape {
  onboarding_completed?: boolean | null;
  tour_completed?: boolean | null;
}

const ROUTE_SETTLE_DELAY_MS = 220;
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function findVisibleTarget(selector: string): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>(selector);
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return node;
    }
  }
  return null;
}

/** A run the person started: the tour again (from Ajustes), or one focus ("Muéstrame"). */
interface ManualRun {
  steps: TourStepDefinition[];
  index: number;
  focus: boolean;
}

/**
 * Spotlight guide. The tour: three stops on Inicio, persisted via profiles.tour_completed. A focus:
 * one card on the exact control of a first step, possibly on another screen, with an optional
 * second way as a link (adding accounts → import them with Excel).
 */
export function AppTour() {
  const t = useTranslations('tour');
  const pathname = usePathname();
  const router = useRouter();
  const maskId = useId();
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  const { data: rawProfile } = useProfile();
  const { mutate: updateProfile } = useUpdateProfile();
  const profile = rawProfile as TourProfileShape | undefined;

  const [manual, setManual] = useState<ManualRun | null>(null);
  const [autoStep, setAutoStep] = useState(0);
  const [dismissedInSession, setDismissedInSession] = useState(false);
  const [isVisible, setIsVisible] = useState(false);
  const [isRouteSettling, setIsRouteSettling] = useState(false);

  const [viewport, setViewport] = useState({ width: 1280, height: 800 });
  const [targetRect, setTargetRect] = useState<TourRect | null>(null);
  const [cardHeight, setCardHeight] = useState(210);
  const cardRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  const isAutoActive =
    manual === null &&
    !dismissedInSession &&
    profile?.onboarding_completed === true &&
    profile?.tour_completed === false;

  const isOpen = manual !== null || isAutoActive;
  const overlayVisible = isOpen && isVisible;
  const steps = manual?.steps ?? APP_TOUR_STEPS;
  const isFocus = manual?.focus === true;
  const stepIndex = manual !== null ? manual.index : autoStep;
  const step = steps[stepIndex] ?? steps[0];
  const isLast = stepIndex === steps.length - 1;
  const stepPath = step.route ? routePath(step.route) : pathname;

  const finishTour = useCallback(
    () => {
      setIsVisible(false);
      setIsRouteSettling(false);
      setDismissedInSession(true);
      setManual(null);
      setAutoStep(0);
      setTargetRect(null);
      if (profile?.tour_completed === false) {
        updateProfile({ tour_completed: true });
      }
    },
    [profile?.tour_completed, updateProfile],
  );

  /** Goes to a step's screen (a query opens a settings tab) before measuring its target. */
  const visit = useCallback(
    (target: TourStepDefinition) => {
      if (!target.route) return;
      if (routePath(target.route) === pathname && !target.route.includes('?')) return;
      useCardContinuityStore.getState().clearOpening();
      useCardContinuityStore.getState().setFocused(null);
      setIsRouteSettling(true);
      router.push(target.route);
    },
    [pathname, router],
  );

  const openFocus = useCallback(
    (id: FocusId) => {
      const target = FOCUS_STEPS[id];
      visit(target);
      setTargetRect(null);
      setManual({ steps: [target], index: 0, focus: true });
    },
    [visit],
  );

  const goToStep = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= steps.length) {
        return;
      }
      visit(steps[nextIndex]);
      if (manual !== null) {
        setManual({ ...manual, index: nextIndex });
      } else {
        setAutoStep(nextIndex);
      }
    },
    [manual, steps, visit],
  );

  useEffect(() => {
    const handleStart = () => {
      unhideGettingStarted();
      visit(APP_TOUR_STEPS[0]);
      setManual({ steps: APP_TOUR_STEPS, index: 0, focus: false });
    };
    const handleFocus = (event: Event) => openFocus((event as CustomEvent<FocusId>).detail);

    window.addEventListener(START_APP_TOUR_EVENT, handleStart);
    window.addEventListener(START_FOCUS_EVENT, handleFocus);
    return () => {
      window.removeEventListener(START_APP_TOUR_EVENT, handleStart);
      window.removeEventListener(START_FOCUS_EVENT, handleFocus);
    };
  }, [openFocus, visit]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      cardRef.current?.focus({ preventScroll: true });
    } else if (!isOpen && wasOpenRef.current) {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const frame = window.requestAnimationFrame(() => setIsVisible(true));
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        const container = cardRef.current;
        if (!container) {
          return;
        }
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);
        if (focusables.length === 0) {
          event.preventDefault();
          container.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || !container.contains(active) || active === container || active === first) {
            event.preventDefault();
            last.focus({ preventScroll: true });
          }
        } else if (!active || !container.contains(active) || active === last) {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finishTour();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (isLast) {
          finishTour();
        } else {
          goToStep(stepIndex + 1);
        }
      } else if (event.key === 'ArrowLeft' && stepIndex > 0) {
        event.preventDefault();
        goToStep(stepIndex - 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [finishTour, goToStep, isLast, isOpen, stepIndex]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    let rafId = 0;
    let settleTimerId = 0;
    let attempts = 0;
    let scrolledTarget: HTMLElement | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const measure = () => {
      const vp = {
        width: window.innerWidth,
        height: window.innerHeight,
      };
      setViewport(vp);

      if (cardRef.current) {
        const measuredHeight = cardRef.current.getBoundingClientRect().height;
        if (measuredHeight > 0) {
          setCardHeight(Math.round(measuredHeight));
        }
      }

      if (pathname !== stepPath) {
        return;
      }

      const targetEl = findVisibleTarget(step.target);
      if (!targetEl) {
        if (attempts < 45) {
          attempts += 1;
          rafId = window.requestAnimationFrame(measure);
        } else {
          setTargetRect(null);
          setIsRouteSettling(false);
        }
        return;
      }

      if (scrolledTarget !== targetEl) {
        scrolledTarget = targetEl;
        targetEl.scrollIntoView({
          block: 'nearest',
          behavior: reduceMotion ? 'auto' : 'smooth',
        });
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver?.disconnect();
          resizeObserver = new ResizeObserver(measure);
          resizeObserver.observe(targetEl);
          if (cardRef.current) {
            resizeObserver.observe(cardRef.current);
          }
        }
      }

      setTargetRect(padTourTargetRect(targetEl.getBoundingClientRect(), vp));

      if (isRouteSettling && settleTimerId === 0) {
        settleTimerId = window.setTimeout(
          () => {
            settleTimerId = 0;
            const settledEl = findVisibleTarget(step.target);
            if (settledEl) {
              setTargetRect(
                padTourTargetRect(settledEl.getBoundingClientRect(), {
                  width: window.innerWidth,
                  height: window.innerHeight,
                }),
              );
            }
            setIsRouteSettling(false);
          },
          reduceMotion ? 0 : ROUTE_SETTLE_DELAY_MS,
        );
      }
    };

    rafId = window.requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (settleTimerId !== 0) {
        window.clearTimeout(settleTimerId);
      }
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      resizeObserver?.disconnect();
    };
  }, [isOpen, isRouteSettling, pathname, reduceMotion, stepPath, step.target]);

  if (!isOpen) {
    return null;
  }

  const placement = computeTourCardPlacement(targetRect, viewport, cardHeight);

  return (
    <div
      className={cn(
        'fixed inset-0 z-modal transition-opacity ease-out',
        reduceMotion ? 'duration-0' : 'duration-300',
        overlayVisible ? 'opacity-100' : 'opacity-0',
      )}
    >
      <svg
        aria-hidden="true"
        className="fixed inset-0 h-full w-full pointer-events-none"
      >
        <defs>
          <mask id={maskId}>
            <rect width="100%" height="100%" fill="white" />
            {targetRect && !isRouteSettling ? (
              <rect
                x={targetRect.left}
                y={targetRect.top}
                width={targetRect.width}
                height={targetRect.height}
                rx={10}
                fill="black"
              />
            ) : null}
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          fillOpacity={0.28}
          mask={`url(#${maskId})`}
          className={cn(
            'fill-black transition-opacity ease-out',
            reduceMotion ? 'duration-0' : 'duration-200',
          )}
        />
      </svg>

      {targetRect ? (
        <div
          aria-hidden="true"
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
          }}
          className={cn(
            'fixed pointer-events-none rounded-panel border-2 border-action ease-out',
            reduceMotion
              ? 'duration-0'
              : isRouteSettling
                ? 'transition-opacity duration-200'
                : 'transition-[top,left,width,height,opacity] duration-300',
            isRouteSettling ? 'opacity-0' : 'opacity-100',
          )}
        />
      ) : null}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={t(`steps.${step.id}.title`)}
        tabIndex={-1}
        style={{
          top: placement.top,
          left: placement.left,
          width: placement.width,
        }}
        className={cn(
          'fixed rounded-panel border border-line-strong bg-surface-raised p-5 shadow-overlay flex flex-col gap-4 outline-none ease-out',
          reduceMotion
            ? 'duration-0'
            : isRouteSettling
              ? 'transition-[opacity,transform] duration-200'
              : 'transition-[top,left,opacity,transform] duration-300',
          isRouteSettling
            ? 'opacity-0 translate-y-1 pointer-events-none'
            : 'opacity-100 translate-y-0',
        )}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <YMark size={16} tone="action" />
            {isFocus ? null : (
            <>
            <span className="label text-ink-2 tabular-nums">
              {t('step', { step: stepIndex + 1, total: steps.length })}
            </span>
            <div className="flex items-center gap-1" aria-hidden="true">
              {steps.map((item, idx) => (
                <span
                  key={item.id}
                  className={cn(
                    'h-1.5 rounded-chip transition-all duration-150',
                    idx === stepIndex
                      ? 'w-5 bg-action'
                      : idx < stepIndex
                        ? 'w-2.5 bg-ink'
                        : 'w-2.5 bg-surface-sunk',
                  )}
                />
              ))}
            </div>
            </>
            )}
          </div>

          <button
            type="button"
            onClick={() => finishTour()}
            className="label text-ink-2 hover:text-ink transition-colors cursor-pointer rounded-chip px-1 py-0.5 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            {isFocus ? t('close') : t('skip')}
          </button>
        </div>

        <div>
          <h2 className="title-s text-ink">{t(`steps.${step.id}.title`)}</h2>
          <p className="small text-ink-2 mt-1">{t(`steps.${step.id}.description`)}</p>
          {step.secondary ? (
            <button
              type="button"
              data-testid="tour-secondary"
              onClick={() => openFocus(step.secondary!)}
              className="small mt-2 text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer rounded-chip text-left focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {t(`secondary.${step.secondary}`)}
            </button>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          {stepIndex > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<ArrowLeft size={14} strokeWidth={2} />}
              onClick={() => goToStep(stepIndex - 1)}
            >
              {t('previous')}
            </Button>
          ) : (
            <span />
          )}

          <Button
            variant="primary"
            size="sm"
            leftIcon={isLast && !isFocus ? <CheckCircle2 size={14} strokeWidth={2} /> : undefined}
            rightIcon={isLast ? undefined : <ArrowRight size={14} strokeWidth={2} />}
            onClick={() => {
              if (isLast) {
                finishTour();
              } else {
                goToStep(stepIndex + 1);
              }
            }}
          >
            {isFocus ? t('gotIt') : isLast ? t('start') : t('next')}
          </Button>
        </div>
      </div>
    </div>
  );
}
