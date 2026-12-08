/**
 * Cuentas on mobile: the panel takes its content's height (no empty gap). When the person
 * switches account the new height animates; the panel appearing, a reload or a refetch with
 * nobody switching never animate (animate changes, never presence).
 */

/** After a switch, the new account's figures may take a moment to load: keep animating that long. */
export const HEIGHT_CHANGE_WINDOW_MS = 1500

export function shouldAnimateHeight({
  firstMeasure,
  changedAt,
  now,
}: {
  firstMeasure: boolean
  /** When the person last switched account (ms), or null if they have not. */
  changedAt: number | null
  now: number
}): boolean {
  if (firstMeasure || changedAt === null) return false
  return now - changedAt <= HEIGHT_CHANGE_WINDOW_MS
}
