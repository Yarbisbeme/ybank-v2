import { expect, test } from '@playwright/test'
import { signIn, watch } from './helpers'

// Movimientos en el teléfono (owner approved the critique on 2026-12-21, point 3): days and rows
// are parted by space, not lines, as on Inicio. Tablet and desktop keep their lines. Uses the
// audit user's movements from 02. UI found by data-testid.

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
