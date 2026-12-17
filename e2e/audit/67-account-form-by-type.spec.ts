import { test, expect, type Locator, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// The account form asks only for what the account has (maquetas/formulario-por-tipo, escenarios.md):
// an account has no expiry or network (those are a card's), an investment may have no bank, and on
// desktop every row has two fields of the same height or one across. Requires 01 (audit user).

const INVESTMENT = 'Billetera QA'
const OLD_SAVINGS = 'Ahorro viejo QA'
let userId = ''

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${INVESTMENT}', '${OLD_SAVINGS}')`)
  // Saved before this change: a savings account that kept an expiry and a network.
  sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits, expiry_date, network)
    values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${OLD_SAVINGS}', 'savings', 'DOP', 0, 0, '3131', '10/27', 'visa')`)
}

async function openNew(page: Page) {
  await page.goto('/accounts')
  await page.getByTestId('accounts-new').click()
  const form = page.getByRole('dialog')
  await expect(form.locator('#acc-name')).toBeVisible()
  // The sheet rises in; rows measured mid-rise land a pixel apart.
  await expect(page.getByTestId('sheet-panel')).toHaveAttribute('data-motion', 'open')
  return form
}

async function chooseType(form: Locator, label: string) {
  await form.locator('#acc-type').click()
  await form.locator('#acc-type-listbox').getByRole('option', { name: label, exact: true }).click()
}

/** Where a field starts: its label (the control inside an amount field sits after its currency). */
const top = async (form: Locator, id: string) => Math.round((await form.locator(`label[for="${id.slice(1)}"]`).boundingBox())!.y)

test.describe.serial('Formulario de cuenta por tipo', () => {
  test.beforeAll(() => setup())

  test('ahorros: sin vencimiento ni red, los dígitos son de la cuenta y puedo agregar su tarjeta de débito', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const form = await openNew(page)
    await expect(form.getByLabel('Últimos 4 dígitos de la cuenta')).toBeVisible()
    await expect(form.locator('#acc-expiry')).toHaveCount(0)
    await expect(form.getByTestId('account-network')).toHaveCount(0)
    await expect(form.getByTestId('debit-card-add')).toBeVisible()
    // Balance and digits share a row.
    expect(await top(form, '#acc-balance')).toBe(await top(form, '#acc-last4'))
    await snap(page, '160-account-form-savings', errors)
  })

  test('crédito: los campos de hoy, en pares, y los días antes de «Incluir en el capital»', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const form = await openNew(page)
    await chooseType(form, 'Crédito')
    await expect(form.locator('#acc-expiry')).toBeVisible()
    await expect(form.getByTestId('account-network')).toBeVisible()
    await expect(form.getByTestId('debit-card-add')).toHaveCount(0)
    expect(await top(form, '#acc-credit-limit')).toBe(await top(form, '#acc-available'))
    expect(await top(form, '#acc-last4')).toBe(await top(form, '#acc-expiry'))
    expect(await top(form, '#acc-cutoff-day')).toBe(await top(form, '#acc-payoff-day'))
    expect(await top(form, '#acc-payoff-day')).toBeLessThan(Math.round((await form.locator('#acc-include-in-net-worth').boundingBox())!.y))
    await snap(page, '161-account-form-credit', errors)
  })

  test('cambiar el tipo conserva lo escrito', async ({ page }) => {
    await signIn(page)
    const form = await openNew(page)
    await form.locator('#acc-name').fill('Cambio de tipo QA')
    await form.locator('#acc-last4').fill('4242')
    await chooseType(form, 'Crédito')
    await expect(form.locator('#acc-name')).toHaveValue('Cambio de tipo QA')
    await expect(form.locator('#acc-last4')).toHaveValue('4242')
  })

  test('efectivo: sin banco, dígitos, vencimiento ni red', async ({ page }) => {
    await signIn(page)
    const form = await openNew(page)
    await chooseType(form, 'Efectivo')
    await expect(form.locator('#acc-institution')).toHaveCount(0)
    await expect(form.locator('#acc-last4')).toHaveCount(0)
    await expect(form.locator('#acc-expiry')).toHaveCount(0)
    await expect(form.getByTestId('account-network')).toHaveCount(0)
  })

  test('inversión sin banco: el banco es opcional y se guarda sin institución', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const form = await openNew(page)
    await chooseType(form, 'Inversión')
    // The hint only renders while the institution is optional.
    await expect(form.locator('#acc-institution')).toBeVisible()
    await expect(form.getByTestId('institution-optional-hint')).toBeVisible()
    await expect(form.getByTestId('acc-institution-optional')).toBeVisible()
    await expect(form.locator('#acc-expiry')).toHaveCount(0)
    await expect(form.getByTestId('account-network')).toHaveCount(0)
    await snap(page, '162-account-form-investment', errors)

    await form.locator('#acc-name').fill(INVESTMENT)
    await form.getByRole('button', { name: 'Crear cuenta' }).click()
    await expect(form).toBeHidden()
    await expect
      .poll(() => sql(`select type || '|' || coalesce(institution_id::text, 'none') from accounts where user_id = '${userId}' and name = '${INVESTMENT}'`))
      .toBe('investment|none')
  })

  test('una cuenta de ahorros vieja con vencimiento y red: no se ven y tampoco se borran', async ({ page }) => {
    await signIn(page)
    const id = sql(`select id from accounts where user_id = '${userId}' and name = '${OLD_SAVINGS}'`)
    await page.goto(`/accounts?accountId=${id}`)
    await page.getByRole('button', { name: `Abrir cuenta ${OLD_SAVINGS}` }).first().click()
    const editor = page.getByRole('dialog', { name: /editar cuenta/i })
    await expect(editor.locator('#acc-name')).toBeVisible()
    await expect(editor.locator('#acc-expiry')).toHaveCount(0)
    await expect(editor.getByTestId('account-network')).toHaveCount(0)
    await editor.locator('#acc-name').fill(`${OLD_SAVINGS} 2`)
    await editor.getByRole('button', { name: 'Guardar cambios' }).click()
    await expect(editor).toBeHidden()
    await expect.poll(() => sql(`select name || '|' || expiry_date || '|' || network from accounts where id = '${id}'`))
      .toBe(`${OLD_SAVINGS} 2|10/27|visa`)
    sql(`update accounts set name = '${OLD_SAVINGS}' where id = '${id}'`)
  })
})
