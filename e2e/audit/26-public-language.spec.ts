import { test, expect } from '@playwright/test'
import { chooseOnboardingBank, newAuditEmail, sql } from './helpers'

// i18n phase 3 (owner's plan, 2026-11-30): the public pages speak the visitor's language (browser
// or cookie) before there is a profile, and the account created from them keeps that language.
// Independent of the shared audit user: it creates its own (cleaned up by global-setup).

test.describe('Páginas públicas en inglés', () => {
  test.use({ locale: 'en-US' })

  test('portada en inglés con un navegador en inglés, y nada en español', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByRole('heading', { level: 1, name: 'Your money, clear.' })).toBeVisible()
    await expect(page.getByRole('link', { name: /Create a free account/ }).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Make it yours' })).toBeVisible()
    await expect(page.getByRole('link', { name: /Source code/ })).toBeVisible()
    await expect(page.getByText(/Tu dinero|Crear cuenta|Hazla tuya|Código fuente|Supermercado/)).toHaveCount(0)
  })

  test('registrarse en inglés: el perfil queda en inglés y el onboarding y el tour también', async ({ page }) => {
    const email = newAuditEmail()
    await page.goto('/sign-up')
    await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible()
    await page.getByLabel(/Full name/).fill('Audit English')
    await page.getByLabel(/Email/).fill(email)
    await page.getByLabel(/Password/).fill('audit-pass-123')
    await page.getByRole('button', { name: 'Get started' }).click()
    await page.waitForURL(/onboarding|dashboard/, { timeout: 20_000 })

    await expect(page.getByRole('heading', { name: 'Set up your account' })).toBeVisible()
    // Only the account is left after an email sign-up, so there is no step counter to read.
    await expect(page.getByTestId('onboarding-step')).toHaveAttribute('data-kind', 'account')
    await chooseOnboardingBank(page, 'Banco Popular')
    await page.getByPlaceholder('E.g. Payroll').fill('Payroll')
    await page.getByRole('button', { name: 'Enter YBank' }).click()
    await page.waitForURL(/dashboard/, { timeout: 30_000 })

    // The language the account was created in is the profile's, so every device starts in it.
    await expect
      .poll(() => sql(`select p.language from profiles p join auth.users u on u.id = p.id where u.email = '${email}'`))
      .toBe('en')
    const skip = page.getByRole('button', { name: 'Skip' })
    await expect(skip).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('dialog', { name: 'Your number' })).toBeVisible()
    await skip.click()
  })

  test('iniciar sesión en inglés', async ({ page }) => {
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    await expect(page.getByLabel('Email')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Show password' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
    await expect(page.getByText(/Bienvenido|Contraseña|Crear cuenta|Continuar con Google/)).toHaveCount(0)
  })
})
