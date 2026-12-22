import { expect, test } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

// Movimientos (owner approved the critique on 2026-12-21, point 6): on a phone «Filtros» sits
// inside the search pill, as an icon that still opens the filters; tablet and desktop keep it
// beside the field. Uses the audit user from 01 and a movement of its own (each CI part has its
// own data). UI found by data-testid.

const DESC = 'Búsqueda de Movimientos 108'
let userId = ''

test.beforeAll(() => {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from transactions where user_id = '${userId}' and description = '${DESC}'`)
  const account = sql(`select id from accounts where user_id = '${userId}' and is_active order by created_at limit 1`)
  sql(`insert into transactions (user_id, account_id, type, amount, description, date)
    values ('${userId}', '${account}', 'expense', 108, '${DESC}', public.today_rd())`)
})

test.afterAll(() => {
  sql(`delete from transactions where user_id = '${userId}' and description = '${DESC}'`)
})

test('en el teléfono, Filtros va dentro de la búsqueda y sigue abriendo los filtros', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/transactions')
  const search = page.getByTestId('filter-search')
  const group = page.getByTestId('filter-advanced-group')
  await expect(search).toBeVisible()
  await expect(group).toHaveAttribute('data-inside', 'true')
  const [s, g] = [(await search.boundingBox())!, (await group.boundingBox())!]
  expect(g.x).toBeGreaterThanOrEqual(s.x)
  expect(g.x + g.width).toBeLessThanOrEqual(s.x + s.width + 1)
  expect(g.y).toBeGreaterThanOrEqual(s.y - 1)
  expect(g.y + g.height).toBeLessThanOrEqual(s.y + s.height + 1)
  // The word is for screen readers; the icon still opens the filters.
  await page.getByTestId('filter-advanced-toggle').click()
  await expect(page.getByTestId('filter-advanced-toggle')).toHaveAttribute('aria-expanded', 'true')
  expect(errors).toEqual([])
})

test('en escritorio, Filtros sigue al lado de la búsqueda', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  await page.goto('/transactions')
  const search = page.getByTestId('filter-search')
  await expect(search).toBeVisible()
  const [s, g] = [(await search.boundingBox())!, (await page.getByTestId('filter-advanced-group').boundingBox())!]
  expect(g.x).toBeGreaterThanOrEqual(s.x + s.width)
})
