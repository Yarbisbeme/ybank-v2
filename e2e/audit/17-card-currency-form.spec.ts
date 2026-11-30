import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// T4c (doc 09 §3.2, §5): in the movement form people pick the CARD and then DOP | USD; between
// currencies the rate is shown, editable, and saved as shown; the DGII line comes from the DB.
// Requires 01 (audit user).

const CARD = 'Visa form QA'
const CARD_USD = 'Visa form US QA'
const PESOS = 'Pesos form QA'
const DOLLARS = 'Dolares form QA'
const CASH = 'Caja form QA'

let ids: { dop: string; usd: string; pesos: string; dollars: string; cash: string }

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  const names = [CARD, CARD_USD, PESOS, DOLLARS, CASH].map((n) => `'${n}'`).join(', ')
  const mine = `(select id from accounts where user_id = '${userId}' and name in (${names}))`
  sql(`delete from transactions where account_id in ${mine} or transfer_to_account_id in ${mine}`)
  sql(`delete from accounts where user_id = '${userId}' and name in (${names})`)
  const insert = (fields: string) =>
    sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
         values ('${userId}', ${fields}) returning id`).split('\n')[0]
  const dop = insert(`${bank}, '${CARD}', 'credit_card', 'DOP', 100000, -1000, -1000`)
  const usd = insert(`${bank}, '${CARD_USD}', 'credit_card', 'USD', null, -50, -50`)
  sql(`update accounts set linked_card_id = '${dop}' where id = '${usd}'`)
  const pesos = insert(`${bank}, '${PESOS}', 'savings', 'DOP', null, 50000, 50000`)
  const dollars = insert(`${bank}, '${DOLLARS}', 'savings', 'USD', null, 1000, 1000`)
  const cash = insert(`null, '${CASH}', 'cash', 'DOP', null, 20000, 20000`)
  return { dop, usd, pesos, dollars, cash }
}

const balance = (id: string) => Number(sql(`select current_balance from accounts where id = '${id}'`))
const form = (page: Page) => page.locator('#tx-form')

async function openNew(page: Page, type: 'Salida' | 'Traspaso') {
  await page.getByRole('button', { name: /registrar movimiento/i }).first().click()
  await expect(form(page)).toBeVisible()
  await page.getByRole('radio', { name: type, exact: true }).click()
}

async function pick(page: Page, placeholder: string, option: string) {
  const input = form(page).getByRole('combobox', { name: placeholder })
  await input.click()
  await input.fill(option)
  await page.getByRole('option').filter({ hasText: option }).first().click()
}

const options = async (page: Page, placeholder: string, typed: string) => {
  const input = form(page).getByRole('combobox', { name: placeholder })
  await input.click()
  await input.fill(typed)
  return page.getByRole('option')
}

const submit = (page: Page) => page.locator('button[type="submit"][form="tx-form"]').click()

test.describe.serial('Formulario de movimientos con tarjetas bimoneda', () => {
  test.beforeAll(() => {
    ids = setup()
  })

  test('la tarjeta aparece una vez y, al elegirla, se elige la moneda', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openNew(page, 'Salida')
    await expect(await options(page, 'Seleccionar cuenta...', 'Visa form')).toHaveCount(1)
    await page.getByRole('option').filter({ hasText: CARD }).click()
    const currency = form(page).getByRole('radiogroup', { name: 'Moneda de la cuenta' })
    await expect(currency.getByRole('radio', { name: 'DOP' })).toHaveAttribute('aria-checked', 'true')
    await snap(page, '80-form-card-currency', errors)

    // A plain account has a single currency: no selector.
    await pick(page, 'Seleccionar cuenta...', PESOS)
    await expect(form(page).getByRole('radiogroup', { name: 'Moneda de la cuenta' })).toHaveCount(0)
  })

  test('un gasto en USD con la tarjeta va a su parte en dólares', async ({ page }) => {
    await signIn(page)
    await openNew(page, 'Salida')
    await form(page).getByPlaceholder('0.00').fill('20')
    await pick(page, 'Seleccionar cuenta...', CARD)
    await form(page).getByRole('radio', { name: 'USD' }).click()
    await form(page).getByPlaceholder('Nota u observación...').fill('Gasto USD form QA')
    await submit(page)
    await expect.poll(() => balance(ids.usd)).toBe(-70)
    expect(balance(ids.dop), 'the peso side is untouched').toBe(-1000)
  })

  test('editar ese gasto abre la tarjeta con USD marcado', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    await page.getByText('Gasto USD form QA', { exact: true }).first().click()
    await expect(form(page)).toBeVisible()
    await expect(form(page).getByRole('combobox', { name: 'Seleccionar cuenta...' })).toHaveValue(CARD)
    await expect(form(page).getByRole('radio', { name: 'USD' })).toHaveAttribute('aria-checked', 'true')
  })

  test('traspaso entre monedas: la tasa se ve, se corrige y se guarda tal cual', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openNew(page, 'Traspaso')
    await form(page).getByPlaceholder('0.00').fill('6000')
    await pick(page, 'Seleccionar cuenta...', PESOS)
    await pick(page, 'Seleccionar destino...', DOLLARS)
    await expect(form(page).locator('#tx-rate')).toBeVisible()
    await form(page).locator('#tx-rate').fill('60')
    await expect(form(page).getByText(/Llega ≈\s*USD 100\.00/)).toBeVisible()
    await form(page).locator('#tx-rate').fill('58.47')
    await expect(form(page).getByText(/Llega ≈\s*USD 102\.62/)).toBeVisible()
    await snap(page, '81-form-rate', errors)
    await form(page).getByPlaceholder('Nota u observación...').fill('Cambio form QA')
    await submit(page)
    await expect.poll(() => balance(ids.dollars)).toBe(1102.62)
    expect(sql(`select exchange_rate || ' ' || target_amount from transactions where transfer_to_account_id = '${ids.dollars}'`))
      .toBe('58.47 102.62')
    expect(sql(`select count(*) from public.account_balance_check() where account_id in ('${ids.pesos}', '${ids.dollars}') and abs(difference) > 0.005`)).toBe('0')
  })

  test('editar ese traspaso trae la tasa con la que se guardó', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    await page.getByText('Cambio form QA', { exact: true }).first().click()
    const editTransfer = page.getByRole('button', { name: /editar traspaso/i })
    const rateField = form(page).locator('#tx-rate')
    await expect(editTransfer.or(rateField).first()).toBeVisible()
    if (await editTransfer.isVisible()) await editTransfer.click()
    await expect(rateField).toHaveValue('58.47')
  })

  test('misma moneda: no se pide tasa', async ({ page }) => {
    await signIn(page)
    await openNew(page, 'Traspaso')
    await pick(page, 'Seleccionar cuenta...', PESOS)
    await pick(page, 'Seleccionar destino...', CASH)
    await expect(form(page).locator('#tx-rate')).toHaveCount(0)
  })

  test('pagarle a la tarjeta: se elige qué saldo y se ve la comisión DGII', async ({ page }) => {
    await signIn(page)
    await openNew(page, 'Traspaso')
    await form(page).getByPlaceholder('0.00').fill('1000')
    await pick(page, 'Seleccionar cuenta...', PESOS)
    await expect(await options(page, 'Seleccionar destino...', 'Visa form')).toHaveCount(1)
    await page.getByRole('option').filter({ hasText: CARD }).click()
    const destination = form(page).getByRole('radiogroup', { name: 'Moneda del destino' })
    await expect(destination.getByRole('radio', { name: 'DOP' })).toHaveAttribute('aria-checked', 'true')
    await expect(form(page).getByText(/Más la comisión DGII \(0\.\d+ %\)/)).toBeVisible()
    await submit(page)
    await expect.poll(() => balance(ids.dop)).toBe(0)
    // 1,000 + the DGII tax left the pesos account.
    expect(balance(ids.pesos)).toBeLessThan(50000 - 6000 - 1000)
  })

  test('pagarle desde efectivo no lleva comisión DGII', async ({ page }) => {
    await signIn(page)
    await openNew(page, 'Traspaso')
    await pick(page, 'Seleccionar cuenta...', CASH)
    await pick(page, 'Seleccionar destino...', CARD)
    await expect(form(page).getByText('Sin comisión DGII')).toBeVisible()
    await expect(form(page).getByText(/Más la comisión DGII/)).toHaveCount(0)
  })

  test('en un gasto no aparece la línea de comisión ni la tasa', async ({ page }) => {
    await signIn(page)
    await openNew(page, 'Salida')
    await pick(page, 'Seleccionar cuenta...', PESOS)
    await expect(form(page).getByText(/comisión DGII/)).toHaveCount(0)
    await expect(form(page).locator('#tx-rate')).toHaveCount(0)
  })
})
