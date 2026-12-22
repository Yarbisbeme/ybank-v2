import type { CSSProperties } from 'react';
import {
  getAccountCardStyle,
  getCardBackgroundStyle,
  getCardInkHex,
  mapDbPatternToCardShape,
  type CardShape,
} from './y-card';

/** The fields of an account a card mark reads: its colours and how its card is painted. */
export interface CardMarkAccount {
  id: string;
  linked_card_id?: string | null;
  color?: string | null;
  card_base?: string | null;
  card_finish?: string | null;
  custom_pattern?: string | null;
  card_shape_intensity?: number | null;
  type?: string | null;
  color_secondary?: string | null;
  institution?: {
    brand_color_primary?: string | null;
    brand_color_secondary?: string | null;
    card_pattern?: string | null;
  } | null;
}

/**
 * The surface of a movement's card mark: a small swatch painted like the card the movement
 * belongs to (owner approved the direction on 2026-12-19, rule 5: "cada movimiento lleva la seña
 * de su tarjeta"). The dollar side of a two-currency card wears its card's colours. Null when the
 * account is not known yet (or on the landing page): the row draws a neutral mark.
 */
export function cardMarkStyle(accountId: string, accounts: readonly CardMarkAccount[]): CSSProperties | null {
  const card = markCard(accountId, accounts)
  if (!card) return null
  const color = card.color || card.institution?.brand_color_primary
  if (!color) return null
  const style = getAccountCardStyle(card)
  return getCardBackgroundStyle({ base: style.base, color, secondaryColor: style.secondaryColor, finish: style.finish })
}

/** The pattern a card mark carries: the card's shape, in the card's own ink, softened for the size. */
export interface CardMarkPattern {
  shape: Exclude<CardShape, 'none'>
  ink: string
  opacity: number
}

/** Pattern ink by the card's shape intensity (0, 1, 2), lighter than on the card: the mark is tiny. */
const MARK_PATTERN_OPACITY: Record<0 | 1 | 2, number> = { 0: 0.2, 1: 0.34, 2: 0.48 }
/** Dark ink weighs more than white at the same opacity (as on YCard). */
const MARK_DARK_INK_SCALE = 0.55

/**
 * The pattern of a movement's card mark (owner approved 2026-12-21: «la seña con el patrón de la
 * tarjeta»). Same card as cardMarkStyle, so a dollar side wears its card's pattern. Null when the
 * card has no colour (neutral mark) or its pattern is solid.
 */
export function cardMarkPattern(accountId: string, accounts: readonly CardMarkAccount[]): CardMarkPattern | null {
  const card = markCard(accountId, accounts)
  if (!card) return null
  const color = card.color || card.institution?.brand_color_primary
  if (!color) return null
  const shape = mapDbPatternToCardShape(card.custom_pattern || card.institution?.card_pattern, card.type)
  if (shape === 'none') return null
  const style = getAccountCardStyle(card)
  const ink = getCardInkHex(color, style.finish, style.base, style.secondaryColor)
  const light = ink.toLowerCase() === '#ffffff'
  const opacity = MARK_PATTERN_OPACITY[style.shapeIntensity as 0 | 1 | 2] * (light ? 1 : MARK_DARK_INK_SCALE)
  return { shape, ink, opacity }
}

function markCard(accountId: string, accounts: readonly CardMarkAccount[]): CardMarkAccount | undefined {
  const own = accounts.find((a) => a.id === accountId)
  return own?.linked_card_id ? (accounts.find((a) => a.id === own.linked_card_id) ?? own) : own
}

/** The fields of a movement a card mark reads. */
export interface CardMarkMove {
  account_id: string
  transfer_to_account_id?: string | null
}

/**
 * Which account a movement's mark names in a list of one account (Cuentas critique point 6,
 * 2026-12-21). There every row is that account, so its own seña repeated on each row says
 * nothing: the mark shows only where another account takes part, and wears that account's seña
 * (a transfer to savings shows the savings card). The dollar side of a two-currency card counts
 * as the same card. Without an account in focus every movement keeps its own mark.
 */
export function markAccountFor(
  move: CardMarkMove,
  activeAccountId: string | null | undefined,
  accounts: readonly CardMarkAccount[],
): string | null {
  if (!activeAccountId) return move.account_id
  const active = accounts.find((a) => a.id === activeAccountId)
  const own = new Set<string>([activeAccountId])
  if (active?.linked_card_id) own.add(active.linked_card_id)
  for (const a of accounts) if (a.linked_card_id === activeAccountId) own.add(a.id)
  if (!own.has(move.account_id)) return move.account_id
  const other = move.transfer_to_account_id
  return other && !own.has(other) ? other : null
}
