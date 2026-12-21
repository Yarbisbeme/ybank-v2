import type { CSSProperties } from 'react';
import { getAccountCardStyle, getCardBackgroundStyle } from './y-card';

/** The fields of an account a card mark reads: its colours and how its card is painted. */
export interface CardMarkAccount {
  id: string;
  linked_card_id?: string | null;
  color?: string | null;
  card_base?: string | null;
  card_finish?: string | null;
  color_secondary?: string | null;
  institution?: { brand_color_primary?: string | null; brand_color_secondary?: string | null } | null;
}

/**
 * The surface of a movement's card mark: a small swatch painted like the card the movement
 * belongs to (owner approved the direction on 2026-12-19, rule 5: "cada movimiento lleva la seña
 * de su tarjeta"). The dollar side of a two-currency card wears its card's colours. Null when the
 * account is not known yet (or on the landing page): the row draws a neutral mark.
 */
export function cardMarkStyle(accountId: string, accounts: readonly CardMarkAccount[]): CSSProperties | null {
  const own = accounts.find((a) => a.id === accountId)
  const card = own?.linked_card_id ? (accounts.find((a) => a.id === own.linked_card_id) ?? own) : own
  if (!card) return null
  const color = card.color || card.institution?.brand_color_primary
  if (!color) return null
  const style = getAccountCardStyle(card)
  return getCardBackgroundStyle({ base: style.base, color, secondaryColor: style.secondaryColor, finish: style.finish })
}
