import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// "Cuentas archivadas" (owner-approved 2026-12-01, backend #145). Checked in the DB.
//
// Pantalla: Cuentas → "Cuentas archivadas"
// Regla: lo archivado no se pierde y se puede traer de vuelta
//   Escenario: tengo archivadas → una línea las cuenta y abre la lista; la bimoneda es una fila
//   Escenario: con movimientos → solo "Reactivar"
//   Escenario: reactivo una bimoneda → vuelve a Cuentas con sus dos partes activas
//   Escenario: elimino una sin movimientos → confirmación roja; se borra y ningún otro saldo cambia
//   Excepción: el servidor la rechaza (llegó un movimiento) → su frase en la fila, nada se pierde
// Archiving from the editor (both sides of a dual card) is covered by 18. Requires 01.

const EMPTY = 'Archivada vacia QA'
const USED = 'Archivada con mov QA'
const DUAL = 'Archivada bimoneda QA'
const RACE = 'Archivada carrera QA'
const NAMES = [EMPTY, USED, DUAL, `${DUAL} USD`, RACE]

let userId = ''
const bank = `(select id from institutions where name = 'Banco Popular')`
const idOf = (name: string) => sql(`select id from accounts where user_id = '${userId}' and name = '${name}'`)

function insertAccount(name: string, type: string, currency: string, extra = '', extraValues = '') {
  return sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active${extra})
    values ('${userId}', ${bank}, '${name}', '${type}', '${currency}', 0, 0, false${extraValues}) returning id`).split('\n')[0]
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Cuentas archivadas' })
const row = (page: Page, id: string) => sheet(page).locator(`[data-archived-account="${id}"]`)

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

  test('la línea abre la lista; la bimoneda es una sola fila y su parte en dólares no aparece sola', async ({ page }) => {
    const errors = watch(page)
    await openArchived(page)
    await expect(row(page, idOf(DUAL))).toContainText('DOP y USD')
    await expect(sheet(page).getByText(`${DUAL} USD`, { exact: true })).toHaveCount(0)
    await expect(row(page, idOf(EMPTY)).getByRole('button', { name: 'Eliminar' })).toBeVisible()
    await snap(page, '38-archived-accounts', errors)
    expect(errors).toEqual([])
  })

  test('una cuenta con movimientos solo ofrece "Reactivar"', async ({ page }) => {
    await openArchived(page)
    const used = row(page, idOf(USED))
    await expect(used.getByRole('button', { name: 'Reactivar' })).toBeVisible()
    await expect(used.getByRole('button', { name: 'Eliminar' })).toHaveCount(0)
  })

  test('reactivar una cuenta la devuelve a Cuentas', async ({ page }) => {
    const id = idOf(USED)
    await openArchived(page)
    await row(page, id).getByRole('button', { name: 'Reactivar' }).click()
    await expect(page.getByText(`${USED} volvió a tus cuentas.`)).toBeVisible()
    await expect.poll(() => sql(`select is_active::text from accounts where id = '${id}'`)).toBe('true')
    await expect(row(page, id)).toHaveCount(0)
    // Only the front card of the stack is a button: open Cuentas with it in front.
    await page.goto(`/accounts?accountId=${id}`)
    await expect(page.getByRole('button', { name: `Abrir cuenta ${USED}` })).toBeVisible()
  })

  // reactivate_account updates both sides in one statement while trg_accounts_card_link already
  // moves the dollar side: Postgres rejects it ("tuple to be updated was already modified").
  // Fixed by backend #146; when it reaches dev this goes red: drop the .fail.
  test.fail('KNOWN BUG: reactivar una bimoneda la devuelve a Cuentas con sus dos partes activas', async ({ page }) => {
    const id = idOf(DUAL)
    await openArchived(page)
    await row(page, id).getByRole('button', { name: 'Reactivar' }).click()
    await expect(page.getByText(`${DUAL} volvió a tus cuentas.`)).toBeVisible({ timeout: 5_000 })
    await expect
      .poll(() => sql(`select string_agg(is_active::text, ',' order by currency) from accounts where id = '${id}' or linked_card_id = '${id}'`))
      .toBe('true,true')
    await page.goto(`/accounts?accountId=${id}`)
    await expect(page.getByRole('button', { name: `Abrir cuenta ${DUAL}` })).toBeVisible()
  })

  test('eliminar una sin movimientos pide confirmación, la borra y ningún otro saldo cambia', async ({ page }) => {
    const id = idOf(EMPTY)
    const othersBefore = sql(`select coalesce(sum(current_balance), 0)::text from accounts where user_id = '${userId}' and id <> '${id}'`)
    await openArchived(page)
    await row(page, id).getByRole('button', { name: 'Eliminar' }).click()
    const confirm = page.getByRole('dialog', { name: `¿Eliminar ${EMPTY}?` })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Eliminar' }).click()

    await expect(page.getByText(`${EMPTY} se eliminó.`)).toBeVisible()
    await expect.poll(() => Number(sql(`select count(*) from accounts where id = '${id}'`))).toBe(0)
    expect(sql(`select coalesce(sum(current_balance), 0)::text from accounts where user_id = '${userId}' and id <> '${id}'`)).toBe(othersBefore)
    await expect(sheet(page)).toBeVisible()
  })

  test('si llegó un movimiento antes de confirmar, el servidor lo rechaza y lo dice en la fila', async ({ page }) => {
    const id = idOf(RACE)
    await openArchived(page)
    await expect(row(page, id).getByRole('button', { name: 'Eliminar' })).toBeVisible()
    // The list offered "Eliminar"; a movement arrives meanwhile.
    sql(`insert into transactions (user_id, account_id, type, amount, description, date)
      values ('${userId}', '${id}', 'expense', 5, 'Llega antes de borrar QA', public.today_rd())`)
    await row(page, id).getByRole('button', { name: 'Eliminar' }).click()
    await page.getByRole('dialog', { name: `¿Eliminar ${RACE}?` }).getByRole('button', { name: 'Eliminar' }).click()

    await expect(row(page, id).getByRole('alert')).toContainText(/archívala en vez de eliminarla/)
    expect(Number(sql(`select count(*) from accounts where id = '${id}'`))).toBe(1)
    expect(Number(sql(`select count(*) from transactions where account_id = '${id}'`))).toBe(1)
  })
})
