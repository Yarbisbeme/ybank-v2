export interface TourStepDefinition {
  id: string;
  route: '/dashboard' | '/accounts' | '/transactions' | '/settings';
  target: string;
  title: string;
  description: string;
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

export const APP_TOUR_STEPS: TourStepDefinition[] = [
  {
    id: 'home-balance',
    route: '/dashboard',
    target: '[data-tour="hero-balance"]',
    title: 'Tu pulso en Inicio',
    description:
      'Aquí ves tu patrimonio total unificado en tu moneda principal, aunque tengas cuentas en DOP y USD.',
  },
  {
    id: 'new-move',
    route: '/dashboard',
    target: '[data-tour="new-transaction"]',
    title: 'Registra tu primer movimiento',
    description:
      'Todo empieza aquí: anota ingresos, gastos o traspasos en segundos y tus saldos se actualizan solos.',
  },
  {
    id: 'accounts-stage',
    route: '/accounts',
    target: '[data-tour="accounts-stage"]',
    title: 'Tus tarjetas y cuentas',
    description:
      'Desliza entre tarjetas, tócala para editarla o agrega nuevas. En el móvil, mantén presionada una tarjeta para inspeccionarla.',
  },
  {
    id: 'transactions-ledger',
    route: '/transactions',
    target: '[data-tour="transactions-ledger"]',
    title: 'Historial y suma rápida',
    description:
      'Busca por comercio, filtra por categoría o fechas, y toca el icono de varios movimientos para sumarlos sin calculadora.',
  },
  {
    id: 'settings-studio',
    route: '/settings',
    target: '[data-tour="settings-hero"]',
    title: 'Hazlo tuyo',
    description:
      'Elige tu tarjeta favorita para darle color a tu espacio, cambia entre tema claro u oscuro y fija tu meta mensual.',
  },
];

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

/** Triggers the interactive multi-screen tour from anywhere in the shell. */
export function startAppTour(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(START_APP_TOUR_EVENT));
  }
}
