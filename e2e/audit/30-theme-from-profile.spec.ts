import { test, expect } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Theme from the profile (doc 07, like the language and the main currency): a new device shows
// the person's theme without touching anything, and changing it in Ajustes is not undone while
// navigating. Uses the shared audit user from 01 and restores its theme.

let userId = ''
let originalTheme = ''
const theme = () => sql(`select coalesce(theme_preference, '') from profiles where id = '${userId}'`)

test.describe.serial('Tema desde el perfil', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    originalTheme = theme()
  })

  test.afterAll(() => {
    sql(`update profiles set theme_preference = ${originalTheme ? `'${originalTheme}'` : 'null'} where id = '${userId}'`)
  })

  test('en un navegador nuevo, la app se muestra con el tema guardado en el perfil', async ({ page }) => {
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await signIn(page)
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  })

  test('cambiarlo en Ajustes no se deshace al navegar', async ({ page }) => {
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await signIn(page)
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Apariencia' }).click()
    const boneOption = page.getByRole('radio', { name: 'Hueso' })
    await boneOption.click()
    await expect(boneOption).toHaveAttribute('aria-checked', 'true')
    await expect.poll(theme).toBe('light')
    await page.getByRole('link', { name: 'Cuentas' }).filter({ visible: true }).first().click()
    await expect(page).toHaveURL(/accounts/)
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
  })
})
