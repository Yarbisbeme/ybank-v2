import { expect, test } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

// Movimientos opens with the month (owner approved the critique on 2026-12-21, point 1): "Salió"
// with what went out this month, the same figure as Inicio, and the line leaves while a filter is
// on. Uses the audit user from 01 and a movement of its own (each CI part has its own data). UI
// found by data-testid.

const DESC = 'Mes de Movimientos 106'
let userId = ''

test.beforeAll(() => {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from transactions where user_id = '${userId}' and description = '${DESC}'`)
  const account = sql(`select id from accounts where user_id = '${userId}' and is_active order by created_at limit 1`)
  sql(`insert into transactions (user_id, account_id, type, amount, description, date)
    values ('${userId}', '${account}', 'expense', 106, '${DESC}', public.today_rd())`)
})

test.afterAll(() => {
  sql(`delete from transactions where user_id = '${userId}' and description = '${DESC}'`)
})

test('Movimientos abre con el mes: Salió con lo mismo que Inicio', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/dashboard')
  const homeOut = page.getByTestId('home-month-out')
  await expect(homeOut).toBeVisible()
  const homeText = (await homeOut.innerText()).replace(/^\D+/, '')
  await page.goto('/transactions')
  const month = page.getByTestId('movements-month')
  await expect(month).toBeVisible()
  const out = month.getByTestId('movements-month-out')
  await expect(out).toBeVisible()
  // The same figure as Inicio, which already counts the whole month (not one page).
  await expect(out).toContainText(homeText.trim())
  expect(errors).toEqual([])
})

test('con un filtro puesto, la línea del mes no se muestra', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/transactions?type=expense')
  await expect(page.locator('main').getByTestId('move-row').first()).toBeVisible()
  await expect(page.getByTestId('movements-month')).toHaveCount(0)
})
