'use client'

import { getCardBackgroundStyle, hexToWash, resolveCardHex, type CardBase, type CardFinish } from '@/components/organisms'
import { cn } from '@/lib/utils'

export interface StatementCardMarkProps {
  color?: string | null
  secondaryColor?: string | null
  base?: CardBase
  finish?: CardFinish
  /** A card that does not exist in YBank yet: its bank's dashed outline and wash, no fill. */
  unborn?: boolean
  className?: string
}

/**
 * The person's card in miniature, in place of the bank logo of the import header (owner,
 * 2026-12-09): the same surface as YCard (colour, base, finish), without its words, which would be
 * unreadable at this size.
 */
export function StatementCardMark({ color, secondaryColor, base = 'materia', finish = 'mate', unborn = false, className }: StatementCardMarkProps) {
  const hex = resolveCardHex(color)
  return (
    <span
      aria-hidden="true"
      data-testid="statement-card-mark"
      data-unborn={unborn ? 'true' : undefined}
      style={
        unborn
          ? { backgroundColor: hexToWash(hex, 0.14), outline: `1.5px dashed ${hex}`, outlineOffset: '-1.5px' }
          : getCardBackgroundStyle({ base, color, secondaryColor, finish })
      }
      className={cn('block w-11.5 shrink-0 aspect-iso-card rounded-chip', className)}
    />
  )
}
