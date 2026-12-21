import { expect, test } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

// Each movement's card mark carries its card's pattern (owner approved 2026-12-21, «la seña con el
// patrón de la tarjeta»), redrawn for the mark's size. Uses the audit user from 01 and an account
// and movement of its own (each CI part has its own data). UI found by data-testid only.

const ACCOUNT = 'Seña con patrón 110'
const DESC = 'Movimiento con patrón 110'
let userId = ''
let txId = ''

const clear = () => {
  const mine = `(select id from accounts where user_id = '${userId}' and name = '${ACCOUNT}')`
  sql(`delete from transactions where account_id in ${mine}`)
  sql(`delete from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)
}

test.beforeAll(() => {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  clear()
  const account = sql(`insert into accounts (user_id, name, type, currency, initial_balance, current_balance, color, custom_pattern)
    values ('${userId}', '${ACCOUNT}', 'cash', 'DOP', 1000, 1000, '#b8893e', 'dots') returning id`).split('\n')[0]
  txId = sql(`insert into transactions (user_id, account_id, type, amount, description, date)
    values ('${userId}', '${account}', 'expense', 110, '${DESC}', public.today_rd()) returning id`).split('\n')[0]
})

test.afterAll(() => {
  clear()
})

test('la seña de la fila lleva el patrón de su tarjeta', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/transactions')
  const row = page.locator(`main [data-testid="move-row"][data-transaction-id="${txId}"]`)
  await expect(row).toBeVisible()
  const mark = row.getByTestId('move-row-mark')
  await expect(mark).toHaveAttribute('data-painted', 'true')
  await expect(mark.getByTestId('move-row-mark-pattern')).toHaveAttribute('data-shape', 'dots')
  // The pattern stays inside the 22 × 15 mark.
  const [outer, inner] = await Promise.all([mark.boundingBox(), mark.getByTestId('move-row-mark-pattern').boundingBox()])
  expect(Math.round(inner!.width)).toBe(Math.round(outer!.width))
  expect(Math.round(inner!.height)).toBe(Math.round(outer!.height))
  expect(errors).toEqual([])
})
