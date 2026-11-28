'use client';

import { useEffect, useRef, useState } from 'react';
import { CreditCard, Plus, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Account } from '@/types';
import { Button } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';
import { YCard } from './YCard';
import { SharedCard } from './SharedCard';
import {
  classifyStackGesture,
  computeCardFrame,
  computeLiveDragOffset,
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
  onAddAccount?: () => void;
  cardWidth?: number;
  bare?: boolean;
  className?: string;
  /**
   * Account whose active card takes part in the screen-to-screen card transition
   * (see SharedCard). Only the visible stack may set it: names must be unique.
   */
  sharedAccountId?: string | null;
}

/**
 * Authentic YBank 2.0 CardStack wallet carousel:
 * The active card sits at 100% in front.
 * Neighbor cards tuck in behind with 84% scale, 4deg rotation, and shade overlay.
 * Drag/swipe horizontally or use chevron buttons / arrow keys to switch cards.
 */
export function CardStack({
  accounts,
  activeAccountId,
  onSelectAccount,
  onCardClick,
  favoriteAccountId,
  onToggleFavorite,
  onAddAccount,
  cardWidth = 290,
  bare = false,
  className,
  sharedAccountId = null,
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
  const pointerRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    deltaX: number;
    dragging: boolean;
  } | null>(null);
  const didDragRef = useRef(false);
  const capturedPointerIdRef = useRef<number | null>(null);
  const resetDragTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (resetDragTimerRef.current !== null) {
        window.clearTimeout(resetDragTimerRef.current);
      }
    };
  }, []);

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
          title="Aún no tienes cuentas"
          description="Agrega tu primera cuenta o tarjeta para ver tu balance aquí."
          action={
            onAddAccount ? (
              <Button
                variant="primary"
                leftIcon={<Plus size={16} strokeWidth={2} />}
                onClick={onAddAccount}
              >
                Agregar cuenta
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

  const finishDrag = (target: HTMLDivElement, shouldCommit: boolean) => {
    const active = pointerRef.current;
    if (capturedPointerIdRef.current !== null) {
      if (target.hasPointerCapture?.(capturedPointerIdRef.current) !== false) {
        try {
          target.releasePointerCapture?.(capturedPointerIdRef.current);
        } catch {
          // Capture may already be released by the browser on cancel/lostcapture.
        }
      }
      capturedPointerIdRef.current = null;
    }
    pointerRef.current = null;

    const delta = active?.deltaX ?? drag?.deltaX ?? 0;
    const wasDragging = Boolean(active?.dragging || drag);
    if (drag) {
      setDrag(null);
    }

    if (shouldCommit && wasDragging) {
      if (delta < -cardWidth * 0.18) {
        goTo(safeIndex + 1);
      } else if (delta > cardWidth * 0.18) {
        goTo(safeIndex - 1);
      }
    }

    if (didDragRef.current) {
      if (resetDragTimerRef.current !== null) {
        window.clearTimeout(resetDragTimerRef.current);
      }
      resetDragTimerRef.current = window.setTimeout(() => {
        didDragRef.current = false;
        resetDragTimerRef.current = null;
      }, 0);
    }
  };

  const stageHeight = Math.round(cardWidth / 1.586) + 48;
  const liveOffset = computeLiveDragOffset(
    drag?.deltaX ?? 0,
    cardWidth,
    safeIndex,
    accounts.length,
  );

  const content = (
    <div
      ref={containerRef}
      tabIndex={0}
      role="region"
      aria-roledescription="carrusel"
      aria-label="Tus tarjetas"
      onKeyDown={handleKeyDown}
      className={cn('y2 y2-stack w-full focus-visible:outline-none', className)}
    >
      <div
        className={cn(
          'stage',
          drag && 'dragging',
          // Past the tap threshold it is a swipe, not a press (no card sink).
          drag && 'moved',
        )}
        style={{ height: `${stageHeight}px` }}
        onPointerDown={(e) => {
          if (accounts.length <= 1 || !e.isPrimary) return;
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest('button:not(.y2-card-hit)')) return;
          if (resetDragTimerRef.current !== null) {
            window.clearTimeout(resetDragTimerRef.current);
            resetDragTimerRef.current = null;
          }
          didDragRef.current = false;
          capturedPointerIdRef.current = null;
          pointerRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            deltaX: 0,
            dragging: false,
          };
        }}
        onPointerMove={(e) => {
          const active = pointerRef.current;
          if (!active || e.pointerId !== active.pointerId) return;
          const deltaX = e.clientX - active.startX;
          const deltaY = e.clientY - active.startY;
          if (!active.dragging) {
            const gesture = classifyStackGesture(deltaX, deltaY);
            if (gesture === 'pending') return;
            if (gesture === 'scroll') {
              pointerRef.current = null;
              return;
            }
            active.dragging = true;
            didDragRef.current = true;
            if (capturedPointerIdRef.current === null) {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              capturedPointerIdRef.current = e.pointerId;
            }
          }
          active.deltaX = deltaX;
          setDrag({ startX: active.startX, deltaX });
        }}
        onPointerUp={(e) => {
          if (pointerRef.current?.pointerId === e.pointerId) {
            finishDrag(e.currentTarget, true);
          }
        }}
        onPointerCancel={(e) => {
          if (pointerRef.current?.pointerId === e.pointerId) {
            finishDrag(e.currentTarget, false);
          }
        }}
        onLostPointerCapture={(e) => {
          if (
            capturedPointerIdRef.current === e.pointerId ||
            pointerRef.current?.pointerId === e.pointerId
          ) {
            finishDrag(e.currentTarget, false);
          }
        }}
      >
        {accounts.map((acc, k) => {
          const frame = computeCardFrame(k, safeIndex, liveOffset, cardWidth);
          const isActive = k === safeIndex;

          return (
            <div
              key={acc.id}
              className="slot"
              aria-hidden={!isActive}
              style={{
                width: `${cardWidth}px`,
                marginLeft: `${-cardWidth / 2}px`,
                transform: `translateX(${frame.x.toFixed(1)}px) scale(${frame.scale.toFixed(3)}) rotate(${frame.rot.toFixed(2)}deg)`,
                zIndex: frame.zIndex,
                opacity: frame.opacity,
              }}
              onClick={() => {
                if (!isActive && !didDragRef.current) {
                  goTo(k);
                }
              }}
            >
              <SharedCard
                accountId={isActive && acc.id === sharedAccountId ? acc.id : null}
              >
              <YCard
                name={acc.name}
                balance={acc.current_balance}
                creditLimit={acc.credit_limit}
                currency={acc.currency}
                accountType={acc.type}
                bankName={acc.institution?.name}
                bankLogoUrl={acc.institution?.logo_url}
                last4={acc.last_4_digits}
                color={acc.color || acc.institution?.brand_color_primary}
                {...getAccountCardStyle(acc)}
                shape={mapDbPatternToCardShape(
                  acc.custom_pattern || acc.institution?.card_pattern,
                )}
                active={false}
                tilt={isActive}
                inspectable={isActive}
                isFavorite={favoriteAccountId === acc.id}
                onToggleFavorite={
                  onToggleFavorite ? () => onToggleFavorite(acc.id) : undefined
                }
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
          <button
            type="button"
            aria-label="Tarjeta anterior"
            disabled={safeIndex === 0}
            onClick={() => goTo(safeIndex - 1)}
          >
            <ChevronLeft size={16} strokeWidth={2} />
          </button>
          <div
            className="segs"
            aria-label={`Tarjeta ${safeIndex + 1} de ${accounts.length}`}
          >
            {accounts.map((acc, k) => (
              <span key={acc.id} className={k === safeIndex ? 'on' : ''} />
            ))}
          </div>
          <button
            type="button"
            aria-label="Tarjeta siguiente"
            disabled={safeIndex === accounts.length - 1}
            onClick={() => goTo(safeIndex + 1)}
          >
            <ChevronRight size={16} strokeWidth={2} />
          </button>
        </div>
      ) : null}
    </div>
  );

  if (bare) {
    return content;
  }

  return (
    <section
      aria-label="Tus cuentas"
      style={{ backgroundColor: hexToWash(activeColor ?? '', 0.12) }}
      className="rounded-panel border border-line p-4 sm:p-5 flex flex-col gap-4 transition-colors duration-250"
    >
      {content}
    </section>
  );
}
