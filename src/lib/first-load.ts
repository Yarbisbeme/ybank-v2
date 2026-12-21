/**
 * A query still waiting for its first answer: what it fills has not arrived yet, so the screen may
 * still change size. A refresh of data already on screen does not count, and neither does a query
 * paused offline (it is not asking anything). The shell marks <main> with it (data-loading), so an
 * end-to-end test can wait for the screen to finish arriving before it taps (e2e/audit/helpers.ts).
 */
export function isFirstLoad(query: { state: { status: string; fetchStatus: string } }): boolean {
  return query.state.status === 'pending' && query.state.fetchStatus === 'fetching'
}
