import { test, expect } from '@playwright/test'
import { signIn } from './helpers'

// AGPL-3.0 §13: everyone who uses the app must be offered its source code. Guards the link on
// the public landing, Ajustes (desktop & mobile) and the tablet menu (after Bloque 4B removed the
// redundant desktop footer bar). See src/shared/config/app.ts.
// Requires 01 (audit user) for the signed-in checks.

const SOURCE = 'https://github.com/Yarbisbeme/ybank-v2'

test('landing offers the source code', async ({ page }) => {
  await page.goto('/')
  const link = page.getByRole('link', { name: /código fuente/i })
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute('href', SOURCE)
})

test('signed-in app offers the source code (desktop: Ajustes → Perfil)', async ({ page }) => {
  await signIn(page)
  await page.goto('/settings')
  await page.getByRole('tab', { name: 'Perfil' }).click()
  const link = page.getByRole('link', { name: /código fuente/i }).filter({ visible: true }).first()
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute('href', SOURCE)
})

test('signed-in app offers the source code (tablet menu)', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await signIn(page)
  await page.getByRole('button', { name: 'Abrir menú' }).click()
  const link = page.getByRole('link', { name: /código fuente/i }).filter({ visible: true }).first()
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute('href', SOURCE)
})

test('signed-in app offers the source code (phone: Ajustes → Perfil)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/settings')
  // On phones the licence lives in Perfil only, like on desktop.
  await page.getByTestId('tab-profile').click()
  const link = page.getByTestId('settings-source-link')
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute('href', SOURCE)
})
