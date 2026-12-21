import { expect, test } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

// Movimientos en el teléfono (owner approved the critique on 2026-12-21, point 3): days and rows
// are parted by space, not lines, as on Inicio. Tablet and desktop keep their lines. Uses the
// audit user from 01 and a movement of its own (each CI part has its own data). UI found by
// data-testid.

const DESC = 'Aire de Movimientos 105'
let userId = ''

test.beforeAll(() => {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from transactions where user_id = '${userId}' and description = '${DESC}'`)
  const account = sql(`select id from accounts where user_id = '${userId}' and is_active order by created_at limit 1`)
  sql(`insert into transactions (user_id, account_id, type, amount, description, date)
    values ('${userId}', '${account}', 'expense', 105, '${DESC}', public.today_rd())`)
})

test.afterAll(() => {
  sql(`delete from transactions where user_id = '${userId}' and description = '${DESC}'`)
})

test('en el teléfono los días y las filas se separan con aire, sin líneas', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/transactions')
  const header = page.getByTestId('day-header').first()
  await expect(header).toBeVisible()
  const row = page.locator('main').getByTestId('move-row').first()
  await expect(row).toBeVisible()
  const lines = await Promise.all([
    header.evaluate((el) => getComputedStyle(el).borderBottomWidth),
    row.evaluate((el) => getComputedStyle(el).borderBottomWidth),
  ])
  expect(lines).toEqual(['0px', '0px'])
  expect(errors).toEqual([])
})

test('en escritorio la lista conserva sus líneas', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  await page.goto('/transactions')
  const header = page.getByTestId('day-header').first()
  await expect(header).toBeVisible()
  expect(await header.evaluate((el) => getComputedStyle(el).borderBottomWidth)).toBe('1px')
})
