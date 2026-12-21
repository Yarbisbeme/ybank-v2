import { test } from '@playwright/test'
import { signIn } from './helpers'

// TEMPORARY diagnostic (not to be merged): which blocks of Inicio change height after the recent
// activity rows are already on screen.

test.setTimeout(600_000)

test('diag: Inicio blocks while loading', async ({ browser }) => {
  const use = { locale: 'es-DO', timezoneId: 'America/Santo_Domingo', viewport: { width: 1440, height: 900 }, baseURL: test.info().project.use.baseURL }
  for (let round = 1; round <= 8; round++) {
    const context = await browser.newContext(use)
    const page = await context.newPage()
    await page.addInitScript(() => {
      const w = window as unknown as { __diag: string[] }
      w.__diag = []
      const start = performance.now()
      let last = ''
      const label = (el: Element, i: number) =>
        el.getAttribute('data-testid') ?? el.getAttribute('data-tour') ?? el.getAttribute('aria-label') ?? `${el.tagName.toLowerCase()}${i}`
      const tick = () => {
        const root = document.querySelector('#main-content > div > div') ?? document.querySelector('#main-content > div')
        const parts: string[] = []
        if (root && location.pathname === '/dashboard') {
          Array.from(root.children).forEach((child, i) => {
            const b = child.getBoundingClientRect()
            const inner = Array.from(child.children).map((g, j) => `${label(g, j)}:${Math.round(g.getBoundingClientRect().height)}`).join(' ')
            parts.push(`[${label(child, i)} y${Math.round(b.top)} h${Math.round(b.height)} | ${inner}]`)
          })
        }
        const firstRow = document.querySelector('[data-testid="move-row"]')?.getBoundingClientRect().top
        const state = `${location.pathname} row1@${firstRow === undefined ? '-' : Math.round(firstRow)} ${parts.join(' ')}`
        if (state !== last) {
          w.__diag.push(`${Math.round(performance.now() - start)}ms ${state}`)
          last = state
        }
        if (performance.now() - start < 8_000) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await signIn(page)
    await page.waitForTimeout(4_000) // diagnostic only: let everything arrive
    const diag = await page.evaluate(() => (window as unknown as { __diag: string[] }).__diag)
    console.log(`DIAG round ${round}\n  ${diag.filter((l) => l.includes('/dashboard')).join('\n  ')}`)
    await context.close()
  }
})
