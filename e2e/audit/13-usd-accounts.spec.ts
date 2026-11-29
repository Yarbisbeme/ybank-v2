import { test, expect } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Verifies the claim the landing page makes about dollars: you can keep an account
// in USD next to your peso accounts and see its balance. (Exchange rates and
// cross-currency transfers are not claimed, and not covered here.) Requires 01.

test('se puede crear una cuenta en dólares y ver su saldo junto a las de pesos', async ({ page }) => {
  await signIn(page)

  await page.getByRole('button', { name: 'Diseñar nueva tarjeta' }).first().click()
  const editor = page.getByRole('dialog')
  await editor.locator('#acc-name').fill('Ahorro USD')
  const bank = editor.getByRole('combobox', { name: 'Buscar banco...' })
  await bank.click()
  await bank.fill('Banco Popular')
  await page.getByRole('option').filter({ hasText: 'Banco Popular' }).first().click()
  await editor.getByRole('radiogroup', { name: 'Moneda de la cuenta' }).getByRole('radio', { name: 'USD' }).click()
  await editor.locator('#acc-balance').fill('250')
  await editor.getByRole('button', { name: 'Crear cuenta' }).click()

  // In the database: a USD account with that balance.
  const { email } = auditUser()
  await expect
    .poll(() =>
      sql(`select a.currency = 'USD' and a.current_balance = 250 from accounts a join auth.users u on u.id = a.user_id
           where u.email = '${email}' and a.name = 'Ahorro USD'`),
    )
    .toBe('t')

  // On screen: the total keeps dollars apart from pesos.
  await expect(page.getByText(/USD\s*250\.00/).first()).toBeVisible()
})
