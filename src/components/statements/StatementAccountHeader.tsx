'use client'

import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useTheme } from '@teispace/next-themes'
import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { Account } from '@/types'
import { cn } from '@/lib/utils'
import {
  filterSelectOptions,
  getNextEnabledIndex,
} from '@/components/molecules/search-select'
import {
  getAccountCardStyle,
  getCardWashAlpha,
  hexToWash,
  resolveCardHex,
} from '@/components/organisms'
import { SharedCard } from '@/components/organisms/SharedCard'
import { buildAccountSwitchOptions } from '@/features/statements/core/prepare-view'
import type { PaperCard } from '@/features/statements/core/pdf-account-view'
import { StatementCardMark } from './StatementCardMark'
import { STATEMENT_CARD_SHARE } from './StatementCardPanel'

export interface StatementAccountHeaderActions {
  /** «Es de una cuenta que ya tengo» opens this same picker (one layer, no other sheet). */
  openSwitcher: () => void
}

export interface StatementAccountHeaderProps {
  accounts: Account[]
  activeAccount: Account
  periodLabel?: string | null
  onSelectAccount: (accountId: string) => void
  disabled?: boolean
  /** The app is reading or comparing: the header steps back. */
  busy?: boolean
  /** The statement is of an account that is not in YBank: the header speaks of it, not of the focus. */
  paper?: PaperCard | null
  /** The card mark is where the panel's card settles when the review comes in. */
  markShared?: boolean
  actionsRef?: React.Ref<StatementAccountHeaderActions>
}

/**
 * Single integrated tinted header at the top of /accounts/import. Its mark is the person's card in
 * miniature (owner, 2026-12-09), and the 10+ account picker hides behind a discrete "Cambiar".
 */
export function StatementAccountHeader({
  accounts,
  activeAccount,
  periodLabel = null,
  onSelectAccount,
  disabled = false,
  busy = false,
  paper = null,
  markShared = false,
  actionsRef,
}: StatementAccountHeaderProps) {
  const t = useTranslations('statements')
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'

  const generatedId = useId()
  const inputId = `statement-account-search-${generatedId}`
  const listboxId = `${inputId}-listbox`

  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState(-1)

  const wrapperRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const activeColor = paper
    ? paper.color || ''
    : activeAccount.color || activeAccount.institution?.brand_color_primary || ''
  // A statement of no account: none is the chosen one in the picker.
  const selectedId = paper ? null : activeAccount.id

  const options = useMemo(
    () =>
      buildAccountSwitchOptions(
        accounts.map((acc) => ({
          id: acc.id,
          name: acc.name,
          bankName: acc.institution?.name ?? null,
          last4: acc.last_4_digits,
          currency: acc.currency,
          type: acc.type,
          color: acc.color || acc.institution?.brand_color_primary || null,
        })),
      ),
    [accounts],
  )

  const filteredOptions = useMemo(
    () => filterSelectOptions(options, query),
    [options, query],
  )

  const optionById = useMemo(
    () => new Map(options.map((opt) => [opt.id, opt])),
    [options],
  )

  const resolvedActiveIndex =
    highlightedIndex >= 0 && highlightedIndex < filteredOptions.length
      ? highlightedIndex
      : getNextEnabledIndex(filteredOptions, -1, 'first')

  const activeOption =
    isOpen && resolvedActiveIndex >= 0
      ? filteredOptions[resolvedActiveIndex]
      : undefined

  const closeMenu = (restoreFocus = false) => {
    setIsOpen(false)
    setQuery('')
    setHighlightedIndex(-1)
    if (restoreFocus) {
      queueMicrotask(() => triggerRef.current?.focus())
    }
  }

  const openMenu = () => {
    if (disabled) return
    setIsOpen(true)
    setQuery('')
    const selectedIdx = options.findIndex((opt) => opt.id === selectedId)
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : 0)
    queueMicrotask(() => inputRef.current?.focus())
  }

  useImperativeHandle(actionsRef, () => ({ openSwitcher: openMenu }))

  const chooseAccount = (accountId: string) => {
    closeMenu(true)
    if (accountId && accountId !== selectedId) {
      onSelectAccount(accountId)
    }
  }

  useEffect(() => {
    if (!isOpen) return
    const handleOutsidePointer = (event: PointerEvent) => {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false)
        setQuery('')
        setHighlightedIndex(-1)
      }
    }
    document.addEventListener('pointerdown', handleOutsidePointer)
    return () => document.removeEventListener('pointerdown', handleOutsidePointer)
  }, [isOpen])

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown': {
        event.preventDefault()
        setHighlightedIndex(
          getNextEnabledIndex(filteredOptions, resolvedActiveIndex, 1),
        )
        break
      }
      case 'ArrowUp': {
        event.preventDefault()
        setHighlightedIndex(
          getNextEnabledIndex(filteredOptions, resolvedActiveIndex, -1),
        )
        break
      }
      case 'Home': {
        event.preventDefault()
        setHighlightedIndex(getNextEnabledIndex(filteredOptions, -1, 'first'))
        break
      }
      case 'End': {
        event.preventDefault()
        setHighlightedIndex(getNextEnabledIndex(filteredOptions, -1, 'last'))
        break
      }
      case 'Enter': {
        if (activeOption) {
          event.preventDefault()
          chooseAccount(activeOption.id)
        }
        break
      }
      case 'Escape': {
        event.preventDefault()
        closeMenu(true)
        break
      }
      default:
        break
    }
  }

  return (
    <div ref={wrapperRef} data-testid="statement-header-wrap" className="relative">
      <section
        aria-label={paper ? t('notInYBankLabel', { bank: paper.bankName }) : activeAccount.name}
        aria-busy={busy || undefined}
        data-testid="statement-compact-header"
        data-unborn={paper ? 'true' : undefined}
        style={{ backgroundColor: hexToWash(activeColor, getCardWashAlpha(isDark)) }}
        className={cn(
          '-mx-5 -mt-3 md:mx-0 md:mt-0 rounded-none md:rounded-panel border-b md:border border-line px-5 md:px-4.5 py-3.5 flex items-center justify-between gap-3 transition-[background-color,opacity] duration-250',
          busy && 'opacity-60',
        )}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {paper ? (
            <StatementCardMark color={paper.color} unborn />
          ) : (
            <SharedCard accountId={markShared ? STATEMENT_CARD_SHARE : null}>
              <StatementCardMark color={activeColor} {...getAccountCardStyle(activeAccount)} />
            </SharedCard>
          )}

          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1
                data-testid="statement-header-title"
                className="title text-ink truncate"
              >
                {paper ? paper.bankName : activeAccount.name}
              </h1>
              <span className="rounded-chip border border-line bg-surface px-1.5 py-0.5 nav font-semibold text-ink-2 shrink-0">
                {paper ? paper.currency : activeAccount.currency}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 small text-ink-2">
              <span>
                {paper
                  ? t('notInYBank')
                  : periodLabel
                    ? t('headerPeriod', { period: periodLabel })
                    : t('headerSubtitle')}
              </span>
              {(paper ? paper.last4 : activeAccount.last_4_digits) ? (
                <span className="font-mono text-xs tabular-nums">
                  •••• {paper ? paper.last4 : activeAccount.last_4_digits}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {accounts.length > 1 || paper ? (
          <button
            ref={triggerRef}
            type="button"
            data-testid="statement-change-account"
            aria-expanded={isOpen}
            aria-controls={listboxId}
            disabled={disabled}
            onClick={() => (isOpen ? closeMenu(false) : openMenu())}
            className="small font-medium text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong hover:decoration-current whitespace-nowrap shrink-0 cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 disabled:opacity-50"
          >
            {t('changeAccountShort')}
          </button>
        ) : null}
      </section>

      {isOpen && !disabled ? (
        <div
          data-testid="statement-account-switcher"
          className="absolute left-0 right-0 sm:left-auto top-[calc(100%+6px)] z-dropdown w-full sm:w-[420px] rounded-panel border border-line-strong bg-surface p-2 shadow-overlay flex flex-col gap-1.5"
        >
          <div className="flex items-center gap-2 rounded-control border border-line-strong bg-surface px-2.5 h-9.5 focus-within:border-action focus-within:ring-2 focus-within:ring-action/20">
            <input
              ref={inputRef}
              id={inputId}
              data-testid="statement-account-search"
              type="text"
              role="combobox"
              aria-label={t('changeAccount')}
              aria-expanded={true}
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-activedescendant={
                activeOption ? `${listboxId}-${activeOption.id}` : undefined
              }
              value={query}
              placeholder={t('searchAccountsPlaceholder', {
                count: accounts.length,
              })}
              onChange={(e) => {
                setQuery(e.target.value)
                setHighlightedIndex(0)
              }}
              onKeyDown={handleSearchKeyDown}
              className="flex-1 min-w-0 bg-transparent body text-ink placeholder:text-ink-2/75 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => closeMenu(true)}
              className="small font-medium text-ink-2 hover:text-ink underline underline-offset-4 cursor-pointer shrink-0 rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {t('closeSwitcher')}
            </button>
          </div>

          <div
            id={listboxId}
            role="listbox"
            aria-label={t('changeAccount')}
            className="max-h-64 overflow-y-auto flex flex-col gap-0.5"
          >
            {filteredOptions.length === 0 ? (
              <p className="small text-ink-2 px-2.5 py-2">
                {t('noMatchingAccounts')}
              </p>
            ) : (
              filteredOptions.map((opt, idx) => {
                const detail = optionById.get(opt.id)
                const isSelected = opt.id === selectedId
                const isHighlighted = idx === resolvedActiveIndex
                return (
                  <button
                    key={opt.id}
                    id={`${listboxId}-${opt.id}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-testid="statement-account-option"
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => chooseAccount(opt.id)}
                    className={cn(
                      'w-full rounded-control px-2.5 py-2 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors duration-150',
                      isHighlighted || isSelected
                        ? 'bg-surface-sunk text-ink'
                        : 'text-ink hover:bg-surface-sunk/60',
                    )}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        aria-hidden="true"
                        style={{
                          backgroundColor: resolveCardHex(detail?.color || undefined),
                        }}
                        className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                      />
                      <span className="min-w-0">
                        <span className="block body-strong text-ink truncate">
                          {opt.label}
                        </span>
                        {opt.subLabel ? (
                          <span className="block small text-ink-2 truncate">
                            {opt.subLabel}
                          </span>
                        ) : null}
                      </span>
                    </span>

                    <span className="flex items-center gap-2 shrink-0">
                      {detail?.last4 ? (
                        <span className="font-mono text-xs text-ink-2 tabular-nums">
                          •••• {detail.last4}
                        </span>
                      ) : null}
                      {detail?.currency ? (
                        <span className="rounded-chip border border-line bg-surface px-1.5 py-0.5 nav font-semibold text-ink-2">
                          {detail.currency}
                        </span>
                      ) : null}
                      {isSelected ? (
                        <Check
                          size={14}
                          strokeWidth={2}
                          className="text-action shrink-0"
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
