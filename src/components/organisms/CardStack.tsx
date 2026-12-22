'use client';

import { useEffect, useState, useRef, type CSSProperties } from 'react';
import { useTranslations } from 'next-intl';
import { CreditCard, Plus, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Account } from '@/types';
import { Button } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';
import { YCard } from './YCard';
import { LiquidCard } from './LiquidCard';
import { SharedCard } from './SharedCard';
import type { CreditFace } from '@/lib/credit-card';
import type { LiquidMaterial } from '@/lib/card-liquid';
import {
  STACK_DOT_WINDOW,
  computeCardFrame,
  computeLiveDragOffset,
  isStackDrag,
  stackDotScale,
  stackDotWindow,
  stackGestureAxis,
} from './card-stack';
import {
  getAccountCardStyle,
  hexToWash,
  mapDbPatternToCardShape,
} from './y-card';

export interface CardStackProps {
  accounts: Account[];
  activeAccountId?: string | null;
  onSelectAccount: (account: Account) => void;
  onCardClick?: (account: Account) => void;
  favoriteAccountId?: string | null;
  onToggleFavorite?: (accountId: string) => void;
  /** Phones leave the favourite star out (Inicio); see YCard's favoriteFromMd. */
  favoriteFromMd?: boolean;
  onAddAccount?: () => void;
  cardWidth?: number;
  bare?: boolean;
  className?: string;
  /**
   * Account whose active card takes part in the screen-to-screen card transition
   * (see SharedCard). Only the visible stack may set it: names must be unique.
   */
  sharedAccountId?: string | null;
  /** Credit cards: what each face shows (credit_card_summary), by account id. */
  creditFaces?: Map<string, CreditFace>;
  /** A line for the foot of a card with no number (cash), by account id. */
  footnotes?: Map<string, string>;
  /** Show prev/next arrow buttons below the stack. Default true (used on /accounts). */
  showArrows?: boolean;
  /** The account just created: its card fills with its colour as it appears. */
  born?: { accountId: string; material: LiquidMaterial } | null;
  /** The account just archived: its card empties in place before it leaves (audit M12). */
  draining?: { accountId: string; material: LiquidMaterial } | null;
}

/** Height of the stage for a card width; a loading stack reserves the same. */
export function cardStackStageHeight(cardWidth: number): number {
  return Math.round(cardWidth / 1.586) + 48;
}

/**
 * Authentic YBank 2.0 CardStack wallet carousel:
 * The active card sits at 100% in front.
 * Neighbor cards tuck in behind, straight, with 84% scale and a shade overlay.
 * Drag/swipe horizontally or use chevron buttons / arrow keys to switch cards.
 */
export function CardStack({
  accounts,
  activeAccountId,
  onSelectAccount,
  onCardClick,
  favoriteAccountId,
  onToggleFavorite,
  favoriteFromMd = false,
  onAddAccount,
  cardWidth = 290,
  bare = false,
  className,
  sharedAccountId = null,
  creditFaces,
  footnotes,
  showArrows = true,
  born = null,
  draining = null,
}: CardStackProps) {
  const initialIndex = Math.max(
    0,
    accounts.findIndex((acc) => acc.id === activeAccountId),
  );
  const [internalIndex, setInternalIndex] = useState(initialIndex);
  const [drag, setDrag] = useState<{ startX: number; deltaX: number } | null>(
    null,
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const t = useTranslations('cards');
  const didDragRef = useRef(false);
  const capturedPointerIdRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canSwipe = accounts.length > 1;

  // A swipe of the cards must not also scroll the page. touch-action: pan-y still lets the
  // vertical part of a sideways swipe move the page a little and leave it gliding (a fling). Phones
  // spend the next tap anywhere (the bottom bar, the card) on stopping that glide: Chrome on Android
  // suppresses the tap that cancels a fling, and Safari on iPhone does the same, so it had to be
  // repeated. Once a touch is plainly sideways, its moves are kept from
  // scrolling. touchmove must be non-passive for that, so it is added here and not through React.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !canSwipe) return;
    let start: { x: number; y: number } | null = null;
    let axis: 'x' | 'y' | null = null;
    const onTouchStart = (event: TouchEvent) => {
      axis = null;
      start = event.touches.length === 1
        ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
        : null;
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!start || event.touches.length !== 1) return;
      if (axis === null) {
        const touch = event.touches[0];
        axis = stackGestureAxis(touch.clientX - start.x, touch.clientY - start.y);
      }
      if (axis === 'x' && event.cancelable) event.preventDefault();
    };
    const onTouchEnd = () => {
      start = null;
      axis = null;
    };
    stage.addEventListener('touchstart', onTouchStart, { passive: true });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd, { passive: true });
    stage.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      stage.removeEventListener('touchstart', onTouchStart);
      stage.removeEventListener('touchmove', onTouchMove);
      stage.removeEventListener('touchend', onTouchEnd);
      stage.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [canSwipe]);

  if (accounts.length === 0) {
    return (
      <div
        className={cn(
          'rounded-panel border border-line bg-surface p-4',
          className,
        )}
      >
        <EmptyState
          icon={<CreditCard size={24} strokeWidth={2} />}
          title={t('emptyTitle')}
          description={t('emptyBody')}
          action={
            onAddAccount ? (
              <Button
                variant="primary"
                leftIcon={<Plus size={16} strokeWidth={2} />}
                onClick={onAddAccount}
              >
                {t('addAccount')}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  const controlledIndex = activeAccountId
    ? accounts.findIndex((acc) => acc.id === activeAccountId)
    : -1;
  const safeIndex =
    controlledIndex >= 0
      ? controlledIndex
      : Math.max(0, Math.min(accounts.length - 1, internalIndex));
  const activeAccount = accounts[safeIndex];
  const dots = stackDotWindow(accounts.length, safeIndex);
  const windowed = accounts.length > STACK_DOT_WINDOW;
  const activeColor =
    activeAccount?.color || activeAccount?.institution?.brand_color_primary;

  const goTo = (index: number) => {
    const clamped = Math.max(0, Math.min(accounts.length - 1, index));
    setInternalIndex(clamped);
    if (accounts[clamped]) {
      onSelectAccount(accounts[clamped]);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      goTo(safeIndex + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      goTo(safeIndex - 1);
    }
  };

  const liveOffset = computeLiveDragOffset(
    drag?.deltaX ?? 0,
    cardWidth,
    safeIndex,
    accounts.length,
  );

  const content = (
    <div
      ref={containerRef}
      role="region"
      aria-roledescription={t('carousel')}
      aria-label={t('yourCards')}
      data-testid="card-stack"
      data-active-account={accounts[safeIndex]?.id}
      onKeyDown={handleKeyDown}
      className={cn('y2 y2-stack w-full', className)}
    >
      <div
        ref={stageRef}
        data-testid="card-stack-stage"
        className={cn(
          'stage',
          drag && 'dragging',
          // Past the tap allowance it is a swipe, not a press (no card sink).
          drag && isStackDrag(drag.deltaX) && 'moved',
        )}
        style={{ height: `${cardStackStageHeight(cardWidth)}px` }}
        onPointerDown={(e) => {
          if (accounts.length <= 1) return;
          didDragRef.current = false;
          capturedPointerIdRef.current = null;
          setDrag({ startX: e.clientX, deltaX: 0 });
        }}
        onPointerMove={(e) => {
          if (!drag) return;
          const deltaX = e.clientX - drag.startX;
          // Within the allowance the press stays a tap, so the card under it still opens.
          if (isStackDrag(deltaX)) {
            didDragRef.current = true;
            if (capturedPointerIdRef.current === null) {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              capturedPointerIdRef.current = e.pointerId;
            }
          }
          setDrag({ startX: drag.startX, deltaX });
        }}
        onPointerUp={(e) => {
          if (capturedPointerIdRef.current !== null) {
            e.currentTarget.releasePointerCapture?.(capturedPointerIdRef.current);
            capturedPointerIdRef.current = null;
          }
          if (drag) {
            const delta = drag.deltaX;
            const wasDrag = didDragRef.current;
            setDrag(null);
            if (delta < -cardWidth * 0.18) {
              goTo(safeIndex + 1);
            } else if (delta > cardWidth * 0.18) {
              goTo(safeIndex - 1);
            } else if (!wasDrag) {
              const slot = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-card-index]');
              const idx = slot ? Number(slot.dataset.cardIndex) : -1;
              if (idx >= 0 && idx !== safeIndex) {
                goTo(idx);
              }
            }
          }
        }}
        onPointerCancel={(e) => {
          if (capturedPointerIdRef.current !== null) {
            e.currentTarget.releasePointerCapture?.(capturedPointerIdRef.current);
            capturedPointerIdRef.current = null;
          }
          setDrag(null);
        }}
      >
        {accounts.map((acc, k) => {
          const frame = computeCardFrame(k, safeIndex, liveOffset, cardWidth);
          const isActive = k === safeIndex;
          const card = (
            <YCard
              name={acc.name}
              balance={acc.current_balance}
              creditLimit={acc.credit_limit}
              creditFace={creditFaces?.get(acc.id) ?? null}
              currency={acc.currency}
              accountType={acc.type}
              bankName={acc.institution?.name}
              bankLogoUrl={acc.institution?.logo_url}
              last4={acc.last_4_digits}
              footnote={footnotes?.get(acc.id) ?? null}
              color={acc.color || acc.institution?.brand_color_primary}
              {...getAccountCardStyle(acc)}
              shape={mapDbPatternToCardShape(
                acc.custom_pattern || acc.institution?.card_pattern,
                acc.type,
              )}
              active={false}
              tucked={!isActive}
              tilt={isActive}
              inspectable={isActive}
              isFavorite={favoriteAccountId === acc.id}
              onToggleFavorite={
                isActive && onToggleFavorite ? () => onToggleFavorite(acc.id) : undefined
              }
              favoriteFromMd={favoriteFromMd}
              onClick={
                isActive && onCardClick
                  ? () => {
                      if (!didDragRef.current) {
                        onCardClick(acc);
                      }
                    }
                  : undefined
              }
            />
          );

          return (
            <div
              key={acc.id}
              data-testid="card-stack-slot"
              data-card-index={k}
              data-card-account={acc.id}
              data-draining={draining?.accountId === acc.id || undefined}
              className="slot"
              aria-hidden={!isActive}
              style={{
                width: `${cardWidth}px`,
                marginLeft: `${-cardWidth / 2}px`,
                transform: `translateX(${frame.x.toFixed(1)}px) scale(${frame.scale.toFixed(3)}) rotate(${frame.rot.toFixed(2)}deg)`,
                zIndex: frame.zIndex,
                opacity: frame.opacity,
              }}
            >
              <SharedCard
                accountId={isActive && acc.id === sharedAccountId ? acc.id : null}
              >
                {draining?.accountId === acc.id ? (
                  // Mounted full and asked to be empty: it drains from the brim, then stays grey.
                  <LiquidCard awake={false} fillOnMount material={draining.material}>
                    {card}
                  </LiquidCard>
                ) : born?.accountId === acc.id ? (
                  <LiquidCard awake fillOnMount material={born.material}>
                    {card}
                  </LiquidCard>
                ) : (
                  card
                )}
              </SharedCard>
              <span
                className="shade"
                style={{ opacity: frame.dim }}
              />
            </div>
          );
        })}
      </div>

      {accounts.length > 1 ? (
        <div className="foot">
          {showArrows ? (
            <button
              type="button"
              data-testid="card-stack-previous"
              aria-label={t('previous')}
              disabled={safeIndex === 0}
              onClick={() => goTo(safeIndex - 1)}
            >
              <ChevronLeft size={16} strokeWidth={2} />
            </button>
          ) : null}
          <div
            role={!showArrows ? 'tablist' : undefined}
            data-testid="card-stack-dots"
            data-total={accounts.length}
            data-window-start={dots.start}
            data-window-end={dots.end}
            className={cn('segs', !showArrows && 'tabs', windowed && 'windowed')}
            aria-label={t('position', { current: safeIndex + 1, total: accounts.length })}
          >
            {/* Every dot is drawn; past STACK_DOT_WINDOW the strip clips to a window and this track
                slides under it, so dots glide in and out instead of popping. */}
            <div
              role="presentation"
              className="segs-track"
              style={{ '--dot-start': dots.start } as CSSProperties}
            >
              {accounts.map((acc, k) => {
                const scale = stackDotScale(k, dots, accounts.length);
                const inWindow = scale > 0;
                const dot = (
                  <span
                    className={k === safeIndex ? 'on' : ''}
                    style={{ '--dot-scale': scale } as CSSProperties}
                  />
                );
                return showArrows ? (
                  <span
                    key={acc.id}
                    data-testid="card-stack-seg"
                    data-account-id={acc.id}
                    data-in-window={inWindow}
                    data-scale={scale}
                    className="seg"
                    aria-hidden
                  >
                    {dot}
                  </span>
                ) : (
                  <button
                    key={acc.id}
                    type="button"
                    role="tab"
                    data-testid="card-stack-dot"
                    data-account-id={acc.id}
                    data-in-window={inWindow}
                    data-scale={scale}
                    aria-selected={k === safeIndex}
                    aria-label={acc.name}
                    inert={!inWindow}
                    onClick={() => goTo(k)}
                  >
                    {dot}
                  </button>
                );
              })}
            </div>
          </div>
          {showArrows ? (
            <button
              type="button"
              data-testid="card-stack-next"
              aria-label={t('next')}
              disabled={safeIndex === accounts.length - 1}
              onClick={() => goTo(safeIndex + 1)}
            >
              <ChevronRight size={16} strokeWidth={2} />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  if (bare) {
    return content;
  }

  return (
    <section
      aria-label={t('yourAccounts')}
      style={{ backgroundColor: hexToWash(activeColor ?? '', 0.12) }}
      className="rounded-panel border border-line p-4 sm:p-5 flex flex-col gap-4 transition-colors duration-250"
    >
      {content}
    </section>
  );
}
