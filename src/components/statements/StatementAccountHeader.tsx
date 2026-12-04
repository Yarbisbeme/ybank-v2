'use client'

import Link from 'next/link'
import { useTheme } from '@teispace/next-themes'
import { ArrowLeft } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import type { Account } from '@/types'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales'
import { shortDate } from '@/shared/i18n/format'
import type { StatementImportSummary } from '@/hooks/useStatements'
import { SearchSelect } from '@/components/molecules'
import {
  accountTypeKey,
  getAccountCardStyle,
  getCardBackgroundStyle,
  getCardInkHex,
  getCardWashAlpha,
  hexToWash,
} from '@/components/organisms'

export interface StatementAccountHeaderProps {
  accounts: Account[]
  activeAccount: Account
  latestImport: StatementImportSummary | null
  onSelectAccount: (accountId: string) => void
  disabled?: boolean
}

/** Persistent header + soft wash banner showing the active mini YCard and account picker. */
export function StatementAccountHeader({
  accounts,
  activeAccount,
  latestImport,
  onSelectAccount,
  disabled = false,
}: StatementAccountHeaderProps) {
  const t = useTranslations('statements')
  const tTypes = useTranslations('accounts.types')
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'
  const rawLocale = useLocale()
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE

  const activeColor =
    activeAccount.color || activeAccount.institution?.brand_color_primary || ''
  const cardStyle = getAccountCardStyle(activeAccount)
  const bgStyle = getCardBackgroundStyle({
    base: cardStyle.base,
    color: activeColor || undefined,
    secondaryColor: cardStyle.secondaryColor,
    finish: cardStyle.finish,
  })
  const inkHex = getCardInkHex(activeColor || undefined, cardStyle.finish)
  const bankLabel = activeAccount.institution?.name || t('noBankName')

  const options = accounts.map((acc) => ({
    id: acc.id,
    label: `${acc.name} (${acc.currency})`,
    subLabel: acc.institution?.name || undefined,
    keywords: [acc.last_4_digits || '', acc.currency, acc.type],
  }))

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link
          href={`/accounts?accountId=${activeAccount.id}`}
          className="inline-flex items-center gap-1.5 py-1 small font-medium text-ink-2 hover:text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 rounded-chip"
        >
          <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />
          {t('backToAccounts')}
        </Link>
        <h1 className="display text-ink mt-1.5">{t('title')}</h1>
        <p className="small text-ink-2 mt-1">{t('privacyNote')}</p>
      </div>

      <section
        aria-label={activeAccount.name}
        style={{ backgroundColor: hexToWash(activeColor, getCardWashAlpha(isDark)) }}
        className="-mx-5 md:mx-0 rounded-none md:rounded-panel px-5 py-4 flex flex-wrap items-center justify-between gap-3 transition-colors duration-250"
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div
            aria-hidden="true"
            style={{ ...bgStyle, color: inkHex }}
            className="relative flex h-12 w-20 sm:h-14 sm:w-22 shrink-0 flex-col justify-between overflow-hidden rounded-tile px-2 py-1.5 shadow-card-flat"
          >
            <svg
              viewBox="0 0 86 54"
              className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
            >
              <circle cx="82" cy="56" r="28" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="82" cy="56" r="42" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            <span className="relative truncate nav font-semibold tracking-tight opacity-90">
              {bankLabel}
            </span>
            <span className="relative tabular-nums nav font-medium opacity-90">
              {activeAccount.last_4_digits ? `•••• ${activeAccount.last_4_digits}` : activeAccount.currency}
            </span>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="body-strong text-ink truncate">{activeAccount.name}</span>
              <span className="rounded-chip border border-line bg-surface px-1.5 py-0.5 nav font-semibold text-ink-2">
                {activeAccount.currency}
              </span>
            </div>
            <p className="nav text-ink-2 mt-0.5">
              {latestImport
                ? t('lastImport', {
                    from: shortDate(latestImport.period_start, locale),
                    to: shortDate(latestImport.period_end, locale),
                    count: latestImport.lines_added,
                  })
                : t('noPriorImports', {
                    type: tTypes(accountTypeKey(activeAccount.type)),
                    bank: bankLabel,
                  })}
            </p>
          </div>
        </div>

        <div className="w-full sm:w-60 shrink-0">
          <SearchSelect
            id="statement-account-picker"
            aria-label={t('changeAccount')}
            value={activeAccount.id}
            options={options}
            disabled={disabled}
            onChange={(nextId) => {
              if (nextId && nextId !== activeAccount.id) {
                onSelectAccount(nextId)
              }
            }}
          />
        </div>
      </section>
    </div>
  )
}
