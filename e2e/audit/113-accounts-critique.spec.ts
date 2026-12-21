import { expect, test, type Page } from '@playwright/test'
import { auditUser, moveRowById, signIn, snap, sql, watch } from './helpers'

// Cuentas critique (owner approved all seven points on 2026-12-21, «Todos»): a card past its limit
// says so once, in amber; the rows that open movements keep their arrow; in one account's list a
// row carries a mark only when another account takes part; the archived accounts come last.
// Uses the audit user from 01 and accounts of its own (each CI part has its own data). UI found by
// data-testid only.

const OVER = 'Tarjeta pasada 113'
const MAIN = 'Cuenta principal 113'
const OTHER = 'Cuenta destino 113'
const SHUT = 'Cuenta cerrada 113'
// A cash account called like its type: the top corner must not say it twice.
const CASH = 'EFECTIVO'
const NAMES = [OVER, MAIN, OTHER, SHUT, CASH]
const SPEND = 'Gasto propio 113'
const MOVE = 'Traspaso 113'

let userId = ''
let ids: Record<'over' | 'main' | 'other' | 'spend' | 'move' | 'cash', string>

const clear = () => {
  const names = NAMES.map((n) => `'${n}'`).join(', ')
  const mine = `(select id from accounts where user_id = '${userId}' and name in (${names}))`
  sql(`delete from transactions where account_id in ${mine} or transfer_to_account_id in ${mine}`)
  sql(`delete from accounts where user_id = '${userId}' and name in (${names})`)
}

test.beforeAll(() => {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`update profiles set language = 'es' where id = '${userId}'`)
  clear()
  const account = (name: string, fields: string, values: string) =>
    sql(`insert into accounts (user_id, name, type, currency, ${fields})
         values ('${userId}', '${name}', ${values}) returning id`).split('\n')[0]
  const over = account(OVER, 'credit_limit, initial_balance, current_balance', `'credit_card', 'DOP', 19000, -20900, -20900`)
  const main = account(MAIN, 'initial_balance, current_balance, color', `'checking', 'DOP', 50000, 50000, '#2f5bea'`)
  const other = account(OTHER, 'initial_balance, current_balance, color', `'savings', 'DOP', 1000, 1000, '#2a9d8f'`)
  account(SHUT, 'initial_balance, current_balance, is_active', `'savings', 'DOP', 0, 0, false`)
  const cash = account(CASH, 'initial_balance, current_balance, color', `'cash', 'DOP', 650, 650, '#d0683d'`)
  // Its latest expense was three days ago; a later income is not spending.
  sql(`insert into transactions (user_id, account_id, type, amount, description, date)
    values ('${userId}', '${cash}', 'expense', 113, 'Efectivo gasto 113', public.today_rd() - 3),
           ('${userId}', '${cash}', 'income', 113, 'Efectivo ingreso 113', public.today_rd())`)
  const spend = sql(`insert into transactions (user_id, account_id, type, amount, description, date)
    values ('${userId}', '${main}', 'expense', 113, '${SPEND}', public.today_rd()) returning id`).split('\n')[0]
  const move = sql(`insert into transactions (user_id, account_id, transfer_to_account_id, type, amount, description, date)
    values ('${userId}', '${main}', '${other}', 'transfer', 1130, '${MOVE}', public.today_rd()) returning id`).split('\n')[0]
  ids = { over, main, other, spend, move, cash }
})

test.afterAll(() => {
  clear()
})

const panel = (page: Page) => page.getByTestId('account-panel').filter({ visible: true }).first()

test('una tarjeta pasada del límite lo dice una vez, en ámbar, sin un 100 % rojo', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto(`/accounts?accountId=${ids.over}`)
  const usage = panel(page).getByTestId('credit-usage')
  await expect(usage).toHaveAttribute('data-over', 'true')
  await expect(usage.getByTestId('credit-over-limit')).toBeVisible()
  await expect(usage.getByTestId('credit-over-segment')).toBeVisible()
  // The amber end of the bar is what went past the limit: 1,900 of 20,900, about a tenth.
  const [bar, end] = await Promise.all([
    usage.getByTestId('credit-over-meter').boundingBox(),
    usage.getByTestId('credit-over-segment').boundingBox(),
  ])
  expect(end!.width / bar!.width).toBeGreaterThan(0.05)
  expect(end!.width / bar!.width).toBeLessThan(0.15)
  await expect(usage).not.toContainText('100%')
  // The arrow of the row that opens the month's purchases shows, so its figure lines up.
  const chevron = panel(page).getByTestId('credit-month-spend-row').getByTestId('ledger-row-chevron')
  await expect(chevron).toBeVisible()
  expect(Number(await chevron.evaluate((el) => getComputedStyle(el).opacity))).toBeGreaterThan(0)
  await snap(page, '113-accounts-over-limit', errors)
})

test('dentro de una cuenta, solo la fila con otra cuenta lleva seña, la de esa cuenta', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto(`/accounts?accountId=${ids.main}`)
  const movements = page.getByTestId('accounts-movements')
  const spend = moveRowById(movements, ids.spend)
  const move = moveRowById(movements, ids.move)
  await expect(spend).toBeVisible()
  await expect(move).toBeVisible()
  await expect(spend.getByTestId('move-row-mark')).toHaveCount(0)
  const mark = move.getByTestId('move-row-mark')
  await expect(mark).toHaveAttribute('data-painted', 'true')
  const paint = (el: Element) => {
    const style = getComputedStyle(el)
    return `${style.backgroundColor} ${style.backgroundImage}`
  }
  const transferPaint = await mark.evaluate(paint)

  // Movimientos without an account keeps a mark on every row; the transfer's mark there was the
  // savings account's, not this one's.
  await page.goto('/transactions')
  const ownMark = moveRowById(page.locator('main'), ids.spend).getByTestId('move-row-mark')
  await expect(ownMark).toHaveCount(1)
  expect(await ownMark.evaluate(paint)).not.toBe(transferPaint)
  await snap(page, '113-accounts-marks', errors)
})

test('las cuentas archivadas van al final, después de los movimientos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto(`/accounts?accountId=${ids.main}`)
  const movements = page.getByTestId('accounts-movements')
  const archived = page.getByTestId('archived-accounts-open')
  await expect(movements).toBeVisible()
  await expect(archived).toBeVisible()
  const [moves, link] = await Promise.all([movements.boundingBox(), archived.boundingBox()])
  expect(link!.y).toBeGreaterThanOrEqual(moves!.y + moves!.height)
})

test('el efectivo no inventa un número: abajo dice su último gasto', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto(`/accounts?accountId=${ids.cash}`)
  const slot = page.locator(`[data-testid="card-stack-slot"][data-card-account="${ids.cash}"]`).filter({ visible: true }).first()
  await expect(slot).toBeVisible()
  await expect(slot.getByTestId('card-number')).toHaveCount(0)
  // Named like its type, so the top corner stays empty instead of saying it twice.
  await expect(slot.getByTestId('card-type')).toHaveCount(0)
  // The day of the expense, not of the later income.
  const day = sql(`select to_char(public.today_rd() - 3, 'FMDD')`)
  await expect(slot.getByTestId('card-footnote')).toContainText(new RegExp(`^Último gasto, ${day} `))
  await snap(page, '113-accounts-cash-card', errors)
})
