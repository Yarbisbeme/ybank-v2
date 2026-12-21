import { test, expect, type Page } from '@playwright/test'

import { auditUser, moveRow, signIn, sql } from './helpers'

// TEMPORARY diagnostic (not to be merged): repeats what 03 does (edit an expense on one page, then
// open a transfer's receipt from Inicio on a new page) and prints the page whenever it does not open.

test.setTimeout(600_000)

async function tryOpen(page: Page, title: string, round: number, edit?: { id: string; amount: number }) {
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
      const gs = document.querySelector('[data-testid="getting-started"]')?.getBoundingClientRect()
      const gsText = gs ? `gs@${Math.round(gs.top)}h${Math.round(gs.height)}` : 'gs-none'
      const state = `${location.pathname} rows[${desc}] ${gsText} sheets=${sheets} scrollY=${Math.round(window.scrollY)} h=${document.documentElement.scrollHeight}`
      if (state !== last) {
        w.__diag.push(`${Math.round(performance.now() - start)}ms ${state}`)
        last = state
      }
      if (performance.now() - start < 30_000) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    for (const type of ['pointerdown', 'pointerup', 'click']) {
      document.addEventListener(type, (e) => {
        const el = e.target as HTMLElement
        const me = e as MouseEvent
        w.__diag.push(`${Math.round(performance.now() - start)}ms ${type} at ${me.clientX},${me.clientY} on <${el.tagName.toLowerCase()} testid=${el.closest('[data-testid]')?.getAttribute('data-testid')} title=${el.closest('[data-testid="move-row"]')?.querySelector('[data-testid="move-row-title"]')?.textContent ?? ''}>`)
      }, true)
    }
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
    console.log(`DIAG round ${round} ${title}: opened${events.length ? ' events: ' + events.join(' | ') : ''}`)
    if (edit) {
      await page.getByTestId('receipt-edit').click()
      await page.locator('#tx-amount').last().fill(String(edit.amount))
      await page.locator('button[type="submit"][form="tx-form"]').click()
      await expect.poll(() => Number(sql(`select amount from transactions where id = '${edit.id}'`)), { timeout: 15_000 }).toBe(edit.amount)
    }
  }
  return opened
}

const A = 'Nómina'
const B = 'Efectivo'
let userId = ''
const ids: Record<string, string> = {}

function clear() {
  sql(`delete from transactions where user_id = '${userId}' and description like 'Sonda % QA'`)
}

test.describe.serial('probe', () => {
  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    clear()
    for (const name of [A, B]) ids[name] = sql(`select id from accounts where user_id = '${userId}' and name = '${name}'`)
    // As the app saves them (save_transaction adds the transfer's automatic item).
    const save = (tx: string) => sql(`select set_config('request.jwt.claims', json_build_object('sub', '${userId}', 'role', 'authenticated')::text, false), public.save_transaction(${tx})`).split('|').pop()!
    ids.gasto = save(`jsonb_build_object('type', 'expense', 'account_id', '${ids[A]}', 'amount', 1500, 'date', public.today_rd(), 'description', 'Sonda gasto QA')`)
    ids.traspaso = save(`jsonb_build_object('type', 'transfer', 'account_id', '${ids[A]}', 'transfer_to_account_id', '${ids[B]}', 'amount', 1000, 'date', public.today_rd(), 'description', 'Sonda traspaso QA')`)
  })
  test.afterAll(clear)

  test('diag: after an edit, the transfer receipt opens from Inicio every time', async ({ browser }) => {
    const results: string[] = []
    const use = { locale: 'es-DO', timezoneId: 'America/Santo_Domingo', viewport: { width: 1440, height: 900 }, baseURL: test.info().project.use.baseURL }
    for (let round = 1; round <= 14; round++) {
      const a = await browser.newContext(use)
      results.push(`g${round}:${await tryOpen(await a.newPage(), 'Sonda gasto QA', round, { id: ids.gasto, amount: round % 2 ? 2000 : 1500 }) ? 'ok' : 'FAIL'}`)
      await a.close()
      const b = await browser.newContext(use)
      results.push(`r${round}:${await tryOpen(await b.newPage(), 'Sonda traspaso QA', round) ? 'ok' : 'FAIL'}`)
      await b.close()
    }
    console.log(`DIAG summary ${results.join(' ')}`)
    expect(results.filter((r) => r.endsWith('FAIL'))).toEqual([])
  })
})
