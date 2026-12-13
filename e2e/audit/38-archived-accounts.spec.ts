import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// "Cuentas archivadas" (owner-approved 2026-12-01, backend #145/#146), polished after the
// art-direction exam: archived accounts are the person's own cards, asleep. Checked in the DB.
//
// Pantalla: Cuentas → "N cuentas archivadas" → hoja
// Regla: lo archivado no se pierde, se reconoce como sus tarjetas y se puede traer de vuelta
//   Escenario: abro la hoja → cada archivada es su tarjeta, apagada; la bimoneda es una; ningún botón por tarjeta
//   Escenario: toco una → aparecen sus acciones: "Reactivar" y, solo sin movimientos, "Eliminar"
//   Escenario: reactivo → la tarjeta recupera su color, vuelve a Cuentas; "Deshacer" la archiva otra vez
//   Escenario: elimino una sin movimientos → confirmación roja; se borra y ningún otro saldo cambia
//   Excepción: el servidor la rechaza (llegó un movimiento) → su frase bajo la tarjeta, nada se pierde
// Archiving from the editor (both sides of a dual card) is covered by 18. Requires 01.

const EMPTY = 'Archivada vacia QA'
const USED = 'Archivada con mov QA'
const DUAL = 'Archivada bimoneda QA'
const RACE = 'Archivada carrera QA'
const NAMES = [EMPTY, USED, DUAL, `${DUAL} USD`, RACE]

let userId = ''
const bank = `(select id from institutions where name = 'Banco Popular')`
const idOf = (name: string) => sql(`select id from accounts where user_id = '${userId}' and name = '${name}'`)
const familyActive = (id: string) =>
  sql(`select string_agg(is_active::text, ',' order by currency) from accounts where id = '${id}' or linked_card_id = '${id}'`)

function insertAccount(name: string, type: string, currency: string, extra = '', extraValues = '') {
  return sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active${extra})
    values ('${userId}', ${bank}, '${name}', '${type}', '${currency}', 0, 0, false${extraValues}) returning id`).split('\n')[0]
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Cuentas archivadas' })
const card = (page: Page, id: string) => sheet(page).locator(`[data-archived-account="${id}"]`)
const actions = (page: Page, id: string) => sheet(page).locator(`[data-archived-actions="${id}"]`)

async function openArchived(page: Page) {
  await signIn(page)
  await page.goto('/accounts')
  await page.getByRole('button', { name: /cuentas? archivadas?/ }).click()
  await expect(sheet(page)).toBeVisible()
}

test.describe.serial('Cuentas archivadas', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    const list = NAMES.map((n) => `'${n}'`).join(', ')
    const mine = `(select id from accounts where user_id = '${userId}' and name in (${list}))`
    sql(`delete from transactions where account_id in ${mine} or transfer_to_account_id in ${mine}`)
    sql(`update accounts set linked_card_id = null where id in ${mine}`)
    sql(`delete from accounts where id in ${mine}`)

    insertAccount(EMPTY, 'savings', 'DOP')
    insertAccount(RACE, 'savings', 'DOP')
    const used = insertAccount(USED, 'savings', 'DOP')
    sql(`insert into transactions (user_id, account_id, type, amount, description, date)
      values ('${userId}', '${used}', 'income', 100, 'Movimiento QA archivada', public.today_rd())`)
    const dual = insertAccount(DUAL, 'credit_card', 'DOP', ', credit_limit', ', 50000')
    insertAccount(`${DUAL} USD`, 'credit_card', 'USD', ', linked_card_id', `, '${dual}'`)
  })

  test('cada archivada es su tarjeta, apagada; la bimoneda es una sola; sin botones hasta elegir', async ({ page }) => {
    const errors = watch(page)
    await openArchived(page)
    await expect(card(page, idOf(DUAL))).toBeVisible()
    await expect(sheet(page).getByRole('button', { name: `${DUAL} USD`, exact: true })).toHaveCount(0)
    // Asleep from the start, and nothing animates on open.
    await expect(card(page, idOf(EMPTY)).locator('[data-dormant]')).toHaveAttribute('data-dormant', 'true')
    await expect(sheet(page).getByRole('button', { name: /^Reactivar/ })).toHaveCount(0)
    await expect(sheet(page).getByTestId('archived-hint')).toHaveAttribute('data-kind', 'choose')
    await snap(page, '38-archived-accounts', errors)

    await card(page, idOf(EMPTY)).click()
    await expect(card(page, idOf(EMPTY))).toHaveAttribute('aria-pressed', 'true')
    await expect(actions(page, idOf(EMPTY)).getByRole('button', { name: `Reactivar ${EMPTY}` })).toBeVisible()
    await expect(actions(page, idOf(EMPTY)).getByRole('button', { name: 'Eliminar' })).toBeVisible()
    await snap(page, '38-archived-selected', errors)
    expect(errors).toEqual([])
  })

  test('una cuenta con movimientos solo ofrece "Reactivar"', async ({ page }) => {
    await openArchived(page)
    const id = idOf(USED)
    await card(page, id).click()
    await expect(actions(page, id).getByRole('button', { name: `Reactivar ${USED}` })).toBeVisible()
    await expect(actions(page, id).getByRole('button', { name: 'Eliminar' })).toHaveCount(0)
  })

  test('reactivar: la tarjeta recupera su color y vuelve a Cuentas', async ({ page }) => {
    const id = idOf(USED)
    await openArchived(page)
    await card(page, id).click()
    await actions(page, id).getByRole('button', { name: `Reactivar ${USED}` }).click()
    await expect(card(page, id).locator('[data-dormant]')).toHaveAttribute('data-dormant', 'false')
    await expect(page.getByTestId('account-reactivated')).toContainText(USED)
    await expect.poll(() => sql(`select is_active::text from accounts where id = '${id}'`)).toBe('true')
    await expect(card(page, id)).toHaveCount(0)
    // Only the front card of the stack is a button: open Cuentas with it in front.
    await page.goto(`/accounts?accountId=${id}`)
    await expect(page.getByRole('button', { name: `Abrir cuenta ${USED}` })).toBeVisible()
  })

  test('reactivar una bimoneda trae sus dos partes; "Deshacer" las vuelve a archivar', async ({ page }) => {
    const id = idOf(DUAL)
    await openArchived(page)
    await card(page, id).click()
    await actions(page, id).getByRole('button', { name: `Reactivar ${DUAL}` }).click()
    await expect.poll(() => familyActive(id)).toBe('true,true')

    await page.getByRole('button', { name: 'Deshacer' }).click()
    await expect.poll(() => familyActive(id)).toBe('false,false')
  })

  test('eliminar una sin movimientos pide confirmación, la borra y ningún otro saldo cambia', async ({ page }) => {
    const id = idOf(EMPTY)
    const othersBefore = sql(`select coalesce(sum(current_balance), 0)::text from accounts where user_id = '${userId}' and id <> '${id}'`)
    await openArchived(page)
    await card(page, id).click()
    await actions(page, id).getByRole('button', { name: 'Eliminar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    const confirm = sheet(page).getByRole('group', { name: `¿Eliminar ${EMPTY}?` })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Eliminar' }).click()

    await expect(page.getByTestId('account-deleted')).toContainText(EMPTY)
    await expect.poll(() => Number(sql(`select count(*) from accounts where id = '${id}'`))).toBe(0)
    expect(sql(`select coalesce(sum(current_balance), 0)::text from accounts where user_id = '${userId}' and id <> '${id}'`)).toBe(othersBefore)
    await expect(sheet(page)).toBeVisible()
  })

  test('si llegó un movimiento antes de confirmar, el servidor lo rechaza y lo dice', async ({ page }) => {
    const id = idOf(RACE)
    await openArchived(page)
    await card(page, id).click()
    await expect(actions(page, id).getByRole('button', { name: 'Eliminar' })).toBeVisible()
    // The sheet offered "Eliminar"; a movement arrives meanwhile.
    sql(`insert into transactions (user_id, account_id, type, amount, description, date)
      values ('${userId}', '${id}', 'expense', 5, 'Llega antes de borrar QA', public.today_rd())`)
    await actions(page, id).getByRole('button', { name: 'Eliminar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await sheet(page).getByRole('group', { name: `¿Eliminar ${RACE}?` }).getByRole('button', { name: 'Eliminar' }).click()

    // The server refused it: its reason shows under the card, and the account and its movement stay.
    await expect(actions(page, id).getByRole('alert')).toBeVisible()
    expect(Number(sql(`select count(*) from accounts where id = '${id}'`))).toBe(1)
    expect(Number(sql(`select count(*) from transactions where account_id = '${id}'`))).toBe(1)
  })
})
