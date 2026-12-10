'use client'

/// <reference types="react/canary" />
import Image from 'next/image'
import { useTranslations } from 'next-intl'
import { ViewTransition, type ReactNode } from 'react'
import { BusyLiquid } from '@/components/atoms'
import {
  YCard,
  accountTypeKey,
  getAccountCardStyle,
  getCardTextTone,
  hexToWash,
  mapDbPatternToCardShape,
  resolveCardHex,
} from '@/components/organisms'
import type { PaperCard } from '@/features/statements/core/pdf-account-view'
import { cn } from '@/lib/utils'
import type { Account } from '@/types'

/** The card that goes with a statement while it is read, compared or not found. */
export type StatementPanelCard =
  | { kind: 'account'; account: Account }
  /** As the paper says it, before YBank knows whose it is: no name of the person, no balance. */
  | { kind: 'paper'; paper: PaperCard }
  /** Not in YBank: its bank's dashed outline and wash, no fill (phase D creates it). */
  | { kind: 'unborn'; paper: PaperCard }

/**
 * The panel's card and the header mark are one object: when the review comes in, React pairs the
 * leaving card with the entering mark (same name) and the card settles into the header. Mounted
 * only while it should take part (see SharedCard for why).
 */
export function StatementCardFlight({ on, children }: { on: boolean; children: ReactNode }) {
  if (!on) return <>{children}</>
  return (
    <ViewTransition key="y2-statement-card" name="y2-statement-card" share="y2-card-settle" default="none">
      {children}
    </ViewTransition>
  )
}

export interface StatementCardPanelProps {
  card: StatementPanelCard
  state: 'reading' | 'comparing' | 'unborn' | 'failed'
  /** The liquid sways at a third of the card while the app works; it never rises (no progress). */
  busy: boolean
  /** Appears after 200 ms, with the liquid: a quick read never flashes a card. */
  delayed?: boolean
  /** Takes part in the flight to the header mark. */
  shared?: boolean
  fileName: string
  title: string
  body?: ReactNode
  actions?: ReactNode
}

/**
 * Phase D, component 1 (owner 2026-12-09, maqueta estados-fase-d/comp1): while a statement is read
 * and compared, the card is the centre of the screen, centred with the words below; the person's
 * card from the start, the paper's when the PDF says it is another one.
 */
export function StatementCardPanel({ card, state, busy, delayed = false, shared = false, fileName, title, body, actions }: StatementCardPanelProps) {
  const color = card.kind === 'account' ? card.account.color || card.account.institution?.brand_color_primary : card.paper.color
  const inkClass = getCardTextTone(resolveCardHex(color)) === 'dark' ? 'text-lime-ink' : 'text-white'

  return (
    <div data-testid="statement-card-panel" className="flex flex-col items-center gap-5 sm:pt-6 text-center">
      <div
        data-testid="statement-card"
        data-state={state}
        data-busy={busy ? 'true' : undefined}
        className={cn('relative w-full sm:w-85 text-left', delayed && 'y2-delayed-in')}
      >
        <StatementCardFlight on={shared}>
          <div className="relative">
            {card.kind === 'unborn' ? <UnbornCard paper={card.paper} /> : card.kind === 'paper' ? <PaperYCard paper={card.paper} /> : <AccountYCard account={card.account} />}
            {busy ? (
              <span aria-hidden="true" className={cn('pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-card', inkClass)}>
                <BusyLiquid />
              </span>
            ) : null}
          </div>
        </StatementCardFlight>
      </div>
      <div className="flex flex-col items-center gap-1.5 max-w-130 min-w-0">
        <p className="small text-ink-2 truncate max-w-full">{fileName}</p>
        <p role="status" className="title text-ink" data-testid="statement-card-status">
          {title}
        </p>
        {body}
        {actions ? <div className="mt-1 flex flex-col items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  )
}

function AccountYCard({ account }: { account: Account }) {
  return (
    <YCard
      name={account.name}
      balance={account.current_balance}
      creditLimit={account.credit_limit}
      currency={account.currency}
      accountType={account.type}
      bankName={account.institution?.name}
      bankLogoUrl={account.institution?.logo_url}
      last4={account.last_4_digits}
      color={account.color || account.institution?.brand_color_primary}
      {...getAccountCardStyle(account)}
      shape={mapDbPatternToCardShape(account.custom_pattern || account.institution?.card_pattern)}
    />
  )
}

function PaperYCard({ paper }: { paper: PaperCard }) {
  return (
    <YCard
      name={paper.bankName}
      balance={0}
      noBalance
      currency={paper.currency}
      accountType={paper.accountType}
      bankName={paper.bankName}
      bankLogoUrl={paper.logoUrl}
      last4={paper.last4}
      color={paper.color}
      secondaryColor={paper.secondaryColor}
      shape={mapDbPatternToCardShape(paper.pattern)}
    />
  )
}

function UnbornCard({ paper }: { paper: PaperCard }) {
  const tAccounts = useTranslations('accounts')
  const hex = resolveCardHex(paper.color)
  return (
    <div
      data-unborn="true"
      style={{ backgroundColor: hexToWash(hex, 0.12), outline: `1.5px dashed ${hex}`, outlineOffset: '-1.5px' }}
      className="aspect-iso-card rounded-card p-5 flex flex-col justify-between text-ink select-none"
    >
      <div className="flex items-start justify-between gap-3">
        {paper.logoUrl ? (
          <Image src={paper.logoUrl} alt={paper.bankName} width={84} height={22} unoptimized className="h-5 w-auto max-w-24 object-contain object-left" />
        ) : (
          <span className="label truncate">{paper.bankName}</span>
        )}
        <span className="nav text-ink-2">{tAccounts(`types.${accountTypeKey(paper.accountType)}`)}</span>
      </div>
      <p className="title-s truncate">{paper.bankName}</p>
      <span className="card-number text-ink-2">•••• {paper.last4 ?? '····'}</span>
    </div>
  )
}
