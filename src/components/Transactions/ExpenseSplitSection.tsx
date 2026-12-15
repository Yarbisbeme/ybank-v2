'use client';

import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { BaseItem } from '@/types';
import { Button, COLLAPSE_MS, EXPAND_MS, Money, type CurrencyCode } from '@/components/atoms';
import { SplitRow, type SearchSelectOption } from '@/components/molecules';
import { sumParts } from '@/lib/schedules';
import { cn } from '@/lib/utils';

export interface ExpenseSplitSectionProps {
  items: BaseItem[];
  setItems: React.Dispatch<React.SetStateAction<BaseItem[]>>;
  categoryOptions: SearchSelectOption[];
  currency?: CurrencyCode;
}

const idOf = (item: BaseItem, index: number) => item._id ?? item.id ?? String(index);

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The receipt's items (approved scenarios «Regla con desglose»): each with its concept, category
 * and amount. The total is their sum, here and in the amount above; nothing is typed twice. An
 * item added opens its space and one removed closes it, so nothing below jumps.
 */
export default function ExpenseSplitSection({
  items,
  setItems,
  categoryOptions,
  currency = 'DOP',
}: ExpenseSplitSectionProps) {
  const t = useTranslations('movementForm.splitSection');
  const tm = useTranslations('movements');
  const total = sumParts(items.map((item) => item.unit_price));
  // Items the person added (open their space) and removed (close it before they go).
  const [entering, setEntering] = useState<Set<string>>(() => new Set());
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const timers = useRef<number[]>([]);
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((id) => window.clearTimeout(id));
  }, []);
  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };
  const without = (set: Set<string>, id: string) => {
    const next = new Set(set);
    next.delete(id);
    return next;
  };

  const addItem = () => {
    const id = crypto.randomUUID();
    setItems((prev) => [...prev, { _id: id, name: '', unit_price: '', quantity: 1, category_id: '' }]);
    if (reducedMotion()) return;
    setEntering((prev) => new Set(prev).add(id));
    later(() => setEntering((prev) => without(prev, id)), EXPAND_MS);
  };

  const shown = items.filter((item, index) => !leaving.has(idOf(item, index)));
  const removeItem = (targetId: string) => {
    if (shown.length <= 1) return;
    const drop = () => setItems((prev) => prev.filter((item, idx) => idOf(item, idx) !== targetId));
    if (reducedMotion()) return drop();
    setLeaving((prev) => new Set(prev).add(targetId));
    later(() => {
      drop();
      setLeaving((prev) => without(prev, targetId));
    }, COLLAPSE_MS);
  };

  const updateItem = (
    targetId: string,
    patch: Partial<{ name: string; categoryId: string; amount: string }>,
  ) => {
    setItems((prev) =>
      prev.map((item, idx) => {
        if (idOf(item, idx) !== targetId) {
          return item;
        }
        return {
          ...item,
          ...(patch.name !== undefined && { name: patch.name }),
          ...(patch.categoryId !== undefined && { category_id: patch.categoryId }),
          ...(patch.amount !== undefined && { unit_price: patch.amount }),
        };
      }),
    );
  };

  // Each visible item's place, for its test id (an item closing has none).
  const positions = new Map(shown.map((item) => [idOf(item, items.indexOf(item)), shown.indexOf(item)]));

  return (
    <div data-testid="form-split" className="flex flex-col gap-3 border-t border-line pt-4">
      <div className="flex items-center justify-between gap-2">
        <span className="label text-ink-2">{t('title')}</span>
        <span className="small text-ink-2 tabular-nums" data-testid="form-split-count" data-count={shown.length}>
          {tm('items', { count: shown.length })}
        </span>
      </div>

      <div>
        {items.map((item, index) => {
          const itemId = idOf(item, index);
          const isLeaving = leaving.has(itemId);
          const isEntering = entering.has(itemId);
          const position = positions.get(itemId);
          return (
            <div
              key={itemId}
              data-motion={isLeaving ? 'collapse' : isEntering ? 'enter' : 'none'}
              aria-hidden={isLeaving || undefined}
              inert={isLeaving || undefined}
              className={cn(isEntering && 'y2-row-expand', isLeaving && 'y2-row-collapse')}
            >
              <div>
                <SplitRow
                  testId={position === undefined ? undefined : `form-split-item-${position}`}
                  item={{
                    id: itemId,
                    name: item.name ?? '',
                    categoryId: item.category_id ?? '',
                    amount: item.unit_price !== undefined ? String(item.unit_price) : '',
                  }}
                  categoryOptions={categoryOptions}
                  currency={currency}
                  canRemove={shown.length > 1}
                  onChange={(patch) => updateItem(itemId, patch)}
                  onRemove={() => removeItem(itemId)}
                  onAmountEnter={index === items.length - 1 ? addItem : undefined}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
        <Button
          variant="secondary"
          size="sm"
          data-testid="form-split-add"
          leftIcon={<Plus size={14} strokeWidth={2} />}
          onClick={addItem}
        >
          {t('addItem')}
        </Button>

        <p className="flex items-baseline gap-2 small text-ink-2" data-testid="form-split-total" data-total={total.toFixed(2)}>
          <span>{t('totalHint')}</span>
          <Money value={total} currency={currency} size="small" tone="default" />
        </p>
      </div>
    </div>
  );
}
