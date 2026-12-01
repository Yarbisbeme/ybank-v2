import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Audit (doc 07, pending "Preferencias"): what the Ajustes screen promises is saved. Asserts the
// expected behaviour and checks the profile row in the DB. Requires 01 (audit user).

let userId = ''
let originalName = ''
let originalTheme = ''

const profile = (column: string) => sql(`select coalesce(${column}::text, 'null') from profiles where id = '${userId}'`)

async function openTab(page: Page, name: string) {
  await page.goto('/settings')
  await page.getByRole('tab', { name }).click()
  await expect(page.getByRole('tabpanel')).toBeVisible()
}

test.describe('Ajustes: lo que la pantalla promete se guarda', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    originalName = profile('full_name')
    originalTheme = profile('theme_preference')
  })

  test.afterAll(() => {
    sql(`update profiles set full_name = '${originalName.replace(/'/g, "''")}' where id = '${userId}'`)
    // The profile's theme now applies on every load (ThemeSync): leave it as it was for later specs.
    sql(`update profiles set theme_preference = ${originalTheme ? `'${originalTheme}'` : 'null'} where id = '${userId}'`)
  })

  test('cambiar el nombre: se guarda y el saludo lo usa', async ({ page }) => {
    await signIn(page)
    await openTab(page, 'Perfil')
    await page.locator('#pref-fullname').fill('Auditora Cambiada')
    await page.getByRole('button', { name: 'Guardar cambios' }).click()
    await expect.poll(() => profile('full_name')).toBe('Auditora Cambiada')
    await page.goto('/dashboard')
    await expect(page.getByText('Hola, Auditora')).toBeVisible()
  })

  test('teléfono y bio: se guardan', async ({ page }) => {
    await signIn(page)
    await openTab(page, 'Perfil')
    await page.locator('#pref-phone').fill('8095550000')
    await page.locator('#pref-bio').fill('Bio de prueba QA')
    await page.getByRole('button', { name: 'Guardar cambios' }).click()
    await expect.poll(() => profile('phone')).toBe('8095550000')
    expect(profile('bio')).toBe('Bio de prueba QA')
  })

  test('meta mensual: se guarda', async ({ page }) => {
    await signIn(page)
    await openTab(page, 'Metas')
    await page.locator('#settings-goal-input').fill('15000')
    await page.getByRole('button', { name: 'Guardar meta' }).click()
    await expect.poll(() => profile('monthly_savings_goal')).toBe('15000')
  })

  test('meta inválida: se rechaza con un mensaje y no se guarda', async ({ page }) => {
    await signIn(page)
    const before = profile('monthly_savings_goal')
    await openTab(page, 'Metas')
    await page.locator('#settings-goal-input').fill('-5')
    await page.getByRole('button', { name: 'Guardar meta' }).click()
    await expect(page.getByText('Ingresa un monto válido para tu meta.')).toBeVisible()
    expect(profile('monthly_savings_goal')).toBe(before)
  })

  test('tema oscuro: se aplica y se guarda en el perfil', async ({ page }) => {
    await signIn(page)
    await openTab(page, 'Apariencia')
    // With "automático" the preview shows two frames (day and night), each with the same button.
    const cycle = page.getByRole('button', { name: /Cambiar apariencia/ }).first()
    // One press at a time, waiting for the screen to change (a view transition sits in between).
    for (let i = 0; i < 3; i++) {
      const label = (await cycle.getAttribute('aria-label')) ?? ''
      if (label.includes('Tinta')) break
      await cycle.click()
      await expect(cycle).not.toHaveAttribute('aria-label', label)
    }
    await expect(cycle).toHaveAttribute('aria-label', /Tinta/)
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect.poll(() => profile('theme_preference')).toBe('dark')
  })

  test('foto que no es imagen o pesa más de 2 MB: error claro y no se sube', async ({ page }) => {
    await signIn(page)
    await page.goto('/settings')
    const before = profile('avatar_url')
    const input = page.locator('input[type="file"]')
    await input.setInputFiles({ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') })
    await expect(page.getByText('Selecciona una imagen válida.')).toBeVisible()
    await input.setInputFiles({ name: 'grande.png', mimeType: 'image/png', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) })
    await expect(page.getByText('La imagen no debe superar los 2 MB.')).toBeVisible()
    expect(profile('avatar_url')).toBe(before)
  })
})
