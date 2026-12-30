import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql, snap, watch } from './helpers'

// A credit card that owes more than its limit (owner 2026-12-28: a friend could not enter one).
//
//   Escenario: tarjeta nueva o existente, límite 200, debo 250 → enciendo «Me pasé del límite», escribo
//              50 sin signo, la línea de abajo lo dice en ámbar y al guardar el saldo es -250
//   Escenario: la reabro → «Me pasé del límite» ya está encendido y el campo dice 50, sin signo
//   Escenario: pagué y vuelvo a tener disponible → lo apago, escribo 120 y el saldo es -80
//   Escenario: lo enciendo y lo apago sin escribir → el campo vuelve a lo guardado y no se ajusta nada
// UI found by data-testid and field ids only; balances checked in the DB. Requires 01.

const CARD = 'Sobrelimite QA'
let userId = ''
let accountId = ''

// Compared as numbers in Postgres, so the column's scale does not matter.
const balanceIs = (amount: number) => () => sql(`select (current_balance = ${amount})::text from accounts where id = '${accountId}'`)
const adjustments = () => sql(`select count(*) from transactions where account_id = '${accountId}'`)
const slot = (page: Page) => page.locator(`[data-testid="card-stack"] [data-card-account="${accountId}"]`)

async function openEditor(page: Page) {
  await page.goto(`/accounts?accountId=${accountId}`)
  await slot(page).getByTestId('card-open').click()
  const editor = page.getByTestId('sheet-panel')
  await expect(editor).toHaveAttribute('data-motion', 'open')
  return editor
}

async function save(page: Page, editor: ReturnType<Page['getByTestId']>) {
  await editor.getByTestId('account-form-submit').click()
  await expect(page.getByTestId('sheet-panel')).toHaveCount(0)
}

test.describe('Tarjeta pasada de su límite', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`delete from accounts where user_id = '${userId}' and name = '${CARD}'`)
    accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
      values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${CARD}', 'credit_card', 'DOP', 200, -15, -15)
      returning id`)
  })

  test.afterAll(() => {
    if (userId) sql(`delete from accounts where user_id = '${userId}' and name = '${CARD}'`)
  })

  test('se anota lo que pasa del límite, sin signo, y se guarda como deuda', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const editor = await openEditor(page)
    const overLimit = editor.getByTestId('acc-over-limit')
    const hint = editor.getByTestId('credit-debt-hint')

    await expect(overLimit).toHaveAttribute('aria-checked', 'false')
    await expect(editor.locator('#acc-available')).toHaveValue('185')
    await expect(hint).toHaveAttribute('data-kind', 'debt')

    await overLimit.click()
    await expect(overLimit).toHaveAttribute('aria-checked', 'true')
    // The field starts empty: 185 was what was left, not by how much the card is over.
    await expect(editor.locator('#acc-available')).toHaveValue('')
    await editor.locator('#acc-available').fill('-50')
    // The field never shows a sign; the amount is by how much the card is over.
    await expect(editor.locator('#acc-available')).toHaveValue('50')
    await expect(hint).toHaveAttribute('data-kind', 'over-limit')
    await snap(page, '118-card-over-limit-form', errors)

    await save(page, editor)
    await expect.poll(balanceIs(-250)).toBe('true')
    expect(adjustments(), 'one balance adjustment').toBe('1')
    await expect(slot(page).getByTestId('card-face-lead')).toHaveAttribute('data-over-limit', 'true')
  })

  test('al reabrirla sigue pasada, y al apagarlo vuelve a tener disponible', async ({ page }) => {
    await signIn(page)
    let editor = await openEditor(page)
    const overLimit = editor.getByTestId('acc-over-limit')
    await expect(overLimit).toHaveAttribute('aria-checked', 'true')
    await expect(editor.locator('#acc-available')).toHaveValue('50')
    await expect(editor.getByTestId('credit-debt-hint')).toHaveAttribute('data-kind', 'over-limit')

    // Flipping it off and on again without typing goes back to what is stored: nothing to adjust.
    await overLimit.click()
    await overLimit.click()
    await expect(editor.locator('#acc-available')).toHaveValue('50')
    await save(page, editor)
    expect(balanceIs(-250)()).toBe('true')
    expect(adjustments(), 'no new adjustment').toBe('1')

    editor = await openEditor(page)
    await editor.getByTestId('acc-over-limit').click()
    await expect(editor.getByTestId('acc-over-limit')).toHaveAttribute('aria-checked', 'false')
    await editor.locator('#acc-available').fill('120')
    await expect(editor.getByTestId('credit-debt-hint')).toHaveAttribute('data-kind', 'debt')
    await save(page, editor)
    await expect.poll(balanceIs(-80)).toBe('true')
    await expect(slot(page).getByTestId('card-face-lead')).not.toHaveAttribute('data-over-limit', 'true')
  })
})
