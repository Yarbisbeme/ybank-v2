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
    // With "automático" the preview shows two frames (day and night), each with the same button.
    const cycle = page.getByRole('button', { name: /Cambiar apariencia/ }).first()
    // Dark → automatic → light: cycle until the screen says "Hueso" (light).
    // One press at a time, waiting for the screen to change (a view transition sits in between).
    for (let i = 0; i < 3; i++) {
      const label = (await cycle.getAttribute('aria-label')) ?? ''
      if (label.includes('Hueso')) break
      await cycle.click()
      await expect(cycle).not.toHaveAttribute('aria-label', label)
    }
    await expect(cycle).toHaveAttribute('aria-label', /Hueso/)
    await expect.poll(theme).toBe('light')
    await page.getByRole('link', { name: 'Cuentas' }).filter({ visible: true }).first().click()
    await expect(page).toHaveURL(/accounts/)
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
  })
})
