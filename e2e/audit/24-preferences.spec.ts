import { test, expect, type Page } from '@playwright/test'
import { auditUser, hideGettingStarted, signIn, sql } from './helpers'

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
    await expect(page.getByTestId('header-greeting')).toHaveAttribute('data-name', 'Auditora')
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

  // The goal moved to Inicio (plan step 7), next to the month it measures.
  async function openGoalEditor(page: Page) {
    await page.goto('/dashboard')
    const section = page.getByTestId('savings-goal')
    await expect(section).toBeVisible()
    await section.getByTestId(/^savings-goal-(edit|set)$/).click()
    await expect(page.locator('#savings-goal-input')).toBeVisible()
  }

  test('meta mensual: se guarda desde Inicio', async ({ page }) => {
    // "Fijar meta" waits while "Primeros pasos" guides (103); this spec is about the goal itself.
    await hideGettingStarted(page, userId)
    await signIn(page)
    await openGoalEditor(page)
    await page.locator('#savings-goal-input').fill('15000')
    await page.getByTestId('savings-goal-save').click()
    await expect.poll(() => profile('monthly_savings_goal')).toBe('15000')
    await expect(page.locator('#savings-goal-input')).toBeHidden()
  })

  test('meta inválida: se rechaza con un mensaje y no se guarda', async ({ page }) => {
    await hideGettingStarted(page, userId)
    await signIn(page)
    const before = profile('monthly_savings_goal')
    await openGoalEditor(page)
    // The amount field only takes digits, so an empty goal is the invalid one now.
    await page.locator('#savings-goal-input').fill('')
    await page.getByTestId('savings-goal-save').click()
    await expect(page.getByTestId('goal-error-invalid')).toBeVisible()
    expect(profile('monthly_savings_goal')).toBe(before)
  })

  test('tema oscuro: se aplica y se guarda en el perfil', async ({ page }) => {
    await signIn(page)
    await openTab(page, 'Apariencia')
    const darkOption = page.getByRole('radio', { name: 'Tinta' })
    await darkOption.click()
    await expect(darkOption).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect.poll(() => profile('theme_preference')).toBe('dark')
  })

  test('foto que no es imagen o pesa más de 2 MB: error claro y no se sube', async ({ page }) => {
    await signIn(page)
    await page.goto('/settings')
    const before = profile('avatar_url')
    const input = page.locator('input[type="file"]')
    await input.setInputFiles({ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') })
    await expect(page.getByTestId('avatar-error-invalid')).toBeVisible()
    await input.setInputFiles({ name: 'grande.png', mimeType: 'image/png', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) })
    await expect(page.getByTestId('avatar-error-too-big')).toBeVisible()
    expect(profile('avatar_url')).toBe(before)
  })
})
