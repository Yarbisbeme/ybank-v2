import type { GettingStartedStep } from '@/lib/getting-started';

/** Each id has its title and description in the catalog (tour.steps.<id>). */
export type TourStepId =
  | 'home-balance'
  | 'home-cards'
  | 'getting-started'
  | 'focus-accounts'
  | 'focus-import-accounts'
  | 'focus-emails'
  | 'focus-statement'
  | 'focus-move'
  | 'focus-style';

export type FocusId = GettingStartedStep | 'import-accounts';

export interface TourStepDefinition {
  id: TourStepId;
  /** Where the target lives (a query opens a settings tab); null = the screen the person is on. */
  route: string | null;
  target: string;
  /** A focus may offer a second way, as a link (adding accounts → importing them with Excel). */
  secondary?: 'import-accounts';
}

/** The path of a route, without its query (`/settings?tab=emails` → `/settings`). */
export function routePath(route: string): string {
  return route.split('?')[0];
}

export interface TourRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TourPlacement {
  top: number;
  left: number;
  width: number;
  centered: boolean;
}

export const START_APP_TOUR_EVENT = 'ybank:start-tour';
export const START_FOCUS_EVENT = 'ybank:start-focus';

/**
 * Three stops, all on Inicio (owner approved 2026-12-08): the total, the cards, and the
 * "Primeros pasos" list, which then teaches by doing instead of by reading.
 */
export const APP_TOUR_STEPS: TourStepDefinition[] = [
  { id: 'home-balance', route: '/dashboard', target: '[data-tour="hero-balance"]' },
  { id: 'home-cards', route: '/dashboard', target: '[data-tour="accounts-stage"]' },
  { id: 'getting-started', route: '/dashboard', target: '[data-tour="getting-started"]' },
];

/** "Muéstrame": a first step takes the person to the exact control, with one focus card. */
export const FOCUS_STEPS: Record<FocusId, TourStepDefinition> = {
  accounts: {
    id: 'focus-accounts',
    route: '/accounts',
    target: '[data-testid="accounts-new"]',
    secondary: 'import-accounts',
  },
  'import-accounts': {
    id: 'focus-import-accounts',
    route: '/settings?tab=import',
    target: '[data-tour="import-accounts-template"]',
  },
  emails: { id: 'focus-emails', route: '/settings?tab=emails', target: '[data-tour="bank-email-address"]' },
  statement: { id: 'focus-statement', route: '/accounts', target: '[data-testid="accounts-import-statement"]' },
  move: { id: 'focus-move', route: null, target: '[data-tour="new-transaction"]' },
  style: { id: 'focus-style', route: '/accounts', target: '[data-tour="accounts-stage"]' },
};

const VIEWPORT_MARGIN_PX = 16;
const TARGET_GAP_PX = 14;
const EDGE_MARGIN_PX = 3;
const COMPACT_TARGET_MAX_PX = 120;

export interface RawBoundingRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Expands a target bounding rect for the spotlight halo while keeping padding
 * symmetric around compact controls near viewport edges (e.g. mobile BottomNav +).
 */
export function padTourTargetRect(
  rect: RawBoundingRect,
  viewport: { width: number; height: number },
  padding = 10,
): TourRect {
  const availLeft = rect.left - EDGE_MARGIN_PX;
  const availRight = viewport.width - EDGE_MARGIN_PX - rect.right;
  const availTop = rect.top - EDGE_MARGIN_PX;
  const availBottom = viewport.height - EDGE_MARGIN_PX - rect.bottom;

  const isCompact =
    rect.width <= COMPACT_TARGET_MAX_PX && rect.height <= COMPACT_TARGET_MAX_PX;

  const padX = isCompact
    ? Math.max(0, Math.floor(Math.min(padding, availLeft, availRight, availTop, availBottom)))
    : Math.max(0, Math.floor(Math.min(padding, availLeft, availRight)));
  const padY = isCompact
    ? padX
    : Math.max(0, Math.floor(Math.min(padding, availTop, availBottom)));

  const left = Math.max(EDGE_MARGIN_PX, Math.round(rect.left - padX));
  const top = Math.max(EDGE_MARGIN_PX, Math.round(rect.top - padY));
  const right = Math.min(viewport.width - EDGE_MARGIN_PX, Math.round(rect.right + padX));
  const bottom = Math.min(viewport.height - EDGE_MARGIN_PX, Math.round(rect.bottom + padY));

  return {
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

/** Computes a clamped floating card position below, above, or centered over the target. */
export function computeTourCardPlacement(
  targetRect: TourRect | null,
  viewport: { width: number; height: number },
  cardHeight = 200,
): TourPlacement {
  const maxAvailableWidth = Math.max(240, viewport.width - VIEWPORT_MARGIN_PX * 2);
  const width = Math.min(360, maxAvailableWidth);
  const maxLeft = Math.max(
    VIEWPORT_MARGIN_PX,
    viewport.width - width - VIEWPORT_MARGIN_PX,
  );
  const maxTop = Math.max(
    VIEWPORT_MARGIN_PX,
    viewport.height - cardHeight - VIEWPORT_MARGIN_PX,
  );

  if (!targetRect) {
    return {
      top: Math.min(
        maxTop,
        Math.max(
          VIEWPORT_MARGIN_PX,
          Math.round((viewport.height - cardHeight) / 2),
        ),
      ),
      left: Math.round(
        Math.min(maxLeft, Math.max(VIEWPORT_MARGIN_PX, (viewport.width - width) / 2)),
      ),
      width,
      centered: true,
    };
  }

  const desiredLeft = targetRect.left + targetRect.width / 2 - width / 2;
  const left = Math.round(
    Math.min(maxLeft, Math.max(VIEWPORT_MARGIN_PX, desiredLeft)),
  );

  const targetBottom = targetRect.top + targetRect.height;
  const spaceBelow = viewport.height - targetBottom - VIEWPORT_MARGIN_PX;
  const spaceAbove = targetRect.top - VIEWPORT_MARGIN_PX;

  let top: number;
  let centered = false;

  if (spaceBelow >= cardHeight + TARGET_GAP_PX) {
    top = targetBottom + TARGET_GAP_PX;
  } else if (spaceAbove >= cardHeight + TARGET_GAP_PX) {
    top = targetRect.top - cardHeight - TARGET_GAP_PX;
  } else {
    top = Math.round((viewport.height - cardHeight) / 2);
    centered = true;
  }

  return {
    top: Math.round(Math.min(maxTop, Math.max(VIEWPORT_MARGIN_PX, top))),
    left,
    width,
    centered,
  };
}

/** Triggers the interactive tour from anywhere in the shell. */
export function startAppTour(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(START_APP_TOUR_EVENT));
  }
}

/** Takes the person to a first step's control and puts the focus on it ("Muéstrame"). */
export function startFocus(id: FocusId): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<FocusId>(START_FOCUS_EVENT, { detail: id }));
  }
}
