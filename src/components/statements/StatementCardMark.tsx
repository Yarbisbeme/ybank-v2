'use client'

import type { CSSProperties } from 'react'
import { getCardBackgroundStyle, resolveCardHex, type CardBase, type CardFinish } from '@/components/organisms'
import { cn } from '@/lib/utils'

export interface StatementCardMarkProps {
  color?: string | null
  secondaryColor?: string | null
  base?: CardBase
  finish?: CardFinish
  /** A card that does not exist in YBank yet: its bank's dashed outline and wash, no fill. */
  unborn?: boolean
  /** An archived card: its surface, asleep (grey), as in "Cuentas archivadas". */
  dormant?: boolean
  className?: string
}

/**
 * The person's card in miniature, in place of the bank logo of the import header (owner,
 * 2026-12-09): the same surface as YCard (colour, base, finish), without its words, which would be
 * unreadable at this size.
 */
export function StatementCardMark({
  color,
  secondaryColor,
  base = 'materia',
  finish = 'mate',
  unborn = false,
  dormant = false,
  className,
}: StatementCardMarkProps) {
  return (
    <span
      aria-hidden="true"
      data-testid="statement-card-mark"
      data-unborn={unborn ? 'true' : undefined}
      data-dormant={dormant ? 'true' : undefined}
      style={
        unborn
          ? ({ '--unborn-color': resolveCardHex(color) } as CSSProperties)
          : getCardBackgroundStyle({ base, color, secondaryColor, finish })
      }
      className={cn(
        'block w-11.5 shrink-0 aspect-iso-card rounded-chip',
        unborn && 'y2-unborn',
        dormant && 'y2-card-dormancy',
        className,
      )}
    />
  )
}
