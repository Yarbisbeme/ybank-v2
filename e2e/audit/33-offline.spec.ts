import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Doc 07, pending: what Movimientos does without a connection (the page was loaded online first).
//
// Pantalla: Movimientos, sin conexión
// Regla: nunca mostrar una cifra o un listado que no es verdad
//   Escenario: filtro por fecha sin conexión → solo lo del rango, o decir que no se puede filtrar
// Regla: lo que escribí no se pierde (doc 01 A.3: bandeja de salida)
//   Escenario: guardo sin conexión y la red vuelve con la app abierta → se guarda una vez
//   Escenario: guardo sin conexión → la app dice que no hay conexión, no "Guardando..." sin fin
//
// Not covered, because Playwright cannot settle them:
// - Reloading the app offline: the navigation fails (ERR_INTERNET_DISCONNECTED) even with the
//   service worker in control and /transactions in its cache; check it on a device.
// - Closing the app with a save still paused: it reached the database on reopening 3 times out of 3
//   in a clean run, and was lost once after a failed offline reload. Nothing resumes paused
//   mutations on purpose (no mutationKey / setMutationDefaults), so it is luck, not an outbox.
// Requires 01.

const ACCOUNT = 'Auditoria offline QA'
const SEEDED = 15
let accountId = ''

const balance = () => Number(sql(`select current_balance from accounts where id = '${accountId}'`))
const savedCount = (description: string) =>
  Number(sql(`select count(*) from transactions where account_id = '${accountId}' and description = '${description}'`))

async function openOnlineThenGoOffline(page: Page) {
  await signIn(page)
  await page.goto(`/transactions?accountId=${accountId}`)
  await expect(page.getByText('Offline QA 0', { exact: true })).toBeVisible()
  await page.context().setOffline(true)
}

async function saveExpense(page: Page, amount: string, description: string) {
  await page.getByRole('button', { name: /registrar movimiento/i }).first().click()
  const form = page.locator('#tx-form')
  await page.getByRole('radio', { name: 'Salida', exact: true }).click()
  await form.getByPlaceholder('0.00').first().fill(amount)
  const account = form.getByRole('combobox', { name: 'Seleccionar cuenta...' })
  await account.click()
  await account.fill(ACCOUNT)
  await page.getByRole('option').filter({ hasText: ACCOUNT }).first().click()
  await form.getByPlaceholder('Nota u observación...').fill(description)
  await page.locator('button[type="submit"][form="tx-form"]').click()
}

test.describe.serial('Movimientos sin conexión', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    const userId = sql(`select id from auth.users where email = '${email}'`)
    const mine = `(select id from accounts where user_id = '${userId}' and name = '${ACCOUNT}')`
    sql(`delete from transactions where account_id in ${mine}`)
    sql(`delete from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)
    accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
      values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${ACCOUNT}', 'savings', 'DOP', 1000, 1000)
      returning id`).split('\n')[0]
    // One small expense per day, today and the 14 days before (more than one page).
    sql(`insert into transactions (user_id, account_id, type, amount, description, date)
      select '${userId}', '${accountId}', 'expense', 1, 'Offline QA ' || n, public.today_rd() - n
      from generate_series(0, ${SEEDED - 1}) n`)
  })

  test('si la red vuelve con la app abierta, el gasto se guarda una sola vez', async ({ page }) => {
    const before = balance()
    await openOnlineThenGoOffline(page)
    await saveExpense(page, '250', 'Gasto sin red QA')
    expect(savedCount('Gasto sin red QA'), 'offline nothing reaches the database').toBe(0)

    await page.context().setOffline(false)
    await expect.poll(() => savedCount('Gasto sin red QA')).toBe(1)
    await expect.poll(balance).toBe(before - 250)
  })

  test.fail('KNOWN BUG: sin conexión, el filtro "Hoy" muestra movimientos de otros días', async ({ page }) => {
    const errors = watch(page)
    await openOnlineThenGoOffline(page)
    await page.getByRole('button', { name: /^Filtros/ }).click()
    await page.getByRole('button', { name: 'Filtrar por rango de fechas' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Hoy', exact: true }).click()
    await snap(page, '33-offline-filter', errors)
    // useTransactionsList returns the cached unfiltered first page when offline.
    await expect(page.getByText('Offline QA 1', { exact: true })).toHaveCount(0, { timeout: 5_000 })
  })

  test.fail('KNOWN BUG: guardar sin conexión se queda en "Guardando..." sin decir que no hay conexión', async ({ page }) => {
    const errors = watch(page)
    await openOnlineThenGoOffline(page)
    await saveExpense(page, '3', 'Aviso sin red QA')
    await snap(page, '33-offline-save', errors)
    await expect(page.getByText(/sin conexión|sin internet/i)).toBeVisible({ timeout: 5_000 })
  })
})
