'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useProfile, useUpdateProfile } from '@/hooks/useCatalogs';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { Button } from '@/components/atoms';
import {
  APP_TOUR_STEPS,
  START_APP_TOUR_EVENT,
  computeTourCardPlacement,
  type TourRect,
} from './app-tour';

interface TourProfileShape {
  onboarding_completed?: boolean | null;
  tour_completed?: boolean | null;
}

const TARGET_PADDING_PX = 8;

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

function padRect(rect: DOMRect, viewport: { width: number; height: number }): TourRect {
  const left = Math.max(8, Math.round(rect.left - TARGET_PADDING_PX));
  const top = Math.max(8, Math.round(rect.top - TARGET_PADDING_PX));
  const right = Math.min(
    viewport.width - 8,
    Math.round(rect.right + TARGET_PADDING_PX),
  );
  const bottom = Math.min(
    viewport.height - 8,
    Math.round(rect.bottom + TARGET_PADDING_PX),
  );
  return {
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

/** Interactive 5-step multi-screen spotlight tour persisted via profiles.tour_completed. */
export function AppTour() {
  const pathname = usePathname();
  const router = useRouter();
  const maskId = useId();
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  const { data: rawProfile } = useProfile();
  const { mutate: updateProfile } = useUpdateProfile();
  const profile = rawProfile as TourProfileShape | undefined;

  const [manualStep, setManualStep] = useState<number | null>(null);
  const [autoStep, setAutoStep] = useState(0);
  const [dismissedInSession, setDismissedInSession] = useState(false);

  const [viewport, setViewport] = useState({ width: 1280, height: 800 });
  const [targetRect, setTargetRect] = useState<TourRect | null>(null);
  const [cardHeight, setCardHeight] = useState(210);
  const cardRef = useRef<HTMLDivElement>(null);

  const isAutoActive =
    manualStep === null &&
    !dismissedInSession &&
    profile?.onboarding_completed === true &&
    profile?.tour_completed === false;

  const isOpen = manualStep !== null || isAutoActive;
  const stepIndex = manualStep !== null ? manualStep : autoStep;
  const step = APP_TOUR_STEPS[stepIndex] ?? APP_TOUR_STEPS[0];
  const isLast = stepIndex === APP_TOUR_STEPS.length - 1;

  const finishTour = useCallback(
    (returnHome: boolean) => {
      setDismissedInSession(true);
      setManualStep(null);
      setAutoStep(0);
      setTargetRect(null);
      if (profile?.tour_completed === false) {
        updateProfile({ tour_completed: true });
      }
      if (returnHome && pathname === '/settings') {
        router.push('/dashboard');
      }
    },
    [pathname, profile?.tour_completed, router, updateProfile],
  );

  const goToStep = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= APP_TOUR_STEPS.length) {
        return;
      }
      const nextStep = APP_TOUR_STEPS[nextIndex];
      if (nextStep.route !== pathname) {
        router.push(nextStep.route);
      }
      if (manualStep !== null) {
        setManualStep(nextIndex);
      } else {
        setAutoStep(nextIndex);
      }
    },
    [manualStep, pathname, router],
  );

  useEffect(() => {
    const handleStart = () => {
      const firstRoute = APP_TOUR_STEPS[0].route;
      if (pathname !== firstRoute) {
        router.push(firstRoute);
      }
      setManualStep(0);
    };

    window.addEventListener(START_APP_TOUR_EVENT, handleStart);
    return () => window.removeEventListener(START_APP_TOUR_EVENT, handleStart);
  }, [pathname, router]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finishTour(false);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (isLast) {
          finishTour(true);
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

      if (pathname !== step.route) {
        setTargetRect(null);
        return;
      }

      const targetEl = findVisibleTarget(step.target);
      if (!targetEl) {
        setTargetRect(null);
        if (attempts < 45) {
          attempts += 1;
          rafId = window.requestAnimationFrame(measure);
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

      setTargetRect(padRect(targetEl.getBoundingClientRect(), vp));
    };

    rafId = window.requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      resizeObserver?.disconnect();
    };
  }, [isOpen, pathname, reduceMotion, step.route, step.target]);

  if (!isOpen) {
    return null;
  }

  const placement = computeTourCardPlacement(targetRect, viewport, cardHeight);

  return (
    <div className="fixed inset-0 z-modal">
      <svg
        aria-hidden="true"
        className="fixed inset-0 h-full w-full pointer-events-none"
      >
        <defs>
          <mask id={maskId}>
            <rect width="100%" height="100%" fill="white" />
            {targetRect ? (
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
          fillOpacity={0.5}
          mask={`url(#${maskId})`}
          className="fill-black"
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
          className="fixed pointer-events-none rounded-panel border-2 border-action transition-[top,left,width,height] duration-150"
        />
      ) : null}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={step.title}
        style={{
          top: placement.top,
          left: placement.left,
          width: placement.width,
        }}
        className="fixed rounded-panel border border-line-strong bg-surface p-5 shadow-overlay flex flex-col gap-4 transition-[top,left] duration-150"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="label text-ink-2 tabular-nums">
              Paso {stepIndex + 1} de {APP_TOUR_STEPS.length}
            </span>
            <div className="flex items-center gap-1" aria-hidden="true">
              {APP_TOUR_STEPS.map((item, idx) => (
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
          </div>

          <button
            type="button"
            onClick={() => finishTour(false)}
            className="label text-ink-2 hover:text-ink transition-colors cursor-pointer rounded-chip px-1 py-0.5 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            Saltar
          </button>
        </div>

        <div>
          <h2 className="title-s text-ink">{step.title}</h2>
          <p className="small text-ink-2 mt-1">{step.description}</p>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          {stepIndex > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<ArrowLeft size={14} strokeWidth={2} />}
              onClick={() => goToStep(stepIndex - 1)}
            >
              Anterior
            </Button>
          ) : (
            <span />
          )}

          <Button
            variant="primary"
            size="sm"
            leftIcon={isLast ? <CheckCircle2 size={14} strokeWidth={2} /> : undefined}
            rightIcon={isLast ? undefined : <ArrowRight size={14} strokeWidth={2} />}
            onClick={() => {
              if (isLast) {
                finishTour(true);
              } else {
                goToStep(stepIndex + 1);
              }
            }}
          >
            {isLast ? 'Empezar' : 'Siguiente'}
          </Button>
        </div>
      </div>
    </div>
  );
}
