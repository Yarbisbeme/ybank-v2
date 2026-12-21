'use client';

import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, IconButton } from '@/components/atoms';
import {
  SHEET_DRAG_SLOP_PX,
  SHEET_MOTION_MS,
  sheetBackdropShare,
  sheetDragCloses,
  sheetDragOffset,
} from './sheet-motion';
import { useKeyboardRoom } from './sheet-keyboard';

export type SheetSize = 'sm' | 'md' | 'lg';
export type SheetSide = 'center' | 'right' | 'bottom';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  /** Beside the close button, e.g. the Buzón's «1 de 3». */
  headerAside?: React.ReactNode;
  'aria-label'?: string;
  size?: SheetSize;
  side?: SheetSide;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
  footer?: React.ReactNode;
  bodyClassName?: string;
  className?: string;
  /** The panel's own surface, e.g. tinted with the colour of the person's card. */
  panelStyle?: React.CSSProperties;
  /**
   * Phones: the sheet takes the screen's height (or all the room above the keyboard) whatever its
   * content, for a search whose results come and go under the field.
   */
  fillOnPhones?: boolean;
}

const SIZE_CLASSES: Record<SheetSize, string> = {
  sm: 'md:max-w-md',
  md: 'md:max-w-lg',
  lg: 'md:max-w-2xl',
};

/**
 * Lets a parent that unmounts its sheets on close (ModalProvider) keep them mounted for the sink:
 * a sheet inside is open only while both its own `open` and this say so.
 */
const SheetPresenceContext = createContext(true);

export function SheetPresence({ open, children }: { open: boolean; children: React.ReactNode }) {
  return <SheetPresenceContext.Provider value={open}>{children}</SheetPresenceContext.Provider>;
}

/**
 * For a parent that unmounts its sheet when closed: keeps it drawn while it sinks away.
 * `session` changes on every fresh open, as a key, so each open still starts from its defaults.
 */
export function useSheetLinger(open: boolean): { present: boolean; session: number } {
  const [state, setState] = useState({ present: open, wasOpen: open, session: open ? 1 : 0 });
  if (open !== state.wasOpen) {
    setState({
      present: open || state.present,
      wasOpen: open,
      session: open && !state.present ? state.session + 1 : state.session,
    });
  }
  useEffect(() => {
    if (open || !state.present) return;
    const timer = window.setTimeout(
      () => setState((current) => (current.wasOpen ? current : { ...current, present: false })),
      SHEET_MOTION_MS + 50,
    );
    return () => window.clearTimeout(timer);
  }, [open, state.present]);
  return { present: state.present, session: state.session };
}

/** Open sheets, oldest first: the last one is on top and owns the keyboard. */
const openSheets: symbol[] = [];
/** Who wants to hear when the first sheet opens or the last one closes (useAnySheetOpen). */
const sheetListeners = new Set<() => void>();
const tellSheetListeners = () => sheetListeners.forEach((listener) => listener());

/** Whether any sheet is open now: a notice waits for none (audit M13: never over a half-filled form). */
export function useAnySheetOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      sheetListeners.add(listener);
      return () => sheetListeners.delete(listener);
    },
    () => openSheets.length > 0,
    () => false,
  );
}
/** Body overflow before the first sheet locked scrolling; restored only when the last sheet closes. */
let savedBodyOverflow: string | null = null;

/** Sheets sinking right now, each with a way to finish at once. */
const leavingSheets = new Map<symbol, () => void>();
/** The sheet that opened last and when, to tell a hand-over from a sheet that closes on its own. */
let lastOpened: { at: number; container: HTMLElement } | null = null;
/** The last open sheet its parent took away at once (a receipt that turns into its form), and when. */
let lastGone: { at: number; container: HTMLElement } | null = null;
/** One sheet closing and another opening in the same moment (the Buzón and a movement's form). */
const HANDOVER_MS = 50;

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

type Phase = 'closed' | 'entering' | 'open' | 'leaving';

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isPhoneWidth() {
  return typeof window !== 'undefined' && window.matchMedia('(width < 48rem)').matches;
}

function resetPlacement(container: HTMLElement, panel: HTMLElement | null, backdrop: HTMLElement | null) {
  container.style.visibility = '';
  delete container.dataset.backdrop;
  delete container.dataset.dragged;
  if (panel) {
    panel.style.transition = '';
    panel.style.transform = '';
  }
  if (backdrop) {
    backdrop.style.transition = '';
    backdrop.style.opacity = '';
  }
}

interface DragState {
  pointerId: number;
  startY: number;
  dy: number;
  lastY: number;
  lastAt: number;
  speed: number;
  active: boolean;
}

/**
 * Single YBank 2.0 overlay surface for dialogs, forms, and confirmations.
 * Supports Escape dismissal, focus trapping, and focus restoration. It rises when opened and sinks
 * when closed, with its backdrop; on phones it follows the finger down from its handle or title
 * and closes when let go low enough. When one sheet hands over to another (the Buzón and a
 * movement's form), only the new one moves and the backdrop stays still.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  headerAside,
  'aria-label': ariaLabel,
  size = 'md',
  side = 'center',
  initialFocusRef,
  children,
  footer,
  bodyClassName,
  className,
  panelStyle,
  fillOnPhones = false,
}: SheetProps) {
  const tc = useTranslations('common');
  const titleId = useId();
  const descriptionId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const presence = useContext(SheetPresenceContext);
  const isOpen = open && presence;

  const [phase, setPhase] = useState<Phase>(isOpen ? 'entering' : 'closed');
  if (isOpen && (phase === 'closed' || phase === 'leaving')) {
    setPhase('entering');
  } else if (!isOpen && (phase === 'entering' || phase === 'open')) {
    setPhase('leaving');
  }

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Taken away while showing: the sheet that takes its place keeps the backdrop where it is.
  const showingRef = useRef(false);
  useLayoutEffect(() => {
    showingRef.current = phase === 'entering' || phase === 'open';
  }, [phase]);
  useLayoutEffect(() => {
    const container = containerRef.current;
    return () => {
      if (showingRef.current && container) lastGone = { at: performance.now(), container };
    };
  }, []);

  // Rising: a sheet that opens while another sinks takes over from it (the backdrop stays put).
  useLayoutEffect(() => {
    if (phase !== 'entering') return;
    const container = containerRef.current;
    if (container) {
      // Reopened while it was still sinking: back to a clean panel first.
      resetPlacement(container, panelRef.current, backdropRef.current);
      const replacesGone = lastGone !== null && lastGone.container !== container &&
        performance.now() - lastGone.at < HANDOVER_MS;
      if (leavingSheets.size > 0 || replacesGone) {
        for (const finish of [...leavingSheets.values()]) finish();
        container.dataset.backdrop = 'still';
      }
      lastOpened = { at: performance.now(), container };
    }
    const timer = window.setTimeout(() => setPhase('open'), prefersReducedMotion() ? 0 : SHEET_MOTION_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // Sinking: from where the finger left it, or from its place. A sheet that gives way to one that
  // just opened goes at once instead.
  useLayoutEffect(() => {
    if (phase !== 'leaving') return;
    const token = Symbol('leaving');
    const container = containerRef.current;
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    const finish = () => {
      leavingSheets.delete(token);
      if (container) container.style.visibility = 'hidden';
      window.setTimeout(() => setPhase((current) => (current === 'leaving' ? 'closed' : current)), 0);
    };
    const handover = lastOpened !== null && lastOpened.container !== container &&
      performance.now() - lastOpened.at < HANDOVER_MS;
    if (handover && lastOpened) {
      lastOpened.container.dataset.backdrop = 'still';
      finish();
      return;
    }
    if (panel && container?.dataset.dragged === 'true' && !prefersReducedMotion()) {
      const easing = `${SHEET_MOTION_MS}ms var(--ease-standard)`;
      panel.style.transition = `transform ${easing}`;
      panel.style.transform = 'translateY(100%)';
      if (backdrop) {
        backdrop.style.transition = `opacity ${easing}`;
        backdrop.style.opacity = '0';
      }
    }
    leavingSheets.set(token, finish);
    const timer = window.setTimeout(finish, prefersReducedMotion() ? 0 : SHEET_MOTION_MS);
    return () => {
      window.clearTimeout(timer);
      leavingSheets.delete(token);
    };
  }, [phase]);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') {
      return;
    }

    const previousFocus = document.activeElement as HTMLElement | null;

    const focusTarget =
      initialFocusRef?.current ??
      panelRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ??
      panelRef.current;
    focusTarget?.focus({ preventScroll: true });

    return () => {
      previousFocus?.focus({ preventScroll: true });
    };
  }, [isOpen, initialFocusRef]);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') {
      return;
    }

    // A sheet can open over another (the bank email over the Buzón): only the top one answers
    // Escape and traps Tab, so Escape closes one sheet at a time and focus stays in the top one.
    const token = Symbol('sheet');
    if (openSheets.length === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openSheets.push(token);
    tellSheetListeners();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (openSheets[openSheets.length - 1] !== token) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !panelRef.current) {
        return;
      }

      const focusables = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (event.shiftKey && (active === first || !panelRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const at = openSheets.indexOf(token);
      if (at !== -1) openSheets.splice(at, 1);
      tellSheetListeners();
      if (openSheets.length === 0) {
        document.body.style.overflow = savedBodyOverflow ?? '';
        savedBodyOverflow = null;
      }
    };
  }, [isOpen]);

  /** Puts the panel and backdrop where a drag of dy px leaves them, or back in place for null. */
  const placeForDrag = (dy: number | null, animate: boolean) => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    const container = containerRef.current;
    if (!panel || !container) return;
    const easing = `${SHEET_MOTION_MS}ms var(--ease-standard)`;
    panel.style.transition = animate ? `transform ${easing}` : 'none';
    if (backdrop) backdrop.style.transition = animate ? `opacity ${easing}` : 'none';
    if (dy === null) {
      panel.style.transform = '';
      delete container.dataset.dragged;
      if (backdrop) backdrop.style.opacity = '';
      return;
    }
    container.dataset.dragged = 'true';
    panel.style.transform = `translateY(${sheetDragOffset(dy)}px)`;
    if (backdrop) backdrop.style.opacity = String(sheetBackdropShare(dy, panel.offsetHeight));
  };

  const handleDragStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (phase === 'leaving' || event.button !== 0 || !event.isPrimary || !isPhoneWidth()) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      dy: 0,
      lastY: event.clientY,
      lastAt: event.timeStamp,
      speed: 0,
      active: false,
    };
  };

  const handleDragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dy = event.clientY - drag.startY;
    if (!drag.active) {
      if (Math.abs(dy) < SHEET_DRAG_SLOP_PX) return;
      drag.active = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const elapsed = event.timeStamp - drag.lastAt;
    if (elapsed > 0) drag.speed = (event.clientY - drag.lastY) / elapsed;
    drag.lastY = event.clientY;
    drag.lastAt = event.timeStamp;
    drag.dy = dy;
    placeForDrag(dy, false);
  };

  const handleDragEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.pointerId !== event.pointerId || !drag.active) return;
    // The finger lifted off a button in the title: that was a drag, not a press.
    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);
    const height = panelRef.current?.offsetHeight ?? 0;
    if (event.type === 'pointerup' && sheetDragCloses(drag.dy, drag.speed, height)) {
      onCloseRef.current();
      // A sheet whose owner kept it open (still saving) goes back up.
      window.setTimeout(() => {
        const container = containerRef.current;
        if (container?.dataset.dragged === 'true' && container.dataset.phase !== 'leaving') {
          placeForDrag(null, true);
        }
      }, 0);
      return;
    }
    placeForDrag(null, !prefersReducedMotion());
  };

  // The keyboard lays over the page (Android Chrome, iOS Safari): the sheet rises above it and
  // fits the room left, so the field you type in stays in view (owner's capture, 2026-12-21).
  const keyboard = useKeyboardRoom(phase !== 'closed');

  if (phase === 'closed' || typeof document === 'undefined') {
    return null;
  }

  const leaving = phase === 'leaving';

  const containerClasses =
    side === 'right'
      ? 'items-end md:items-stretch justify-end'
      : side === 'bottom'
        ? 'items-end justify-center'
        : 'items-end md:items-center justify-center md:p-4';

  const panelClasses =
    side === 'right'
      ? 'w-full h-auto max-h-[88dvh] md:h-full md:max-h-none md:max-w-lg rounded-t-sheet md:rounded-none md:border-l'
      : side === 'bottom'
        ? 'w-full max-h-[90vh] rounded-t-sheet md:rounded-panel md:mb-4'
        : 'w-full max-h-[92vh] rounded-t-sheet md:rounded-panel';

  const closeButton = (
    <IconButton
      variant="ghost"
      size="sm"
      aria-label={tc('close')}
      onClick={onClose}
    >
      <X size={18} strokeWidth={2} />
    </IconButton>
  );

  return createPortal(
    <div
      ref={containerRef}
      data-phase={phase}
      data-side={side}
      data-keyboard={keyboard.inset > 0 ? 'true' : undefined}
      style={keyboard.inset > 0 ? { paddingBottom: keyboard.inset } : undefined}
      aria-hidden={leaving || undefined}
      inert={leaving}
      className={cn(
        'y2-sheet fixed inset-0 z-modal flex',
        leaving && 'pointer-events-none',
        containerClasses,
      )}
    >
      <div
        ref={backdropRef}
        aria-hidden="true"
        onClick={onClose}
        className="y2-sheet-backdrop fixed inset-0 bg-black/50"
      />

      <div
        ref={panelRef}
        role={leaving ? undefined : 'dialog'}
        aria-modal={leaving ? undefined : true}
        aria-labelledby={title ? titleId : undefined}
        aria-label={!title ? ariaLabel : undefined}
        aria-describedby={description ? descriptionId : undefined}
        data-motion={phase}
        data-testid="sheet-panel"
        tabIndex={-1}
        style={
          keyboard.room !== null
            ? {
                ...panelStyle,
                maxHeight: keyboard.room - 16,
                ...(fillOnPhones ? { height: keyboard.room - 16 } : {}),
              }
            : panelStyle
        }
        className={cn(
          'y2-sheet-panel relative z-modal flex flex-col border border-line-strong bg-surface-raised text-ink shadow-overlay overflow-hidden focus:outline-none',
          panelClasses,
          side !== 'right' && SIZE_CLASSES[size],
          fillOnPhones && 'max-md:h-[88dvh]',
          className,
        )}
      >
        {/* Phones: the handle and the title are where the sheet is taken to pull it down. */}
        <div
          data-testid="sheet-grip"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          onClickCapture={(event) => {
            if (!suppressClickRef.current) return;
            event.preventDefault();
            event.stopPropagation();
          }}
          className="shrink-0 max-md:touch-none max-md:select-none"
        >
          <div className="flex justify-center pt-2.5 pb-1 md:hidden" aria-hidden="true">
            <div className="h-1 w-10 rounded-chip bg-line-strong" />
          </div>

          {(title || description) ? (
            <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
              <div className="min-w-0">
                {title ? (
                  <h2 id={titleId} className="title text-ink">
                    {title}
                  </h2>
                ) : null}
                {description ? (
                  <p id={descriptionId} data-testid="sheet-description" className="small text-ink-2 mt-1">
                    {description}
                  </p>
                ) : null}
              </div>
              {headerAside ? <div className="ml-auto shrink-0">{headerAside}</div> : null}

              {closeButton}
            </div>
          ) : (
            <div className="flex justify-end px-4 pt-3">
              {closeButton}
            </div>
          )}
        </div>

        <div className={cn('flex-1 overflow-y-auto px-5 py-4', bodyClassName)}>{children}</div>

        {footer ? (
          <div className="flex items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3.5 shrink-0">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  loading?: boolean;
}

/** Accessible confirmation dialog replacing native window.confirm(). */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone = 'primary',
  loading = false,
}: ConfirmDialogProps) {
  const tc = useTranslations('common');
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" disabled={loading} onClick={onClose}>
            {cancelLabel ?? tc('cancel')}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel ?? tc('confirm')}
          </Button>
        </>
      }
    >
      <p className="body text-ink-2">{description}</p>
    </Sheet>
  );
}
