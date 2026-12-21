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
