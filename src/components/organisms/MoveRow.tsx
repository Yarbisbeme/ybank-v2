'use client';

import { useState, type CSSProperties } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { Check, ChevronDown, Repeat } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconButton, Money, type CurrencyCode } from '@/components/atoms';
import { resolveMovePresentation, type MoveRowData } from './move-row';
import type { CardMarkPattern } from './card-mark';
import { MarkPattern } from './MarkPattern';

export interface MoveRowProps {
  transaction: MoveRowData;
  /** How the movement's card is painted (cardMarkStyle); null draws a neutral mark. */
  cardMark?: CSSProperties | null;
  /** The card's pattern on the mark (cardMarkPattern); null leaves it plain. */
  cardPattern?: CardMarkPattern | null;
  /** No mark on this row: in one account's list its own movements need none (critique point 6). */
  markHidden?: boolean;
  activeAccountId?: string | null;
  currency?: CurrencyCode;
  selectable?: boolean;
  selectionActive?: boolean;
  selected?: boolean;
  showAccountName?: boolean;
  hideDateInSubtitle?: boolean;
  bare?: boolean;
  /** Phones: no line under the row; the space between rows parts them (Inicio, 2026-12-20). */
  airyOnPhones?: boolean;
  onToggleSelect?: () => void;
  onSelect?: () => void;
  onEdit?: () => void;
  className?: string;
}

/** Accessible transaction row with tabular money formatting, in-place selection, and split items. */
export function MoveRow({
  transaction,
  cardMark = null,
  cardPattern = null,
  markHidden = false,
  activeAccountId,
  currency,
  selectable = false,
  selectionActive = false,
  selected = false,
  showAccountName = false,
  hideDateInSubtitle = false,
  bare = false,
  airyOnPhones = false,
  onToggleSelect,
  onSelect,
  onEdit,
  className,
}: MoveRowProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const t = useTranslations('movements');
  const locale = useLocale() as Locale;

  const presentation = resolveMovePresentation(transaction, activeAccountId, {
    showAccountName,
  });
  const rowCurrency = currency ?? presentation.displayCurrency;
  const hasSplitItems = presentation.items.length > 0;
  const canSelect = Boolean(onToggleSelect) || selectable;
  const showCheckbox = selectionActive || selected;

  const handleRowClick = () => {
    if (selectionActive && onToggleSelect) {
      onToggleSelect();
      return;
    }
    onSelect?.();
  };

  const { subtitle, accountSuffix, itemCount, title } = presentation;
  const titleText =
    title.key === 'description' ? title.text : title.key === 'category' ? title.name : t('row.untitled');
  const kind =
    subtitle.key === 'plain'
      ? null
      : subtitle.key === 'category'
        ? subtitle.name
        : subtitle.key === 'from'
          ? subtitle.name
            ? t('row.from', { name: subtitle.name })
            : t('row.fromUnknown')
          : subtitle.key === 'to'
            ? t('row.to', { name: subtitle.name ?? '' })
            : subtitle.key === 'between'
              ? t('row.between', { from: subtitle.from, to: subtitle.to })
              : t(`row.${subtitle.key}`);
  // One fact (owner approved the Movimientos critique on 2026-12-21): what it was, or the account
  // when it has no category. The card mark already says which card; no dashes or middle dots.
  const lead =
    subtitle.key === 'uncategorized' || subtitle.key === 'plain' ? (accountSuffix ?? kind) : kind;
  const items = itemCount > 0 ? t('items', { count: itemCount }) : null;
  const subtitleText = (
    subtitle.key === 'split' && items
      ? [items, hideDateInSubtitle ? null : shortDate(presentation.isoDate, locale)]
      : [lead, hideDateInSubtitle ? null : shortDate(presentation.isoDate, locale), items]
  )
    .filter(Boolean)
    .join(', ');

  // The card mark: a small swatch painted like the movement's card (rule 5 of the direction).
  const mark = markHidden ? null : (
    <span
      data-testid="move-row-mark"
      data-painted={cardMark ? 'true' : 'false'}
      className="relative block h-[15px] w-[22px] shrink-0 overflow-hidden rounded-[3px] bg-line-strong"
      style={cardMark ?? undefined}
    >
      {cardMark && cardPattern ? <MarkPattern pattern={cardPattern} /> : null}
    </span>
  );

  const rowInteractive = Boolean(onSelect) || Boolean(selectionActive && onToggleSelect);
  const rowBody = 'flex flex-1 min-w-0 items-center justify-between gap-3 rounded-control py-0.5 text-left select-none';
  const rowContent = (
    <>
      <div className="min-w-0">
        {/* On a phone the amount and the breakdown arrow leave little room: two lines before the
            name is cut, so a transfer reads whole (audit MV2). */}
        <p data-testid="move-row-title" className="body-strong text-ink max-md:line-clamp-2 max-md:break-words md:truncate">
          {titleText}
        </p>
        {/* A move named by its category may have nothing left for this line; it keeps its height
            so every row of the list stays the same size. */}
        <p data-testid="move-row-subtitle" className="small text-ink-2 truncate min-h-[1lh]">
          {transaction.origin === 'scheduled' ? (
            <Repeat
              data-testid="move-row-repeat"
              aria-label={t('row.scheduled')}
              size={12}
              strokeWidth={2}
              className="mr-1 inline-block align-[-1px]"
            />
          ) : null}
          {subtitleText}
        </p>
      </div>

      <Money
        value={presentation.displayAmount}
        currency={rowCurrency}
        size="amount"
        tone={presentation.tone}
        sign={presentation.sign}
        className="shrink-0"
      />
    </>
  );

  return (
      <div
        data-testid="move-row"
        data-transaction-id={transaction.id}
        data-amount={presentation.displayAmount}
        data-title={title.key}
        data-subtitle={subtitle.key}
        data-sign={presentation.sign}
        data-item-count={itemCount}
        data-origin={transaction.origin ?? undefined}
        className={cn(
          'border-b border-line transition-colors duration-150',
          !bare && 'last:border-b-0',
          airyOnPhones && 'max-md:border-b-0',
          selected && 'bg-action-wash',
          className,
        )}
      >
      <div className={cn('flex items-center gap-3 py-2.5 md:py-3', bare ? 'px-0' : 'px-3 sm:px-4')}>
        {canSelect && onToggleSelect ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            aria-label={t('row.select', { name: titleText })}
            onClick={onToggleSelect}
            className={cn(
              'group/check relative shrink-0 rounded-tile cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
              bare ? 'h-8 w-8' : 'h-9 w-9',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'absolute inset-0 flex items-center justify-center transition-opacity duration-150',
                showCheckbox
                  ? 'opacity-0 pointer-events-none'
                  : '[@media(hover:hover)]:group-hover/check:opacity-0 group-focus-visible/check:opacity-0',
              )}
            >
              {mark}
            </span>

            <span
              aria-hidden="true"
              className={cn(
                'absolute inset-0 flex items-center justify-center transition-opacity duration-150',
                showCheckbox
                  ? 'opacity-100'
                  : 'opacity-0 [@media(hover:hover)]:group-hover/check:opacity-100 group-focus-visible/check:opacity-100',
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
        ) : markHidden ? null : bare ? (
          // A hidden mark takes its slot with it, as the approved mockup draws: the row starts
          // at its name, and only a row with another account steps in for its mark.
          <span aria-hidden="true" className="flex h-5 w-[22px] shrink-0 items-center justify-center">
            {mark}
          </span>
        ) : (
          <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center">
            {mark}
          </span>
        )}

        {rowInteractive ? (
          <button
            type="button"
            data-testid="move-row-body"
            onClick={handleRowClick}
            className={cn(
              rowBody,
              // Rows span the full width: a lighter press than buttons (0.985 vs 0.97).
              'cursor-pointer hover:opacity-90 transition-[opacity,scale] duration-150 motion-safe:active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
            )}
          >
            {rowContent}
          </button>
        ) : (
          // Nothing to open (the landing's sample rows): plain text, not a button a screen reader
          // announces as unavailable (audit P4).
          <div data-testid="move-row-body" className={rowBody}>
            {rowContent}
          </div>
        )}

        {hasSplitItems ? (
          <IconButton
            size="sm"
            variant="ghost"
            aria-label={isExpanded ? t('row.hideSplit') : t('row.showSplit')}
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
              {t('row.splitTitle', { items: t('items', { count: presentation.itemCount }) })}
            </span>
            {onEdit ?? onSelect ? (
              <button
                type="button"
                onClick={onEdit ?? onSelect}
                className="label text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
              >
                {t('row.edit')}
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
                  <p className="caption text-ink-2 truncate">{item.category.name}</p>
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
