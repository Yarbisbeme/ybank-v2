import { test, expect } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// i18n: Ajustes (every tab) and the search palette in English. Uses the shared audit user from
// 01 and puts its language back to Spanish at the end, like 25.

let userId = ''

test.describe.serial('Ajustes y buscador en inglés', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`update profiles set language = 'en' where id = '${userId}'`)
    // Bank emails left by earlier specs (22 leaves one pending) put the tab in its receiving state,
    // which folds the setup steps away; this spec checks the steps' heading, so start with none.
    sql(`delete from inbound_emails where user_id = '${userId}'`)
  })

  test.afterAll(() => {
    sql(`update profiles set language = 'es' where id = '${userId}'`)
  })

  test('cada pestaña de Ajustes en inglés y nada en español', async ({ page }) => {
    await signIn(page)
    // A fresh browser switches to the profile's language once (a reload); then navigate.
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.goto('/settings')
    await expect(page.getByRole('region', { name: 'Identity and main account' })).toBeVisible()
    await expect(page.getByTestId('settings-currency-choice')).toBeVisible()

    await page.getByRole('tab', { name: 'Appearance' }).click()
    const themeGroup = page.getByRole('radiogroup', { name: 'App theme' })
    await expect(themeGroup).toBeVisible()
    await expect(themeGroup.getByRole('radio', { name: 'Bone' })).toBeVisible()
    await expect(themeGroup.getByRole('radio', { name: 'Ink' })).toBeVisible()
    await expect(themeGroup.getByRole('radio', { name: 'Automatic' })).toBeVisible()

    // Goals, Bank emails and Import accounts left Ajustes (plan step 7): only four tabs remain.
    await expect(page.getByRole('tab', { name: 'Goals' })).toHaveCount(0)
    await expect(page.getByRole('tab', { name: 'Bank emails' })).toHaveCount(0)
    await expect(page.getByRole('tab', { name: 'Import accounts' })).toHaveCount(0)

    await page.getByRole('tab', { name: 'Profile' }).click()
    await expect(page.getByRole('button', { name: 'Start quick tour' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Source code on GitHub' })).toBeVisible()

    await expect(
      page.getByText(/Patrimonio combinado|Tienes en total|Objetivo mensual|Cómo configurarlo|Guía rápida|Cerrar sesión|Toca el botón|Importar cuentas|Descargar plantilla|Elegir archivo/),
    ).toHaveCount(0)
  })

  test('correos, importar y meta en inglés en sus nuevos lugares', async ({ page }) => {
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.goto('/transactions/emails')
    await expect(page.getByRole('heading', { level: 1, name: 'Bank emails' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Steps in Gmail' })).toBeVisible()

    await page.goto('/accounts/import-accounts')
    await expect(page.getByRole('heading', { level: 1, name: 'Import accounts' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download template (.xlsx)' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Choose file' })).toBeVisible()

    await page.goto('/dashboard')
    await expect(page.getByTestId('savings-goal').getByRole('heading', { name: /^Saved in / })).toBeVisible()
    await expect(page.getByText(/Correos del banco|Importar cuentas|Ahorro de|Fijar meta|Cambiar meta/)).toHaveCount(0)
  })

  test('el buscador en inglés', async ({ page }) => {
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    // The header's search button (Ctrl+K could arrive before the shortcut is registered).
    await page.getByRole('button', { name: /^Search transactions, cards/ }).click()
    const palette = page.getByRole('dialog', { name: 'Search YBank' })
    await expect(palette).toBeVisible()
    await expect(palette.getByText('Find any transaction or account')).toBeVisible()
    await palette.getByRole('combobox', { name: 'Search YBank' }).fill('zzzz-nothing')
    await expect(palette.getByText('No results')).toBeVisible()
  })
})
