import { expect, test } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Ajustes critique (owner approved all four points on 2026-12-21): Moneda shows the choice, not a
// second total; on a phone the main account is a row with a small card; a new «Importar» tab opens
// the owner's own screens for bank emails and imports, which stay as they are. Uses the audit
// user from 01. UI found by data-testid only.

test.beforeAll(() => {
  const { email } = auditUser()
  sql(`update profiles set language = 'es' where id = (select id from auth.users where email = '${email}')`)
})

test('Moneda: la elección manda y no repite el total de Inicio', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/settings?tab=currency')
  await expect(page.getByTestId('settings-currency-choice')).toBeVisible()
  await expect(page.getByTestId('settings-currency-total')).toHaveCount(0)
  await expect(page.getByTestId('settings-breakdown-DOP')).toBeVisible()
  // On a phone the main account is a row: a small card beside its name.
  const card = page.getByTestId('settings-hero-card')
  await expect(card).toBeVisible()
  expect((await card.boundingBox())!.width).toBeLessThan(140)
  await expect(page.getByTestId('settings-hero-primary')).toBeVisible()
  await snap(page, '115-settings-currency', errors)
})

test('Importar abre las mismas pantallas de siempre', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/settings')
  await page.getByTestId('tab-imports').click()
  await expect(page.getByTestId('settings-imports-email-status')).toBeVisible()
  await expect(page.getByTestId('settings-imports-emails')).toHaveAttribute('href', '/transactions/emails')
  await expect(page.getByTestId('settings-imports-statement')).toHaveAttribute('href', '/accounts/import')
  await expect(page.getByTestId('settings-imports-sheet')).toHaveAttribute('href', '/accounts/import-accounts')
  await snap(page, '115-settings-imports', errors)
  await page.getByTestId('settings-imports-emails').click()
  await expect(page).toHaveURL(/\/transactions\/emails$/)
  await expect(page.getByTestId('bank-emails-back')).toBeVisible()
})
