import { test, expect, type Page } from '@playwright/test'
import { moveRow, signIn } from './helpers'

// TEMPORARY diagnostic (not to be merged): opens the transfer's receipt from Inicio many times, the
// way 03 does, and prints what the page looked like whenever the receipt did not open.

test.setTimeout(600_000)

async function tryOpen(page: Page, title: string, round: number) {
  const events: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') events.push(`console.${m.type()}: ${m.text().slice(0, 300)}`) })
  page.on('pageerror', (e) => events.push(`pageerror: ${e.message.slice(0, 300)}`))
  await page.addInitScript(() => {
    const w = window as unknown as { __diag: string[] }
    w.__diag = []
    const start = performance.now()
    let last = ''
    const tick = () => {
      const rows = Array.from(document.querySelectorAll('[data-testid="move-row"]'))
      const desc = rows.map((r) => {
        const b = r.getBoundingClientRect()
        const t = r.querySelector('[data-testid="move-row-title"]')?.textContent ?? ''
        const ghost = r.closest('[aria-hidden="true"]') ? 'G' : ''
        return `${t}${ghost}@${Math.round(b.top)}`
      }).join(',')
      const sheets = document.querySelectorAll('[data-testid="sheet-panel"]').length
      const state = `${location.pathname} rows[${desc}] sheets=${sheets} scrollY=${Math.round(window.scrollY)} h=${document.documentElement.scrollHeight}`
      if (state !== last) {
        w.__diag.push(`${Math.round(performance.now() - start)}ms ${state}`)
        last = state
      }
      if (performance.now() - start < 30_000) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    document.addEventListener('click', (e) => {
      const el = e.target as HTMLElement
      w.__diag.push(`${Math.round(performance.now() - start)}ms CLICK at ${e.clientX},${e.clientY} on <${el.tagName.toLowerCase()} testid=${el.closest('[data-testid]')?.getAttribute('data-testid')}> trusted=${e.isTrusted}`)
    }, true)
  })
  await signIn(page)
  const row = moveRow(page, title).first()
  await row.click()
  const opened = await page.getByTestId('receipt-edit').waitFor({ timeout: 8_000 }).then(() => true, () => false)
  if (!opened) {
    const diag = await page.evaluate(() => (window as unknown as { __diag: string[] }).__diag)
    const box = await row.boundingBox()
    console.log(`DIAG round ${round} ${title}: NOT OPENED url=${page.url()} rowBox=${JSON.stringify(box)}\n  ${diag.join('\n  ')}\n  events:\n  ${events.join('\n  ')}`)
  } else {
    console.log(`DIAG round ${round} ${title}: opened`)
  }
  return opened
}

test('diag: the transfer receipt opens from Inicio every time', async ({ browser }) => {
  const results: string[] = []
  for (let round = 1; round <= 12; round++) {
    for (const title of ['Audit traspaso', 'Audit ingreso']) {
      const context = await browser.newContext({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo', viewport: { width: 1440, height: 900 }, baseURL: test.info().project.use.baseURL })
      const page = await context.newPage()
      results.push(`${title}:${await tryOpen(page, title, round) ? 'ok' : 'FAIL'}`)
      await context.close()
    }
  }
  console.log(`DIAG summary ${results.join(' ')}`)
  expect(results.filter((r) => r.endsWith('FAIL'))).toEqual([])
})
