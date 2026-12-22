'use client';

import { useId, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Hash, Search } from 'lucide-react';
import { cn, getCategoryIcon } from '@/lib/utils';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales';
import { shortDate } from '@/shared/i18n/format';
import type { Account, Category, Tag, Transaction } from '@/types';
import { CategoryChip, Money, Skeleton } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';
import { Sheet } from './Sheet';
import { resolveCardHex } from './y-card';
import { resolveMoveTitle } from './move-row';
import {
  commandOptionId,
  filterCommandItems,
  type CommandItem,
  type CommandPaletteData,
} from './command-palette';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  query: string;
  onQueryChange: (query: string) => void;
  results: CommandPaletteData;
  onSelectAccount: (account: Account) => void;
  onSelectTransaction: (transaction: Transaction) => void;
  onSelectCategory: (category: Category) => void;
  onSelectTag: (tag: Tag) => void;
  isLoading?: boolean;
}

/** Global Cmd/Ctrl+K command palette built on Sheet with keyboard navigation. */
export function CommandPalette({
  open,
  onClose,
  query,
  onQueryChange,
  results,
  onSelectAccount,
  onSelectTransaction,
  onSelectCategory,
  onSelectTag,
  isLoading = false,
}: CommandPaletteProps) {
  const t = useTranslations('search');
  const rawLocale = useLocale();
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;
  const listboxId = useId();
  // Named as its row in the list is (audit M8).
  const moveTitleText = (tx: Transaction) => {
    const title = resolveMoveTitle(tx);
    return title.key === 'description' ? title.text : title.key === 'category' ? title.name : t('untitled');
  };
  const inputRef = useRef<HTMLInputElement>(null);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const filtered = filterCommandItems(results, query);
  const { flatItems } = filtered;
  const safeIndex =
    flatItems.length > 0
      ? Math.max(0, Math.min(highlightedIndex, flatItems.length - 1))
      : -1;
  const activeOptionId = safeIndex >= 0 ? commandOptionId(flatItems[safeIndex]) : undefined;

  const activateItem = (entry: CommandItem) => {
    switch (entry.kind) {
      case 'account':
        onSelectAccount(entry.item);
        break;
      case 'transaction':
        onSelectTransaction(entry.item);
        break;
      case 'category':
        onSelectCategory(entry.item);
        break;
      case 'tag':
        onSelectTag(entry.item);
        break;
    }
    onClose();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (flatItems.length === 0) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedIndex((safeIndex + 1) % flatItems.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedIndex((safeIndex - 1 + flatItems.length) % flatItems.length);
    } else if (event.key === 'Enter' && safeIndex >= 0) {
      event.preventDefault();
      activateItem(flatItems[safeIndex]);
    }
  };

  let runningIndex = 0;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('title')}
      size="lg"
      side="center"
      initialFocusRef={inputRef}
      // Phones: as tall as the room above the keyboard, so the field never hides under it and
      // results have room (owner's capture, 2026-12-21).
      fillOnPhones
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2.5 rounded-control border border-line-strong bg-surface px-3 h-11 focus-within:border-action">
          <Search size={18} strokeWidth={2} className="text-ink-2 shrink-0" />
          <input
            ref={inputRef}
            data-testid="search-input"
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={filtered.totalCount > 0}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            value={query}
            placeholder={t('placeholder')}
            aria-label={t('title')}
            onChange={(e) => {
              onQueryChange(e.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            className="w-full bg-transparent border-none outline-none body text-ink placeholder:text-ink-3 focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                onQueryChange('');
                setHighlightedIndex(0);
                inputRef.current?.focus();
              }}
              className="label text-ink-2 hover:text-ink shrink-0 cursor-pointer rounded-chip px-1.5 py-0.5 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {t('clear')}
            </button>
          ) : null}
        </div>

        {isLoading ? (
          <div className="flex flex-col gap-2">
            <Skeleton variant="tile" label={t('loading')} />
            <Skeleton variant="tile" />
            <Skeleton variant="tile" />
          </div>
        ) : query.trim() === '' ? (
          <EmptyState
            icon={<Search size={22} strokeWidth={2} />}
            title={t('emptyTitle')}
            description={t('emptyBody')}
          />
        ) : filtered.totalCount === 0 ? (
          <EmptyState
            icon={<Search size={22} strokeWidth={2} />}
            title={t('noResults')}
            description={t('noMatches', { query: query.trim() })}
          />
        ) : (
          <div id={listboxId} role="listbox" aria-label={t('title')} className="flex flex-col gap-5">
            {filtered.accounts.length > 0 ? (
              <CommandSection title={t('accounts')}>
                {filtered.accounts.map((acc) => {
                  const idx = runningIndex++;
                  const isActive = safeIndex === idx;
                  const swatchColor = resolveCardHex(
                    acc.color || acc.institution?.brand_color_primary,
                  );
                  return (
                    <button
                      key={acc.id}
                      id={commandOptionId({ kind: 'account', item: acc })}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() => activateItem({ kind: 'account', item: acc })}
                      className={cn(
                        'flex w-full items-center justify-between gap-3 rounded-control px-3 py-2.5 text-left transition-colors duration-150 cursor-pointer',
                        isActive ? 'bg-surface-sunk' : 'hover:bg-surface-sunk',
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          aria-hidden="true"
                          className="h-3.5 w-5.5 shrink-0 rounded-chip border border-line"
                          style={{ backgroundColor: swatchColor }}
                        />
                        <div className="min-w-0">
                          <p className="body-strong text-ink truncate">{acc.name}</p>
                          <p className="small text-ink-2 truncate">
                            {acc.currency}
                            {acc.last_4_digits ? ` · •••• ${acc.last_4_digits}` : ''}
                          </p>
                        </div>
                      </div>
                      <Money value={acc.current_balance} currency={acc.currency} size="amount" />
                    </button>
                  );
                })}
              </CommandSection>
            ) : null}

            {filtered.transactions.length > 0 ? (
              <CommandSection title={t('movements')}>
                {filtered.transactions.map((tx) => {
                  const idx = runningIndex++;
                  const isActive = safeIndex === idx;
                  const isIncome = tx.type === 'income';
                  const isExpense = tx.type === 'expense';
                  return (
                    <button
                      key={tx.id}
                      id={commandOptionId({ kind: 'transaction', item: tx })}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() => activateItem({ kind: 'transaction', item: tx })}
                      className={cn(
                        'flex w-full items-center justify-between gap-3 rounded-control px-3 py-2.5 text-left transition-colors duration-150 cursor-pointer',
                        isActive ? 'bg-surface-sunk' : 'hover:bg-surface-sunk',
                      )}
                    >
                      <div className="min-w-0">
                        <p className="body-strong text-ink truncate">
                          {moveTitleText(tx)}
                        </p>
                        <p className="small text-ink-2 truncate">
                          {tx.category?.name ?? t('noCategory')} · {shortDate(tx.date, locale)}
                        </p>
                      </div>
                      <Money
                        value={tx.amount}
                        currency={tx.account?.currency ?? 'DOP'}
                        tone={isIncome ? 'income' : isExpense ? 'expense' : 'default'}
                        sign={isIncome ? 'positive' : isExpense ? 'negative' : 'none'}
                      />
                    </button>
                  );
                })}
              </CommandSection>
            ) : null}

            {filtered.categories.length > 0 ? (
              <CommandSection title={t('categories')}>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filtered.categories.map((cat) => {
                    const idx = runningIndex++;
                    const isActive = safeIndex === idx;
                    return (
                      <button
                        key={cat.id}
                        id={commandOptionId({ kind: 'category', item: cat })}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        onMouseEnter={() => setHighlightedIndex(idx)}
                        onClick={() => activateItem({ kind: 'category', item: cat })}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-control border border-line px-3 py-2 text-left transition-colors duration-150 cursor-pointer',
                          isActive ? 'bg-surface-sunk border-line-strong' : 'hover:bg-surface-sunk',
                        )}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="text-ink-2 shrink-0">
                            {getCategoryIcon(cat.icon)}
                          </span>
                          <span className="small text-ink truncate">{cat.name}</span>
                        </span>
                        {isActive ? (
                          <span aria-hidden="true" className="label text-ink-2 shrink-0">
                            ↵
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </CommandSection>
            ) : null}

            {filtered.tags.length > 0 ? (
              <CommandSection title={t('tags')}>
                <div className="flex flex-wrap gap-2">
                  {filtered.tags.map((tag) => {
                    const idx = runningIndex++;
                    const isActive = safeIndex === idx;
                    return (
                      <CategoryChip
                        key={tag.id}
                        id={commandOptionId({ kind: 'tag', item: tag })}
                        role="option"
                        aria-selected={isActive}
                        label={tag.name}
                        icon={<Hash size={12} strokeWidth={2} />}
                        active={isActive}
                        onClick={() => activateItem({ kind: 'tag', item: tag })}
                      />
                    );
                  })}
                </div>
              </CommandSection>
            ) : null}
          </div>
        )}

        <div className="hidden md:flex items-center justify-between border-t border-line pt-3 small text-ink-2">
          <span className="inline-flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded-chip border border-line-strong bg-surface px-1.5 py-0.5 font-mono label text-ink">
                ↑↓
              </kbd>
              {t('keysNavigate')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded-chip border border-line-strong bg-surface px-1.5 py-0.5 font-mono label text-ink">
                ↵
              </kbd>
              {t('keysOpen')}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="rounded-chip border border-line-strong bg-surface px-1.5 py-0.5 font-mono label text-ink">
              Esc
            </kbd>
            {t('keysClose')}
          </span>
        </div>
      </div>
    </Sheet>
  );
}

function CommandSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="label text-ink-2 px-1">{title}</h3>
      <div className="flex flex-col gap-0.5">{children}</div>
    </section>
  );
}
