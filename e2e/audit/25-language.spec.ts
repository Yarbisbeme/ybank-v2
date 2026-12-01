import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// i18n phase 1 (owner's decisions, 2026-11-30): the app speaks the language saved in the profile;
// changing it in Ajustes re-renders in place, survives a reload and follows the person to another
// browser. Dates follow the language; money keeps its format. Requires 01.

let userId = ''
const language = () => sql(`select language from profiles where id = '${userId}'`)
const sidebar = (page: Page) => page.locator('aside').filter({ visible: true }).first()

test.describe.serial('Idioma de la app', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`update profiles set language = 'es' where id = '${userId}'`)
  })

  test.afterAll(() => {
    sql(`update profiles set language = 'es' where id = '${userId}'`)
  })

  test('en español por defecto', async ({ page }) => {
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'es')
    await expect(sidebar(page).getByRole('link', { name: 'Movimientos' })).toBeVisible()
    await expect(page.getByText(/^Hola, /)).toBeVisible()
  })

  test('elijo English en Ajustes: la app cambia al instante y se guarda en el perfil', async ({ page }) => {
    await signIn(page)
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Perfil' }).click()
    await page.getByRole('radiogroup', { name: 'Seleccionar idioma' }).getByRole('radio', { name: 'English' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(sidebar(page).getByRole('link', { name: 'Transactions' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Profile' })).toBeVisible()
    await expect.poll(language).toBe('en')
  })

  test('al recargar sigue en inglés; la fecha en inglés y el dinero igual', async ({ page }) => {
    await signIn(page)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByText(/^Hi, /)).toBeVisible()
    await expect(page.getByText(/(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)/).first()).toBeVisible()
    await expect(page.getByText(/DOP [\d,]+\.\d{2}/).first()).toBeVisible()
  })

  test('en otro navegador (sin cookie) arranca en el idioma del perfil', async ({ browser }) => {
    const context = await browser.newContext({ locale: 'es-DO' })
    const page = await context.newPage()
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(sidebar(page).getByRole('link', { name: 'Transactions' })).toBeVisible()
    await context.close()
  })

  test('vuelvo a Español: todo vuelve', async ({ page }) => {
    await signIn(page)
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Profile' }).click()
    await page.getByRole('radiogroup', { name: 'Choose language' }).getByRole('radio', { name: 'Español' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'es')
    await expect.poll(language).toBe('es')
  })
})
