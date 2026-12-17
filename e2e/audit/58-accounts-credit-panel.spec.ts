import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Cuentas, component 1 (owner, 2026-12-08): the credit card panel keeps one height whatever the
// card or its state, so Movimientos never jumps when you swipe cards; "Importar estado" and
// "Nueva" are icon actions with a name and a tooltip. Requires 01 (audit user).

const DUE = 'Panel vence QA'
const DUE_USD = 'Panel vence US QA'
const NO_DAYS = 'Panel sin días QA'
const NO_LIMIT = 'Panel sin límite QA'
const SAVINGS = 'Panel ahorro QA'
const NAMES = [DUE, DUE_USD, NO_DAYS, NO_LIMIT, SAVINGS]

// Cutoff 3 days ago, due in 6 days, whatever today is (day_in_month clamps short months).
const CUTOFF_DAY = `extract(day from public.today_rd() - 3)::int`
const PAYOFF_DAY = `extract(day from public.today_rd() + 6)::int`

let ids: Record<'due' | 'noDays' | 'noLimit' | 'savings', string>

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  const names = NAMES.map((n) => `'${n}'`).join(', ')
  sql(`delete from transactions where account_id in (select id from accounts where user_id = '${userId}' and name in (${names}))`)
  sql(`delete from accounts where user_id = '${userId}' and name in (${names})`)
  const insert = (fields: string) =>
    sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, payoff_day)
         values ('${userId}', ${fields}) returning id`).split('\n')[0]
  const due = insert(`${bank}, '${DUE}', 'credit_card', 'DOP', 100000, -12000, -12000, ${CUTOFF_DAY}, ${PAYOFF_DAY}`)
  const usd = insert(`${bank}, '${DUE_USD}', 'credit_card', 'USD', null, -140, -140, null, null`)
  sql(`update accounts set linked_card_id = '${due}' where id = '${usd}'`)
  // A card that already existed before its last cutoff: its statement is computed from the history
  // (a card added after its cutoff has an unknown statement, doc 09 K1).
  sql(`update accounts set history_from = public.today_rd() - 90 where id = '${due}'`)
  const noDays = insert(`${bank}, '${NO_DAYS}', 'credit_card', 'DOP', 30000, -500, -500, null, null`)
  const noLimit = insert(`${bank}, '${NO_LIMIT}', 'credit_card', 'DOP', null, -800, -800, ${CUTOFF_DAY}, ${PAYOFF_DAY}`)
  const savings = insert(`${bank}, '${SAVINGS}', 'savings', 'DOP', null, 5000, 5000, null, null`)
  // The tallest common case: a dual card with something to categorize (after the cutoff, so the
  // statement stays DOP 12,000.00).
  sql(`insert into transactions (user_id, account_id, type, amount, description, date)
       values ('${userId}', '${due}', 'expense', 100, 'Sin categoría QA', public.today_rd())`)
  return { due, noDays, noLimit, savings }
}

const panel = (page: Page) => page.getByTestId('account-panel').filter({ visible: true }).first()

/** Panel height, where Movimientos starts, and whether anything inside the panel is cut. */
async function measure(page: Page, id: string) {
  await page.goto(`/accounts?accountId=${id}`)
  await expect(page.getByTestId('card-stack')).toBeVisible()
  await expect(page.getByTestId('accounts-stage-loading')).toHaveCount(0)
  await expect(panel(page)).toBeVisible()
  await expect(page.getByTestId('next-payment-loading')).toHaveCount(0)
  await expect(page.getByTestId('accounts-movements')).toBeVisible()
  return panel(page).evaluate((el) => {
    const moves = document.querySelector('[data-testid="accounts-movements"]')!
    const box = el.getBoundingClientRect()
    return {
      height: Math.round(box.height),
      movesTop: Math.round(moves.getBoundingClientRect().top + window.scrollY),
      /** Space between the panel's end and Movimientos. */
      gap: Math.round(moves.getBoundingClientRect().top - box.bottom),
      clipped: el.scrollHeight - el.clientHeight,
    }
  })
}

async function expectStable(page: Page) {
  const rows = []
  for (const id of [ids.due, ids.noDays, ids.noLimit, ids.savings]) rows.push(await measure(page, id))
  for (const row of rows) {
    expect(row.height, JSON.stringify(rows)).toBe(rows[0].height)
    expect(row.movesTop, JSON.stringify(rows)).toBe(rows[0].movesTop)
    expect(row.clipped, 'nothing in the panel is cut').toBeLessThanOrEqual(0)
  }
}

test.describe.serial('Cuentas: panel de crédito (componente 1)', () => {
  test.beforeAll(() => {
    ids = setup()
  })

  test('escritorio: el panel y Movimientos no se mueven al cambiar de tarjeta', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await expectStable(page)
    await page.goto(`/accounts?accountId=${ids.due}`)
    // Dual card: both amounts, pesos first; nobody recorded a minimum, so it asks for it.
    await expect(panel(page).getByTestId('next-payment-pending-DOP')).toHaveText('DOP 12,000.00')
    await expect(panel(page).getByTestId('next-payment-pending-USD')).toHaveText('USD 140.00')
    await expect(panel(page).getByRole('button', { name: 'Anotar pago mínimo en USD' })).toBeVisible()
    // The limit use converts the dollars: approximate.
    await expect(panel(page).getByTestId('credit-usage')).toContainText('≈')
    await expect(panel(page).locator('[data-changed]')).toHaveCount(0)
    await snap(page, '170-accounts-credit-panel-desktop', errors)
  })

  test('móvil: el panel mide lo que su contenido, sin hueco antes de Movimientos', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const errors = watch(page)
    await signIn(page)
    const due = await measure(page, ids.due)
    const savings = await measure(page, ids.savings)
    const rows = JSON.stringify({ due, savings })
    // No empty space is reserved: the gap after a tall and a short panel is the same, and
    // Movimientos rises exactly by the height the panel lost. (The gap itself depends on what
    // sits between, e.g. the archived accounts other specs leave, so it is not pinned.)
    expect(savings.gap, rows).toBe(due.gap)
    expect(savings.movesTop, rows).toBeLessThan(due.movesTop)
    expect(due.movesTop - savings.movesTop, rows).toBe(due.height - savings.height)
    expect(due.clipped, 'nothing in the panel is cut').toBeLessThanOrEqual(0)
    await snap(page, '171-accounts-credit-panel-mobile', errors)
  })

  test('móvil: cambiar de cuenta anima el alto; abrir la página no', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    // Savings (short panel) is the last of these accounts; the one before it is the card without
    // a limit, whose panel is taller.
    await page.goto(`/accounts?accountId=${ids.savings}`)
    const frame = page.getByTestId('smooth-height')
    await expect(panel(page).getByTestId(/^month-ledger/).first()).toBeVisible()
    await expect(frame).not.toHaveAttribute('data-animating')
    const short = await frame.evaluate((el) => el.getBoundingClientRect().height)

    await page.getByRole('button', { name: 'Tarjeta anterior' }).click()
    await expect(panel(page).getByTestId('credit-no-limit')).toBeVisible()
    await expect(frame).toHaveAttribute('data-animating', '')
    await expect.poll(() => frame.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(short)
  })

  test('sin límite: lo dice y ofrece anotarlo, sin inventar un uso', async ({ page }) => {
    await signIn(page)
    await page.goto(`/accounts?accountId=${ids.noLimit}`)
    const noLimit = panel(page).getByTestId('credit-no-limit')
    await expect(noLimit).toBeVisible()
    await expect(panel(page).getByRole('meter')).toHaveCount(0)
  })

  test('Importar estado y Nueva son iconos con nombre y tooltip', async ({ page }) => {
    await signIn(page)
    await page.goto(`/accounts?accountId=${ids.due}`)
    const importBtn = page.getByTestId('accounts-import-statement')
    const newBtn = page.getByTestId('accounts-new')
    await expect(importBtn).toHaveAccessibleName('Importar estado de cuenta')
    await expect(newBtn).toHaveAccessibleName('Nueva tarjeta')
    await importBtn.hover()
    await expect(page.getByTestId('accounts-import-statement-tooltip')).toBeVisible()
    await newBtn.focus()
    await expect(page.getByTestId('accounts-new-tooltip')).toBeVisible()
    await newBtn.click()
    await expect(page.getByRole('dialog')).toBeVisible()
  })
})
