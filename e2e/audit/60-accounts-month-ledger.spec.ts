import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Cuentas, component 2 (owner approved 2026-12-08): the month of a savings, checking or cash
// account as a ledger. How much the balance went up or down leads; income, spending and
// transfers between your own accounts follow, so a transfer into savings is never income.
// Scenarios: ybank-buzon/maquetas/cuentas-2-libreta/escenarios.md. Requires 01 (audit user).

const CHECKING = 'Libreta nómina QA'
const SAVINGS = 'Libreta ahorro QA'
const QUIET = 'Libreta quieta QA'
const NAMES = [CHECKING, SAVINGS, QUIET]
const TODAY = 'public.today_rd()'
const LAST_MONTH = `(date_trunc('month', public.today_rd()) - interval '10 days')::date`
// The first of last month: always before "this date last month", so the pace bar has a mark.
const LAST_MONTH_START = `(date_trunc('month', public.today_rd()) - interval '1 month')::date`

let ids: Record<'checking' | 'savings' | 'quiet', string>

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`update profiles set language = 'es' where id = '${userId}'`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  const names = NAMES.map((n) => `'${n}'`).join(', ')
  const owned = `(select id from accounts where user_id = '${userId}' and name in (${names}))`
  sql(`delete from transactions where account_id in ${owned} or transfer_to_account_id in ${owned}`)
  sql(`delete from accounts where user_id = '${userId}' and name in (${names})`)
  const account = (name: string, type: string) =>
    sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
         values ('${userId}', ${bank}, '${name}', '${type}', 'DOP', 100000, 100000) returning id`).split('\n')[0]
  const checking = account(CHECKING, 'checking')
  const savings = account(SAVINGS, 'savings')
  const quiet = account(QUIET, 'savings')
  const move = (acc: string, type: string, amount: number, date: string, to = 'null') =>
    sql(`insert into transactions (user_id, account_id, transfer_to_account_id, type, amount, description, date)
         values ('${userId}', '${acc}', ${to}, '${type}', ${amount}, 'Libreta QA ${type}', ${date})`)
  move(checking, 'income', 65000, TODAY)
  move(checking, 'expense', 38450, TODAY)
  move(checking, 'expense', 3700, LAST_MONTH_START)
  move(checking, 'expense', 40000, LAST_MONTH)
  move(checking, 'transfer', 40000, TODAY, `'${savings}'`)
  move(savings, 'expense', 2700, TODAY)
  move(quiet, 'expense', 500, LAST_MONTH)
  return { checking, savings, quiet }
}

const panel = (page: Page) => page.getByTestId('account-panel').filter({ visible: true }).first()

async function open(page: Page, id: string) {
  await page.goto(`/accounts?accountId=${id}`)
  await expect(panel(page)).toBeVisible()
}

test.describe.serial('Cuentas: libreta del mes (componente 2)', () => {
  test.beforeAll(() => {
    ids = setup()
  })

  test('el saldo bajó: manda el resultado, en tinta, y la libreta separa ingresos, gastos y traspasos', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await open(page, ids.checking)

    const net = panel(page).getByTestId('month-ledger-net')
    await expect(net).toHaveText('− DOP 13,450.00')
    await expect(net).toHaveAttribute('data-direction', 'down')
    await expect(net).not.toHaveClass(/text-credit/)
    await expect(panel(page).getByTestId('month-ledger-income')).toHaveText('+ DOP 65,000.00')
    await expect(panel(page).getByTestId('month-ledger-spend')).toHaveText('− DOP 38,450.00')
    // Transfers say their way in words ("Pasaste a tus otras cuentas"), so the figure has no sign.
    const transfers = panel(page).getByTestId('month-ledger-transfers')
    await expect(transfers).toHaveText('DOP 40,000.00')
    await expect(transfers).toHaveAttribute('data-direction', 'out')
    await expect(panel(page).getByTestId('month-ledger-spend-delta')).toHaveAttribute('data-percent', '12')
    // No repeated last movement, no chained "·" (audit 2026-12-07, block 4D).
    await expect(panel(page)).not.toContainText('Último movimiento')
    await expect(panel(page)).not.toContainText('·')
    // Same height as the credit panel on desktop, so Movimientos never moves.
    expect(await panel(page).evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBe(380)
    await snap(page, '180-accounts-ledger-down', errors)
  })

  test('el saldo subió: un traspaso recibido no es ingreso', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await open(page, ids.savings)

    const net = panel(page).getByTestId('month-ledger-net')
    await expect(net).toHaveText('+ DOP 37,300.00')
    await expect(net).toHaveClass(/text-credit/)
    await expect(net).toHaveAttribute('data-direction', 'up')
    await expect(panel(page).getByTestId('month-ledger-income')).toHaveText('DOP 0.00')
    const transfers = panel(page).getByTestId('month-ledger-transfers')
    await expect(transfers).toHaveText('DOP 40,000.00')
    await expect(transfers).toHaveAttribute('data-direction', 'in')
    await snap(page, '181-accounts-ledger-up', errors)
  })

  test('teléfono: el mes como en Inicio, con Entró y Salió que filtran y la barra de lo que entró', async ({ page }) => {
    // Owner picked option A of the month mockup on 2026-12-25. Tablet and desktop keep the ledger.
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await open(page, ids.checking)
    const phone = panel(page).getByTestId('month-ledger-phone')
    await expect(phone).toBeVisible()
    const out = phone.getByTestId('month-ledger-out')
    const inn = phone.getByTestId('month-ledger-in')
    await expect(out).toHaveAttribute('data-value', '38450')
    await expect(inn).toHaveAttribute('data-value', '65000')
    // "Entró" at the left, "Salió" at the right, over the end of the bar that stands for it.
    // boundingBox() does not wait: read the boxes once both figures are on screen (dev CI on
    // 2026-12-25 read one while the panel was still coming in and got null).
    await expect(inn).toBeVisible()
    await expect(out).toBeVisible()
    await expect.poll(async () => {
      const [inBox, outBox] = [await inn.boundingBox(), await out.boundingBox()]
      return inBox && outBox ? inBox.x < outBox.x : null
    }).toBe(true)
    // The bar is the 65,000 that came in; the 38,450 that went out is 59.2 % of it, at the right.
    const flow = phone.getByTestId('month-ledger-flow')
    await expect(flow).toHaveAttribute('data-out', '59.2')
    await expect(flow).toHaveAttribute('data-kept', '40.8')
    await expect(flow).toHaveAttribute('data-overspent', 'false')
    // The second view puts this month's 38,450 next to all of last month (43,700), and the block
    // keeps its height when it switches (owner, 2026-12-25).
    const views = phone.getByTestId('month-ledger-views')
    await expect(views).toHaveAttribute('data-active-view', 'flow')
    await expect(views).toBeVisible()
    const before = (await views.boundingBox())!.height
    await phone.getByTestId('month-ledger-view-compare').click()
    await expect(views).toHaveAttribute('data-active-view', 'compare')
    const compare = phone.getByTestId('month-ledger-compare')
    await expect(compare).toBeVisible()
    await expect(compare).toHaveAttribute('data-current', '88')
    await expect(compare).toHaveAttribute('data-previous', '100')
    expect((await views.boundingBox())!.height).toBe(before)
    await expect(flow).toBeHidden()
    await phone.getByTestId('month-ledger-view-flow').click()
    await expect(views).toHaveAttribute('data-active-view', 'flow')
    // Each amount on one line, inside the screen.
    for (const id of ['month-ledger-out', 'month-ledger-in']) {
      const fig = await phone.getByTestId(id).evaluate((el) => {
        const amount = el.querySelector('.money-l') as HTMLElement
        const box = amount.getBoundingClientRect()
        return { lines: Math.round(box.height / parseFloat(getComputedStyle(amount).lineHeight)), right: box.right }
      })
      expect(fig.lines, id).toBe(1)
      expect(fig.right, id).toBeLessThanOrEqual(390)
    }
    // The desktop ledger stays off the phone; transfers keep their own row.
    await expect(panel(page).getByTestId('month-ledger-net')).toBeHidden()
    await expect(panel(page).getByTestId('month-ledger-row-income')).toBeHidden()
    await expect(panel(page).getByTestId('month-ledger-row-expense')).toBeHidden()
    await expect(panel(page).getByTestId('month-ledger-row-transfer')).toBeVisible()
    // "Salió" is a door to its movements, like the row it replaces.
    await out.click()
    await expect(out).toHaveAttribute('aria-pressed', 'true')
    await out.click()
    await expect(out).toHaveAttribute('aria-pressed', 'false')
    await snap(page, '188-accounts-month-phone', errors)
  })

  test('tema oscuro: el resultado que sube usa el credit oscuro', async ({ page }) => {
    const errors = watch(page)
    const { email } = auditUser()
    const where = `id = (select id from auth.users where email = '${email}')`
    const theme = sql(`select coalesce(theme_preference, '') from profiles where ${where}`)
    sql(`update profiles set theme_preference = 'dark' where ${where}`)
    try {
      // The balance's result is the tablet and desktop ledger; phones show the month as on Inicio.
      await page.setViewportSize({ width: 1024, height: 844 })
      await signIn(page)
      await open(page, ids.savings)
      const net = panel(page).getByTestId('month-ledger-net')
      await expect(net).toHaveText('+ DOP 37,300.00')
      // --credit in dark is #47cd89.
      await expect(net).toHaveCSS('color', 'rgb(71, 205, 137)')
      await snap(page, '184-accounts-ledger-dark-mobile', errors)
    } finally {
      sql(`update profiles set theme_preference = ${theme ? `'${theme}'` : 'null'} where ${where}`)
    }
  })

  test('mes sin movimientos: lo dice, sin un DOP 0.00 inventado', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await open(page, ids.quiet)

    const empty = panel(page).getByTestId('month-ledger-empty')
    await expect(empty).toBeVisible()
    // It names the day of the last movement, which is before this month.
    await expect(empty).toHaveAttribute('data-last-date', /^\d{4}-\d{2}-\d{2}$/)
    await expect(panel(page).getByTestId('month-ledger-net')).toHaveCount(0)
    await expect(panel(page)).not.toContainText('DOP 0.00')
    // Mobile: the panel is as tall as its content.
    expect(await panel(page).evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(380)
    await snap(page, '182-accounts-ledger-empty-mobile', errors)
  })

  test('cambiar de cuenta no anima ninguna cifra', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await open(page, ids.savings)
    await expect(panel(page).getByTestId('month-ledger-net')).toHaveText('+ DOP 37,300.00')
    await page.getByRole('button', { name: 'Tarjeta anterior' }).filter({ visible: true }).first().click()
    await expect(panel(page).getByTestId('month-ledger-net')).toHaveText('− DOP 13,450.00')
    await expect(panel(page).locator('[data-changed]')).toHaveCount(0)
  })

  test('si no se pudo leer el mes, lo dice y deja reintentar', async ({ page }) => {
    // The forced 500 logs a console error on purpose: errors are kept for the evidence only.
    const errors = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await page.route('**/rest/v1/rpc/account_month_metrics*', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }),
    )
    await open(page, ids.checking)
    const error = panel(page).getByTestId('month-ledger-error')
    await expect(error).toBeVisible({ timeout: 15000 })
    await expect(panel(page)).not.toContainText('DOP 0.00')

    await page.unroute('**/rest/v1/rpc/account_month_metrics*')
    await error.getByRole('button', { name: 'Reintentar' }).click()
    await expect(panel(page).getByTestId('month-ledger-net')).toHaveText('− DOP 13,450.00')
    await snap(page, '183-accounts-ledger-retry', errors)
  })
})

