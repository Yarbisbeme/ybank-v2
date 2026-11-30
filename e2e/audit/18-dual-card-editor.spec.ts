import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// T4d (doc 09 §3.1): create and edit a card with a dollar balance in one form, add dollars to
// an existing card (joining a separate dollar card or creating its side), archive both sides.
// Money is checked in the DB. Requires 01 (audit user).

const NEW_CARD = 'Bimoneda nueva QA'
const SOLO_RD = 'Sola RD QA'
const SOLO_US = 'Sola US QA'
const ADD_RD = 'Agregar RD QA'

let userId = ''
const bank = `(select id from institutions where name = 'Banco Popular')`
const row = (name: string, cols: string) =>
  sql(`select ${cols} from accounts where user_id = '${userId}' and name = '${name}'`)
const idOf = (name: string) => row(name, 'id')
const sideOf = (primaryId: string, cols: string) => sql(`select ${cols} from accounts where linked_card_id = '${primaryId}'`)
const adjustments = (ids: string[]) =>
  Number(sql(`select count(*) from transactions where account_id in (${ids.map((i) => `'${i}'`).join(', ')})`))

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  const names = [NEW_CARD, `${NEW_CARD} USD`, SOLO_RD, SOLO_US, ADD_RD, `${ADD_RD} USD`].map((n) => `'${n}'`).join(', ')
  const mine = `(select id from accounts where user_id = '${userId}' and name in (${names}))`
  sql(`delete from transactions where account_id in ${mine} or transfer_to_account_id in ${mine}`)
  sql(`update accounts set linked_card_id = null where user_id = '${userId}' and name in (${names})`)
  sql(`delete from accounts where user_id = '${userId}' and name in (${names})`)
  const insert = (fields: string) =>
    sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
         values ('${userId}', ${bank}, ${fields})`)
  insert(`'${SOLO_RD}', 'credit_card', 'DOP', 50000, -1000, -1000`)
  insert(`'${SOLO_US}', 'credit_card', 'USD', 500, -30, -30`)
  insert(`'${ADD_RD}', 'credit_card', 'DOP', 40000, -2000, -2000`)
}

async function openEditor(page: Page, name: string) {
  await page.goto(`/accounts?accountId=${idOf(name)}`)
  await page.getByRole('button', { name: `Abrir cuenta ${name}` }).first().click()
  const dialog = page.getByRole('dialog', { name: /editar cuenta/i })
  await expect(dialog).toBeVisible()
  return dialog
}

async function pick(page: Page, scope: ReturnType<Page['getByRole']>, placeholder: string, option: string) {
  const input = scope.getByRole('combobox', { name: placeholder })
  await input.click()
  await input.fill(option)
  await page.getByRole('option').filter({ hasText: option }).first().click()
}

const save = (dialog: ReturnType<Page['getByRole']>) =>
  dialog.getByRole('button', { name: /guardar cambios|crear cuenta/i }).click()

test.describe.serial('Crear y editar una tarjeta con saldo en dólares', () => {
  test.beforeAll(() => setup())

  test('crear con "Tiene saldo en dólares": una tarjeta, dos saldos', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.getByRole('button', { name: 'Diseñar nueva tarjeta' }).first().click()
    const editor = page.getByRole('dialog')
    await editor.locator('#acc-name').fill(NEW_CARD)
    await pick(page, editor, 'Seleccionar tipo...', 'Crédito')
    await pick(page, editor, 'Buscar banco...', 'Banco Popular')
    await editor.locator('#acc-credit-limit').fill('100000')
    await editor.locator('#acc-available').fill('80000')
    await editor.getByRole('switch', { name: 'Tiene saldo en dólares' }).click()
    await editor.locator('#acc-debt-secondary').fill('100')
    await snap(page, '90-create-dual-card', errors)
    await save(editor)
    await expect(editor).toBeHidden()

    await expect.poll(() => row(NEW_CARD, 'count(*)')).toBe('1')
    const primary = idOf(NEW_CARD)
    expect(sideOf(primary, `currency || ' ' || current_balance || ' ' || coalesce(credit_limit::text, 'none')`)).toBe('USD -100 none')
    // available 80,000 = 100,000 - debt in pesos - 100 x rate (rate ~ 50..80)
    const pesos = Number(row(NEW_CARD, 'current_balance'))
    expect(pesos).toBeGreaterThanOrEqual(-20000 + 100 * 50)
    expect(pesos).toBeLessThanOrEqual(-20000 + 100 * 80)
    // One card on screen, not two.
    await expect(page.getByRole('button', { name: `Abrir cuenta ${NEW_CARD} USD` })).toHaveCount(0)
  })

  test('editar la bimoneda: veo lo que debo en US$ y la moneda no se puede cambiar', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const editor = await openEditor(page, NEW_CARD)
    await expect(editor.locator('#acc-debt-secondary')).toHaveValue('100')
    await expect(editor.getByRole('switch', { name: 'Tiene saldo en dólares' })).toBeDisabled()
    await expect(editor.getByRole('radiogroup', { name: 'Moneda de la cuenta' }).getByRole('radio', { name: 'USD' })).toBeDisabled()
    await snap(page, '91-edit-dual-card', errors)
  })

  test('cambiar solo lo que debo en US$ cambia solo la parte en dólares', async ({ page }) => {
    await signIn(page)
    const primary = idOf(NEW_CARD)
    const pesosBefore = row(NEW_CARD, 'current_balance')
    const editor = await openEditor(page, NEW_CARD)
    await editor.locator('#acc-debt-secondary').fill('150')
    await save(editor)
    await expect(editor).toBeHidden()
    await expect.poll(() => sideOf(primary, 'current_balance')).toBe('-150')
    expect(row(NEW_CARD, 'current_balance'), 'pesos untouched').toBe(pesosBefore)
    expect(sql(`select count(*) from public.account_balance_check() where abs(difference) > 0.005 and account_id in ('${primary}', (select id from accounts where linked_card_id = '${primary}'))`)).toBe('0')
  })

  test('guardar solo el nombre no crea ningún ajuste de saldo', async ({ page }) => {
    await signIn(page)
    const primary = idOf(NEW_CARD)
    const secondary = sideOf(primary, 'id')
    const before = adjustments([primary, secondary])
    const editor = await openEditor(page, NEW_CARD)
    await editor.locator('#acc-name').fill(`${NEW_CARD}`)
    await save(editor)
    await expect(editor).toBeHidden()
    expect(adjustments([primary, secondary])).toBe(before)
  })

  test('unir una tarjeta en dólares que ya tenía: conserva su saldo y deja de verse aparte', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const editor = await openEditor(page, SOLO_RD)
    await editor.getByRole('switch', { name: 'Tiene saldo en dólares' }).click()
    await editor.getByRole('radiogroup', { name: 'Parte en dólares' }).getByRole('radio', { name: 'Ya la tengo registrada' }).click()
    await pick(page, editor, 'Elige la tarjeta', SOLO_US)
    await snap(page, '92-link-dollar-card', errors)
    await save(editor)
    await expect(editor).toBeHidden()

    await expect.poll(() => row(SOLO_US, 'linked_card_id')).toBe(idOf(SOLO_RD))
    expect(row(SOLO_US, `current_balance || ' ' || coalesce(credit_limit::text, 'none')`)).toBe('-30 none')
    expect(row(SOLO_RD, 'current_balance'), 'pesos untouched').toBe('-1000')
    await expect(page.getByRole('button', { name: `Abrir cuenta ${SOLO_US}` })).toHaveCount(0)
  })

  test('agregar la parte en dólares a una tarjeta que no la tenía', async ({ page }) => {
    await signIn(page)
    const editor = await openEditor(page, ADD_RD)
    await editor.getByRole('switch', { name: 'Tiene saldo en dólares' }).click()
    await editor.locator('#acc-debt-secondary').fill('40')
    await save(editor)
    await expect(editor).toBeHidden()
    const primary = idOf(ADD_RD)
    await expect.poll(() => sideOf(primary, `name || ' ' || currency || ' ' || current_balance`)).toBe(`${ADD_RD} USD USD -40`)
    expect(row(ADD_RD, 'current_balance'), 'pesos untouched').toBe('-2000')
  })

  test('desactivar la tarjeta archiva sus dos partes', async ({ page }) => {
    await signIn(page)
    const editor = await openEditor(page, ADD_RD)
    await editor.getByRole('switch', { name: 'Activar o desactivar cuenta' }).click()
    await save(editor)
    await expect(editor).toBeHidden()
    const primary = idOf(ADD_RD)
    await expect.poll(() => row(ADD_RD, 'is_active')).toBe('f')
    expect(sideOf(primary, 'is_active')).toBe('f')
  })
})
