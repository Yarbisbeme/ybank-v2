/**
 * The «Disponible» field of a credit card never takes a minus sign: past the limit the person says
 * so with «Me pasé del límite» and types by how much, as the card face says it in words (owner
 * 2026-12-20). The form keeps the signed value (available - limit is the balance the DB stores);
 * these helpers translate between it and what the field shows.
 */

/** What the field shows for the signed available it holds. */
export function availableFieldText(signed: string, overLimit: boolean): string {
  return overLimit ? signed.replace(/^-/, '') : signed
}

/** The signed available for what was typed: past the limit, the amount typed is what is left below zero. */
export function signedAvailableText(typed: string, overLimit: boolean): string {
  if (!overLimit || typed === '' || Number(typed) === 0) return typed
  return `-${typed}`
}

/** A card that already owes more than its limit opens with «Me pasé del límite» on. */
export function opensOverLimit(storedAvailable: number | null): boolean {
  return storedAvailable !== null && storedAvailable < 0
}
