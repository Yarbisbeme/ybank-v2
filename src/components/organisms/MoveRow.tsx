'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn, getCategoryIcon } from '@/lib/utils';
import { IconButton, Money, type CurrencyCode } from '@/components/atoms';
import { resolveMovePresentation, type MoveRowData } from './move-row';

const LONG_PRESS_MS = 420;

export interface MoveRowProps {
  transaction: MoveRowData;
  activeAccountId?: string | null;
  currency?: CurrencyCode;
  selectable?: boolean;
  selectionActive?: boolean;
  selected?: boolean;
  showAccountName?: boolean;
  hideDateInSubtitle?: boolean;
  onToggleSelect?: () => void;
  onSelect?: () => void;
  className?: string;
}

/** Accessible transaction row with tabular money formatting, in-place selection, and split items. */
export function MoveRow({
  transaction,
  activeAccountId,
  currency,
  selectable = false,
  selectionActive = false,
  selected = false,
  showAccountName = false,
  hideDateInSubtitle = false,
  onToggleSelect,
  onSelect,
  className,
}: MoveRowProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const pressTimerRef = useRef<number | null>(null);
  const didLongPressRef = useRef(false);

  const presentation = resolveMovePresentation(transaction, activeAccountId, {
    showAccountName,
  });
  const rowCurrency = currency ?? presentation.displayCurrency;
  const hasSplitItems = presentation.items.length > 0;
  const canSelect = Boolean(onToggleSelect) || selectable;
  const showCheckbox = selectionActive || selected;

  const clearPressTimer = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  useEffect(() => clearPressTimer, []);

  const handleRowPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!onToggleSelect) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    clearPressTimer();
    didLongPressRef.current = false;
    pressTimerRef.current = window.setTimeout(() => {
      didLongPressRef.current = true;
      onToggleSelect();
    }, LONG_PRESS_MS);
  };

  const handleRowClick = () => {
    if (didLongPressRef.current) {
      didLongPressRef.current = false;
      return;
    }
    if (selectionActive && onToggleSelect) {
      onToggleSelect();
      return;
    }
    onSelect?.();
  };

  const subtitleText = hideDateInSubtitle
    ? presentation.itemCountLabel
      ? `${presentation.subtitle} — ${presentation.itemCountLabel}`
      : presentation.subtitle
    : presentation.itemCountLabel
      ? `${presentation.subtitle} · ${presentation.formattedDate} · ${presentation.itemCountLabel}`
      : `${presentation.subtitle} · ${presentation.formattedDate}`;

  const rowInteractive = Boolean(onSelect) || Boolean(selectionActive && onToggleSelect);

  return (
    <div
      className={cn(
        'border-b border-line last:border-b-0 transition-colors duration-150',
        selected && 'bg-action-wash',
        className,
      )}
    >
      <div className="group/row flex items-center gap-3 px-3 sm:px-4 py-3">
        {canSelect && onToggleSelect ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            aria-label={`Seleccionar ${transaction.description || 'movimiento'}`}
            onClick={onToggleSelect}
            className="group/check relative h-9 w-9 shrink-0 rounded-tile cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            <span
              aria-hidden="true"
              className={cn(
                'absolute inset-0 flex items-center justify-center rounded-tile bg-surface-sunk text-ink-2 transition-opacity duration-150',
                showCheckbox
                  ? 'opacity-0 pointer-events-none'
                  : '[@media(hover:hover)]:group-hover/row:opacity-0 group-focus-visible/check:opacity-0',
              )}
            >
              {getCategoryIcon(transaction.category?.icon)}
            </span>

            <span
              aria-hidden="true"
              className={cn(
                'absolute inset-0 flex items-center justify-center transition-opacity duration-150',
                showCheckbox
                  ? 'opacity-100'
                  : 'opacity-0 [@media(hover:hover)]:group-hover/row:opacity-100 group-focus-visible/check:opacity-100',
              )}
            >
              <span
                className={cn(
                  'flex h-4.5 w-4.5 items-center justify-center rounded-chip border transition-colors duration-150',
                  selected
                    ? 'border-action bg-action text-action-ink'
                    : 'border-line-strong bg-surface hover:border-action',
                )}
              >
                {selected ? <Check size={12} strokeWidth={2.5} /> : null}
              </span>
            </span>
          </button>
        ) : (
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-tile bg-surface-sunk text-ink-2"
          >
            {getCategoryIcon(transaction.category?.icon)}
          </span>
        )}

        <button
          type="button"
          onPointerDown={handleRowPointerDown}
          onPointerUp={clearPressTimer}
          onPointerLeave={clearPressTimer}
          onPointerCancel={clearPressTimer}
          onClick={handleRowClick}
          disabled={!rowInteractive}
          className={cn(
            // Rows span the full width: a lighter press than buttons (0.985 vs 0.97).
            'flex flex-1 min-w-0 items-center justify-between gap-3 rounded-control py-0.5 text-left transition-[opacity,scale] duration-150 motion-safe:enabled:active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 select-none',
            rowInteractive ? 'cursor-pointer hover:opacity-90' : 'cursor-default',
          )}
        >
          <div className="min-w-0">
            <p className="body-strong text-ink truncate">
              {transaction.description || 'Movimiento'}
            </p>
            <p className="small text-ink-2 truncate">{subtitleText}</p>
          </div>

          <Money
            value={presentation.displayAmount}
            currency={rowCurrency}
            size="amount"
            tone={presentation.tone}
            sign={presentation.sign}
            className="shrink-0"
          />
        </button>

        {hasSplitItems ? (
          <IconButton
            size="sm"
            variant="ghost"
            aria-label={isExpanded ? 'Ocultar desglose' : 'Ver desglose'}
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded((prev) => !prev)}
          >
            <ChevronDown
              size={16}
              strokeWidth={2}
              className={cn(
                'transition-transform duration-150',
                isExpanded && 'rotate-180',
              )}
            />
          </IconButton>
        ) : null}
      </div>

      {isExpanded && hasSplitItems ? (
        <div className="ml-12 mr-4 mb-3 border-l border-line pl-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="label text-ink-2">
              Desglose ({presentation.itemCountLabel})
            </span>
            {onSelect ? (
              <button
                type="button"
                onClick={onSelect}
                className="label text-action hover:underline cursor-pointer"
              >
                Editar
              </button>
            ) : null}
          </div>

          {presentation.items.map((item, idx) => (
            <div
              key={item.id ?? `${idx}`}
              className="flex items-baseline justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="small text-ink truncate">{item.name || 'Ítem'}</p>
                {item.category?.name ? (
                  <p className="nav text-ink-2 truncate">{item.category.name}</p>
                ) : null}
              </div>
              <Money
                value={item.unit_price ?? 0}
                currency={rowCurrency}
                size="small"
                tone="muted"
                className="shrink-0"
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
