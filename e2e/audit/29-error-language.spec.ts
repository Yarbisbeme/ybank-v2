import { test, expect } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// i18n phase 4: errors reach the screen in the app's language, both from a Server Action (worded
// on the server from errorKey) and from a database error the browser gets itself (ybank.<code>
// with its params). Uses the shared audit user from 01 and restores its language.

const OTHER = 'Otra DOP QA idioma'
let userId = ''

test.describe.serial('Errores en el idioma de la app', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`delete from account_digit_aliases where account_id in (select id from accounts where user_id = '${userId}' and name = '${OTHER}')`)
    sql(`delete from accounts where user_id = '${userId}' and name = '${OTHER}'`)
    sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
         values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${OTHER}', 'savings', 'DOP', 0, 0, '4242')`)
  })

  test.afterAll(() => {
    sql(`update profiles set language = 'es' where id = '${userId}'`)
    sql(`delete from accounts where user_id = '${userId}' and name = '${OTHER}'`)
  })

  test('un error de una Server Action en inglés: credenciales incorrectas', async ({ browser }) => {
    const context = await browser.newContext({ locale: 'en-US' })
    const page = await context.newPage()
    await page.goto('/sign-in')
    await page.locator('#signin-email').fill('nobody-here@ybank.test')
    await page.locator('#signin-password').fill('wrong-password-123')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByText('Wrong email or password').first()).toBeVisible()
    await expect(page.getByText(/Credenciales incorrectas|Invalid login credentials/)).toHaveCount(0)
    await context.close()
  })

  test('el mismo error en español sigue igual', async ({ page }) => {
    await page.goto('/sign-in')
    await page.locator('#signin-email').fill('nobody-here@ybank.test')
    await page.locator('#signin-password').fill('wrong-password-123')
    await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click()
    await expect(page.getByText('Credenciales incorrectas').first()).toBeVisible()
  })

  test('un error de la base de datos con parámetros, en inglés: dígitos que ya tiene otra cuenta', async ({ page }) => {
    sql(`update profiles set language = 'en' where id = '${userId}'`)
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    const nomina = sql(`select id from accounts where user_id = '${userId}' and name = 'Nómina'`)
    await page.goto(`/accounts?accountId=${nomina}`)
    await page.getByRole('button', { name: 'Open account Nómina' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit account' })
    // Nómina's debit card with digits another DOP account has: save_account_card refuses them.
    await editor.getByTestId('debit-card-add').click()
    await editor.locator('#acc-debit-last4').fill('4242')
    await editor.getByRole('button', { name: 'Save changes' }).click()
    await expect(editor.getByTestId('debit-card-panel').getByRole('alert')).toHaveText('Another account in that currency already ends in 4242')
  })
})
