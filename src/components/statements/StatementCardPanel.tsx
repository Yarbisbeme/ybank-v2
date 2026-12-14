'use client'

/// <reference types="react/canary" />
import Image from 'next/image'
import { useTranslations } from 'next-intl'
import { ViewTransition, useState, type CSSProperties, type ReactNode } from 'react'
import { BusyLiquid } from '@/components/atoms'
import {
  LiquidCard,
  YCard,
  accountTypeKey,
  getAccountCardStyle,
  getCardTextTone,
  mapDbPatternToCardShape,
  resolveCardHex,
} from '@/components/organisms'
import type { PaperCard } from '@/features/statements/core/pdf-account-view'
import { nextLiquidMaterial } from '@/lib/card-liquid'
import { cn } from '@/lib/utils'
import type { Account } from '@/types'

/** The card that goes with a statement while it is read, compared, not found, born or woken. */
export type StatementPanelCard =
  | { kind: 'account'; account: Account }
  /** As the paper says it, before YBank knows whose it is: no name of the person, no balance. */
  | { kind: 'paper'; paper: PaperCard }
  /** Not in YBank: its bank's dashed outline and wash, no fill. It takes the name and type typed. */
  | { kind: 'unborn'; paper: PaperCard; name?: string; accountType?: string }
  /** Created by the DB just now: it fills with its colour like a liquid, once (phase D). */
  | { kind: 'born'; paper: PaperCard; name: string; balance: number; accountType: string }
  /** An archived account of these digits: asleep (grey) until it is reactivated, then it fills. */
  | { kind: 'archived'; account: Account; awake: boolean }
  /** A statement by email before its PDF is read (phase F): only its bank; grey when it could not be brought. */
  | { kind: 'bank'; paper: PaperCard; label: string; dormant?: boolean }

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
  state: 'reading' | 'comparing' | 'unborn' | 'failed' | 'born' | 'archived'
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
 * Phase D (owner 2026-12-09, maquetas estados-fase-d/comp1 y comp2): while a statement is read and
 * compared, the card is the centre of the screen, centred with the words below; the person's card
 * from the start, the paper's when the PDF says it is another one, unborn when it is not in YBank.
 */
export function StatementCardPanel({ card, state, busy, delayed = false, shared = false, fileName, title, body, actions }: StatementCardPanelProps) {
  const color =
    card.kind === 'account' || card.kind === 'archived'
      ? card.account.color || card.account.institution?.brand_color_primary
      : card.paper.color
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
            <PanelCard card={card} />
            {busy ? (
              <span aria-hidden="true" className={cn('pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-card', inkClass)}>
                <BusyLiquid />
              </span>
            ) : null}
          </div>
        </StatementCardFlight>
      </div>
      <div className="flex flex-col items-center gap-1.5 max-w-130 w-full min-w-0">
        <p className="small text-ink-2 truncate max-w-full">{fileName}</p>
        <p role="status" className="title text-ink" data-testid="statement-card-status">
          {title}
        </p>
        {body}
        {actions ? <div className="mt-1 flex flex-col items-center gap-2 w-full">{actions}</div> : null}
      </div>
    </div>
  )
}

function PanelCard({ card }: { card: StatementPanelCard }) {
  switch (card.kind) {
    case 'unborn':
      return <UnbornCard paper={card.paper} name={card.name} accountType={card.accountType} />
    case 'paper':
      return <PaperYCard paper={card.paper} />
    case 'born':
      return <BornCard card={card} />
    case 'archived':
      return <ArchivedCard account={card.account} awake={card.awake} />
    case 'bank':
      return (
        <div className={cn(card.dormant && 'y2-card-dormancy')} data-dormant={card.dormant ? 'true' : undefined}>
          <BankOnlyCard paper={card.paper} label={card.label} />
        </div>
      )
    default:
      return <AccountYCard account={card.account} />
  }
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
      shape={mapDbPatternToCardShape(account.custom_pattern || account.institution?.card_pattern, account.type)}
    />
  )
}

function PaperYCard({ paper, name, balance, accountType }: { paper: PaperCard; name?: string; balance?: number; accountType?: string }) {
  return (
    <YCard
      name={name ?? paper.bankName}
      balance={balance ?? 0}
      noBalance={balance === undefined}
      currency={paper.currency}
      accountType={accountType ?? paper.accountType}
      bankName={paper.bankName}
      bankLogoUrl={paper.logoUrl}
      last4={paper.last4}
      color={paper.color}
      secondaryColor={paper.secondaryColor}
      shape={mapDbPatternToCardShape(paper.pattern)}
    />
  )
}

function BankOnlyCard({ paper, label }: { paper: PaperCard; label: string }) {
  return (
    <YCard
      name={label}
      balance={0}
      bankOnly
      bankName={paper.bankName}
      bankLogoUrl={paper.logoUrl}
      color={paper.color}
      secondaryColor={paper.secondaryColor}
      shape={mapDbPatternToCardShape(paper.pattern)}
    />
  )
}

/** Born once: the material is chosen on mount, so a re-render never restarts the fill. */
function BornCard({ card }: { card: Extract<StatementPanelCard, { kind: 'born' }> }) {
  const [material] = useState(nextLiquidMaterial)
  return (
    <LiquidCard awake material={material} fillOnMount>
      <PaperYCard paper={card.paper} name={card.name} balance={card.balance} accountType={card.accountType} />
    </LiquidCard>
  )
}

function ArchivedCard({ account, awake }: { account: Account; awake: boolean }) {
  const [material] = useState(nextLiquidMaterial)
  return (
    <LiquidCard awake={awake} material={material}>
      <AccountYCard account={account} />
    </LiquidCard>
  )
}

function UnbornCard({ paper, name, accountType }: { paper: PaperCard; name?: string; accountType?: string }) {
  const tAccounts = useTranslations('accounts')
  const hex = resolveCardHex(paper.color)
  return (
    <div
      data-unborn="true"
      style={{ '--unborn-color': hex } as CSSProperties}
      className="y2-unborn aspect-iso-card rounded-card p-5 flex flex-col justify-between text-ink select-none"
    >
      <div className="flex items-start justify-between gap-3">
        {paper.logoUrl ? (
          // On its bank colour, as BankMark: a light logo (LAFISE) vanished on the wash.
          <span className="inline-flex items-center rounded-chip px-1.5 py-1" style={{ backgroundColor: hex }}>
            <Image src={paper.logoUrl} alt={paper.bankName} width={84} height={22} unoptimized className="h-4 w-auto max-w-24 object-contain object-left" />
          </span>
        ) : (
          <span className="label truncate">{paper.bankName}</span>
        )}
        <span className="caption text-ink-2">{tAccounts(`types.${accountTypeKey(accountType ?? paper.accountType)}`)}</span>
      </div>
      <p className="title-s truncate" data-testid="statement-unborn-name">
        {name?.trim() || paper.bankName}
      </p>
      <span className="card-number text-ink-2">•••• {paper.last4 ?? '····'}</span>
    </div>
  )
}
