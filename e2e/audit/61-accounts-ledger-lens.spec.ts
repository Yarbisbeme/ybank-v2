import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Cuentas, component 2b "libreta viva" (owner approved 2026-12-08): a ledger row is a door to its
// movements. Tapping it filters Movimientos to that kind this month, and the list adds up to the
// figure tapped (list_transactions counts like the ledger, backend #223). Nothing pushes the
// content: no chips, the header keeps its height. Scenarios:
// ybank-buzon/maquetas/cuentas-2b-libreta-viva/escenarios.md. Requires 01 (audit user).

const CHECKING = 'Lente nómina QA'
const SAVINGS = 'Lente ahorro QA'
const CARD = 'Lente tarjeta QA'
const NAMES = [CHECKING, SAVINGS, CARD]
const TODAY = 'public.today_rd()'
const LAST_MONTH = `(date_trunc('month', public.today_rd()) - interval '10 days')::date`
// The first of last month: always before "this date last month", so the phone's month bar shows
// whatever today is (it hides when last month had spent nothing by this date).
const LAST_MONTH_START = `(date_trunc('month', public.today_rd()) - interval '1 month')::date`

let ids: Record<'checking' | 'savings' | 'card', string>

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`update profiles set language = 'es' where id = '${userId}'`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  const names = NAMES.map((n) => `'${n}'`).join(', ')
  const owned = `(select id from accounts where user_id = '${userId}' and name in (${names}))`
  sql(`delete from transactions where account_id in ${owned} or transfer_to_account_id in ${owned}`)
  sql(`delete from accounts where user_id = '${userId}' and name in (${names})`)
  const account = (name: string, type: string, balance: number, limit = 'null') =>
    sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
         values ('${userId}', ${bank}, '${name}', '${type}', 'DOP', ${limit}, ${balance}, ${balance}) returning id`).split('\n')[0]
  const checking = account(CHECKING, 'checking', 100000)
  const savings = account(SAVINGS, 'savings', 100000)
  const card = account(CARD, 'credit_card', 0, '100000')
  const move = (acc: string, type: string, amount: number, date: string, to = 'null') =>
    sql(`insert into transactions (user_id, account_id, transfer_to_account_id, type, amount, description, date)
         values ('${userId}', '${acc}', ${to}, '${type}', ${amount}, 'Lente QA ${type} ${amount}', ${date})`)
  move(checking, 'income', 65000, TODAY)
  move(checking, 'expense', 30000, TODAY)
  move(checking, 'expense', 8450, TODAY)
  move(checking, 'expense', 3700, LAST_MONTH_START) // another month: never in the lens
  move(checking, 'expense', 40000, LAST_MONTH) // another month: never in the lens
  move(checking, 'transfer', 40000, TODAY, `'${savings}'`)
  move(savings, 'expense', 2700, TODAY)
  move(card, 'expense', 9870, TODAY)
  return { checking, savings, card }
}

const panel = (page: Page) => page.getByTestId('account-panel').filter({ visible: true }).first()
const movements = (page: Page) => page.getByTestId('accounts-movements')
const header = (page: Page) => movements(page).locator('h2').first().locator('xpath=../..')

/** What the shown movement rows add up to (absolute amounts). */
async function listSum(page: Page) {
  const rows = movements(page).getByTestId('move-row')
  const amounts = await rows.evaluateAll((els) => els.map((el) => Math.abs(Number(el.getAttribute('data-amount')))))
  return Math.round(amounts.reduce((a, b) => a + b, 0) * 100) / 100
}

async function open(page: Page, id: string) {
  await page.goto(`/accounts?accountId=${id}`)
  await expect(panel(page)).toBeVisible()
}

test.describe.serial('Cuentas: libreta viva (componente 2b)', () => {
  test.beforeAll(() => {
    ids = setup()
  })

  test('tocar "Gastos" filtra Movimientos a los gastos del mes y suman la cifra', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await open(page, ids.checking)

    const before = await header(page).evaluate((el) => Math.round(el.getBoundingClientRect().height))
    const spend = panel(page).getByTestId('month-ledger-row-expense')
    await expect(spend).toHaveAttribute('aria-pressed', 'false')
    await spend.click()

    await expect(spend).toHaveAttribute('aria-pressed', 'true')
    await expect(movements(page).getByTestId('accounts-movements-title')).toHaveAttribute('data-lens', 'expense')
    await expect(movements(page).getByTestId('move-row')).toHaveCount(2)
    expect(await listSum(page)).toBe(38450)
    // Nothing pushes the content: same header height, no filter chips.
    expect(await header(page).evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBe(before)
    await expect(page.getByRole('region', { name: /filtros activos/i })).toHaveCount(0)
    // The panel did not scroll inside itself.
    expect(await panel(page).evaluate((el) => el.scrollTop)).toBe(0)
    await snap(page, '185-accounts-lens-expense', errors)
  })

  test('tocar otra vez la fila quita el filtro', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await open(page, ids.checking)
    const spend = panel(page).getByTestId('month-ledger-row-expense')
    await spend.click()
    await expect(spend).toHaveAttribute('aria-pressed', 'true')
    await spend.click()
    await expect(spend).toHaveAttribute('aria-pressed', 'false')
    await expect(movements(page).getByTestId('accounts-movements-title')).toHaveCount(0)
  })

  test('traspasos: la lista muestra el traspaso del mes y suma lo que dice la fila', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await open(page, ids.checking)
    await panel(page).getByTestId('month-ledger-row-transfer').click()
    await expect(movements(page).getByTestId('move-row')).toHaveCount(1)
    expect(await listSum(page)).toBe(40000)
  })

  test('el filtro acompaña al deslizar: ahorro muestra sus gastos, la tarjeta sus consumos', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await open(page, ids.checking)
    await panel(page).getByTestId('month-ledger-row-expense').click()
    await expect(movements(page).getByTestId('move-row')).toHaveCount(2)

    // Client-side navigation keeps the store, as a swipe does.
    await page.evaluate((id) => {
      const url = new URL(window.location.href)
      url.searchParams.set('accountId', id)
      window.history.pushState(null, '', url)
    }, ids.savings)
    await expect(panel(page).getByTestId('month-ledger-row-expense')).toHaveAttribute('aria-pressed', 'true')
    await expect(movements(page).getByTestId('move-row')).toHaveCount(1)
    expect(await listSum(page)).toBe(2700)

    await page.evaluate((id) => {
      const url = new URL(window.location.href)
      url.searchParams.set('accountId', id)
      window.history.pushState(null, '', url)
    }, ids.card)
    const cardRow = panel(page).getByTestId('credit-month-spend-row')
    await expect(cardRow).toHaveAttribute('aria-pressed', 'true')
    await expect(movements(page).getByTestId('accounts-movements-title')).toHaveAttribute('data-kind', 'cardExpense')
    await expect(movements(page).getByTestId('move-row')).toHaveCount(1)
    expect(await listSum(page)).toBe(9870)
    await snap(page, '186-accounts-lens-card', errors)
  })

  test('móvil 320: textos cortos, filas de 32 px y sin desborde', async ({ page }) => {
    const errors = watch(page)
    // A phone short enough that the list starts under the bottom nav, which is what this test
    // needs: with the archived accounts moved under the list (Cuentas critique point 7), the
    // panel ends higher and a 720 px screen already shows the list's title.
    const H = 680
    await page.setViewportSize({ width: 320, height: H })
    await signIn(page)
    await open(page, ids.checking)
    const transfer = panel(page).getByTestId('month-ledger-row-transfer')
    // Before: the list's title is at the fold, under the bottom nav.
    const titleTop = () => movements(page).locator('h2').first().evaluate((el) => el.getBoundingClientRect().top)
    expect(await titleTop()).toBeGreaterThan(H - 120)
    await transfer.click()
    await expect(transfer).toHaveAttribute('aria-pressed', 'true')
    // Phones show income and spending as the month's figures above; transfers keep a 32 px row.
    expect(await transfer.evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBe(32)
    for (const id of ['month-ledger-out', 'month-ledger-in']) {
      await expect(panel(page).getByTestId(id)).toBeVisible()
    }
    await expect(movements(page).getByTestId('accounts-movements-title')).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBe(0)
    // The list was below the fold: the tap brought its title on screen (the app scrolls in its shell).
    await expect(movements(page).getByTestId('accounts-movements-title')).toBeInViewport({ ratio: 1 })
    await expect.poll(titleTop).toBeLessThan(H - 120)
    await expect(movements(page).getByTestId('move-row').first()).toBeInViewport()
    await snap(page, '187-accounts-lens-narrow', errors)
  })
})
