import { expect, test } from '@playwright/test'
import { signIn, watch } from './helpers'

// Movimientos opens with the month (owner approved the critique on 2026-12-21, point 1): "Salió"
// with what went out this month, the same figure as Inicio, and the line leaves while a filter is
// on. Uses the audit user from 01/02. UI found by data-testid.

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
