// Movement form, origin by default (owner 2026-12-09): the movement leaves the card the person is
// looking at. Order: the account the button named, the card in focus (front of the carousel on
// Inicio, or the account open in Cuentas), the main account, else empty. Editing a movement or
// filling one from an email or a copy keeps its own account: nothing is guessed there.

export interface DefaultSourceInput {
  /** The account the button that opened the form named (e.g. a card's own "Registrar"). */
  requested: string | null | undefined
  inFocus: string | null
  primary: string | null | undefined
  /** Active accounts: one archived or deleted since is never proposed. */
  accounts: { id: string }[]
  transactionId: string | null | undefined
  hasInitialData: boolean
  reviewEmailId: string | null | undefined
}

export function defaultSourceAccountId(input: DefaultSourceInput): string | undefined {
  if (input.requested) return input.requested
  if (input.transactionId || input.hasInitialData || input.reviewEmailId) return undefined
  const active = (id: string | null | undefined) => Boolean(id) && input.accounts.some((a) => a.id === id)
  if (active(input.inFocus)) return input.inFocus!
  if (active(input.primary)) return input.primary!
  return undefined
}
