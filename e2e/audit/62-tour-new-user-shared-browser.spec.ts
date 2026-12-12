import { test, expect } from '@playwright/test'
import { newAuditEmail, signIn, sql } from './helpers'

// QA 2026-12-08: a new user who signs up in a browser another user had used never got the tour.
// The offline cache (IndexedDB) restored the previous user's profile ("tour already seen").
// The cache now belongs to its owner and is thrown away for anyone else. Requires 01 (audit user).

test('un usuario nuevo en un navegador ya usado ve la guía y su propio perfil', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page) // user A: tour already seen
  await expect(page.locator('[data-tour="hero-balance"]').first()).toBeVisible()
  // Let the persister write A's cache to IndexedDB (it throttles writes).
  await page.waitForTimeout(2500)

  // A's session ends without signing out in this tab (expired or replaced cookies).
  await context.clearCookies()

  const email = newAuditEmail()
  await page.goto('/sign-up')
  await page.getByLabel(/Nombre completo/).fill('Zoe Nueva')
  await page.getByLabel(/Correo electrónico/).fill(email)
  await page.getByLabel(/Contraseña/).fill('audit-pass-123')
  await page.locator('form button[type="submit"]').first().click()
  await page.waitForURL(/onboarding|dashboard/, { timeout: 20_000 })
  await page.locator('select').first().selectOption({ label: 'Banco Popular' })
  await page.getByPlaceholder('Ej. Nómina').fill('Nómina')
  await page.getByPlaceholder('0.00').fill('25000')
  await page.getByRole('button', { name: /guardar cuenta/i }).click()
  await page.getByRole('button', { name: /entrar a ybank/i }).click()
  await page.waitForURL(/dashboard/, { timeout: 30_000 })

  // B's own profile: B's name and B's tour.
  await expect(page.getByTestId('header-greeting')).toHaveAttribute('data-name', 'Zoe', { timeout: 15_000 })
  const skip = page.getByRole('button', { name: 'Saltar' })
  await expect(skip).toBeVisible({ timeout: 15_000 })
  await skip.click()
  await expect
    .poll(() => sql(`select p.tour_completed from profiles p join auth.users u on u.id = p.id where u.email = '${email}'`))
    .toBe('t')
})
