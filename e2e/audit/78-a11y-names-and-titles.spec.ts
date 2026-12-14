import { test, expect } from '@playwright/test'
import { signIn, watch } from './helpers'

// Regression (audit 2026-12-13). A search field took its placeholder ("Seleccionar cuenta...")
// as its accessible name, hiding the field's own label; required fields did not say so; every
// screen was titled "YBank"; Cuentas had no h1 and Inicio could get two. Requires 01.

test.describe('Nombres accesibles, títulos y encabezados', () => {
  test('los campos del movimiento se anuncian por su etiqueta', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.getByRole('button', { name: /registrar movimiento|nuevo movimiento/i }).first().click()
    const form = page.locator('#tx-form').last()
    await expect(form.locator('#tx-amount')).toBeVisible()

    const account = form.getByRole('combobox', { name: 'Cuenta', exact: true })
    await expect(account).toHaveAttribute('id', 'tx-account')
    await expect(account).toHaveAttribute('aria-required', 'true')
    await expect(form.locator('#tx-amount')).toHaveAttribute('aria-required', 'true')
    await expect(form.locator('#tx-date')).toHaveAccessibleName(/^Fecha\b/)
    // The placeholder is still shown, but it no longer names the field.
    await expect(form.getByRole('combobox', { name: 'Seleccionar cuenta...' })).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('los campos de la cuenta se anuncian por su etiqueta', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto('/accounts')
    await page.getByTestId('accounts-new').click()
    const form = page.getByRole('dialog')
    await expect(form.locator('#acc-name')).toBeVisible()

    await expect(form.locator('#acc-name')).toHaveAttribute('aria-required', 'true')
    const type = form.getByRole('combobox', { name: 'Tipo de cuenta', exact: true })
    await expect(type).toHaveAttribute('id', 'acc-type')
    await type.click()
    await expect(form.locator('#acc-type-listbox')).toHaveAccessibleName('Tipo de cuenta')
    expect(errors).toEqual([])
  })

  test('cada pantalla tiene su título y un solo h1', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)

    const screens = [
      { path: '/dashboard', title: 'Inicio · YBank' },
      { path: '/accounts', title: 'Cuentas · YBank' },
      { path: '/transactions', title: 'Movimientos · YBank' },
      { path: '/settings', title: 'Ajustes · YBank' },
    ]
    for (const screen of screens) {
      await page.goto(screen.path)
      await expect(page).toHaveTitle(screen.title)
      await expect(page.getByRole('heading', { level: 1 }), `one h1 on ${screen.path}`).toHaveCount(1)
    }

    const skip = page.getByRole('link', { name: 'Saltar al contenido' })
    await expect(skip).toHaveAttribute('href', '#main-content')
    await expect(page.locator('main#main-content')).toHaveCount(1)
    expect(errors).toEqual([])
  })
})
