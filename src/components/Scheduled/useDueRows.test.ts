import { createElement, useState } from 'react'
import { renderToString } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { useDueRows } from './useDueRows'

/** Renders the hook twice, like any state change on the page does. */
function Probe({ enabled }: { enabled: boolean }) {
  const [renders, setRenders] = useState(1)
  const { rows } = useDueRows({}, enabled)
  if (renders === 1) setRenders(2)
  return createElement('p', null, `rows:${rows.length}`)
}

const render = (enabled: boolean) =>
  renderToString(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Probe, { enabled })))

// Regression (#326): without data, every render made a new empty list, which looked like a change
// and rendered again without end. Inicio, Cuentas and Movimientos all crashed.
describe('useDueRows without data', () => {
  it('settles where the dates are not shown (Inicio, Cuentas)', () => {
    expect(render(false)).toContain('rows:0')
  })

  it('settles while the dates load (Movimientos)', () => {
    expect(render(true)).toContain('rows:0')
  })
})
