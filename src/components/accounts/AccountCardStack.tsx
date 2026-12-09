'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { computeCardFrame, computeLiveDragOffset } from '@/components/organisms/card-stack';

export interface AccountCardSlot {
  id: string;
  /** Accessible name of the tab ("Tarjeta de débito terminada en 7777"). */
  label: string;
  card: ReactNode;
}

export interface AccountCardStackProps {
  slots: AccountCardSlot[];
  activeIndex: number;
  onSelect: (index: number) => void;
  label: string;
}

/**
 * The account and its debit card in the editor (doc tarjetas-de-debito, fase 2): the CardStack slots
 * (card-stack.ts: the neighbour 0.34 of the width aside, at 84 %, turned 4°, shaded), only the cards
 * (no arrows, dots or text, owner's decision). A tablist: arrow keys, a tap on the card behind, or a
 * swipe change the card, and the fields below follow.
 */
export function AccountCardStack({ slots, activeIndex, onSelect, label }: AccountCardStackProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState(0);
  const [drag, setDrag] = useState<{ startX: number; deltaX: number } | null>(null);
  const movedRef = useRef(false);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setStageWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Room for the card behind to show on both sides.
  const cardWidth = Math.max(200, Math.min(330, stageWidth - 40));
  const liveOffset = computeLiveDragOffset(drag?.deltaX ?? 0, cardWidth, activeIndex, slots.length);
  const select = (index: number) => onSelect(Math.max(0, Math.min(slots.length - 1, index)));

  return (
    <div
      role="tablist"
      aria-label={label}
      tabIndex={0}
      data-testid="account-card-stack"
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          select(activeIndex + 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          select(activeIndex - 1);
        }
      }}
      className="y2 y2-stack w-full rounded-tile focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
    >
      <div
        ref={stageRef}
        className={cn('stage', drag && 'dragging', drag && Math.abs(drag.deltaX) > 6 && 'moved')}
        style={{ height: `${Math.round(cardWidth / 1.586) + 20}px` }}
        onPointerDown={(e) => {
          movedRef.current = false;
          setDrag({ startX: e.clientX, deltaX: 0 });
        }}
        onPointerMove={(e) => {
          if (!drag) return;
          const deltaX = e.clientX - drag.startX;
          if (Math.abs(deltaX) > 6 && !movedRef.current) {
            movedRef.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }
          setDrag({ startX: drag.startX, deltaX });
        }}
        onPointerUp={(e) => {
          if (!drag) return;
          const delta = drag.deltaX;
          setDrag(null);
          if (delta < -cardWidth * 0.18) select(activeIndex + 1);
          else if (delta > cardWidth * 0.18) select(activeIndex - 1);
          else if (!movedRef.current) {
            const slot = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-card-index]');
            const index = slot ? Number(slot.dataset.cardIndex) : -1;
            if (index >= 0 && index !== activeIndex) select(index);
          }
        }}
        onPointerCancel={() => setDrag(null)}
      >
        {slots.map((slot, k) => {
          const frame = computeCardFrame(k, activeIndex, liveOffset, cardWidth);
          const active = k === activeIndex;
          return (
            <div
              key={slot.id}
              role="tab"
              aria-selected={active}
              aria-label={slot.label}
              tabIndex={-1}
              data-card-index={k}
              data-testid={`account-card-slot-${slot.id}`}
              className="slot"
              style={{
                width: `${cardWidth}px`,
                marginLeft: `${-cardWidth / 2}px`,
                transform: `translateX(${frame.x.toFixed(1)}px) scale(${frame.scale.toFixed(3)}) rotate(${frame.rot.toFixed(2)}deg)`,
                zIndex: frame.zIndex,
              }}
            >
              {slot.card}
              <span className="shade" style={{ opacity: frame.dim }} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
