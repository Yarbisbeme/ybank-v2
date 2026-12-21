import { expect, test } from '@playwright/test'
import { auditUser, moveRow, signIn, sql, watch } from './helpers'

// Beside each day in Movimientos, what went out that day (owner approved the critique on
// 2026-12-21, point 5), from the complete per-day totals; with a filter on, no day shows one.
// Uses the audit user from 01. UI found by data-testid and by the movement this spec seeds.

const DESC = 'Salida del día 107'
const AMOUNT = 1234

let userId = ''

test.beforeAll(() => {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from transactions where user_id = '${userId}' and description = '${DESC}'`)
  const account = sql(`select id from accounts where user_id = '${userId}' and is_active and currency = 'DOP'
    and type <> 'credit_card' order by created_at limit 1`)
  sql(`insert into transactions (user_id, account_id, type, amount, description, date)
    values ('${userId}', '${account}', 'expense', ${AMOUNT}, '${DESC}', public.today_rd())`)
})

test.afterAll(() => {
  sql(`delete from transactions where user_id = '${userId}' and description = '${DESC}'`)
})

test('cada día dice lo que salió, junto a su fecha', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/transactions')
  await expect(moveRow(page.locator('main'), DESC).first()).toBeVisible()
  // Today is the first day of the list: its figure counts at least the movement seeded here.
  const today = page.getByTestId('day-header').first().getByTestId('day-out')
  await expect(today).toBeVisible()
  expect(Number(await today.getAttribute('data-value'))).toBeGreaterThanOrEqual(AMOUNT)
  expect(errors).toEqual([])
})

test('con un filtro puesto, los días no llevan cifra', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/transactions?type=expense')
  await expect(moveRow(page.locator('main'), DESC).first()).toBeVisible()
  await expect(page.getByTestId('day-out')).toHaveCount(0)
})
