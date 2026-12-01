import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Movimientos without a connection (doc 07 O1, O2). The page is loaded online first.
//
// Pantalla: Formulario de movimiento, sin conexión
// Regla: no prometer lo que no pasa; lo escrito no se pierde
//   Escenario: abro el formulario sin conexión → el botón dice "Sin conexión", desactivado, y una línea lo explica
//   Escenario: pierdo la conexión con el formulario lleno → lo escrito sigue y nada llega a la BD
//   Escenario: vuelve la conexión → el botón vuelve a "Registrar movimiento" y guarda una sola vez
// Pantalla: Movimientos, sin conexión
// Regla: un listado filtrado dice la verdad
//   Escenario: filtro "Hoy" → solo los de hoy guardados en el dispositivo, con la línea "Sin conexión: …"
//   Escenario: ningún guardado cumple el filtro → "No hay movimientos guardados aquí para este filtro"
//   Escenario: vuelve la conexión → la línea desaparece
//   Sin filtros → la lista como siempre, sin la línea
//
// Not covered, because Playwright cannot settle it: reloading the app offline (the navigation
// fails even with the service worker in control and /transactions cached); check it on a device.
// Requires 01.

const ACCOUNT = 'Auditoria offline QA'
const SEEDED = 15
const OFFLINE_LINE = /Sin conexión: buscando en los movimientos guardados en este dispositivo/
let accountId = ''

const balance = () => Number(sql(`select current_balance from accounts where id = '${accountId}'`))
const savedCount = (description: string) =>
  Number(sql(`select count(*) from transactions where account_id = '${accountId}' and description = '${description}'`))

async function openList(page: Page) {
  await signIn(page)
  await page.goto(`/transactions?accountId=${accountId}`)
  await expect(page.getByText('Offline QA 0', { exact: true })).toBeVisible()
}

async function fillExpense(page: Page, amount: string, description: string) {
  await page.getByRole('button', { name: /registrar movimiento/i }).first().click()
  const form = page.locator('#tx-form')
  await page.getByRole('radio', { name: 'Salida', exact: true }).click()
  await form.getByPlaceholder('0.00').first().fill(amount)
  const account = form.getByRole('combobox', { name: 'Seleccionar cuenta...' })
  await account.click()
  await account.fill(ACCOUNT)
  await page.getByRole('option').filter({ hasText: ACCOUNT }).first().click()
  await form.getByPlaceholder('Nota u observación...').fill(description)
  return form
}

const submit = (page: Page) => page.locator('button[type="submit"][form="tx-form"]')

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

  test('abro el formulario sin conexión: el botón dice "Sin conexión" y no se puede guardar', async ({ page }) => {
    const errors = watch(page)
    await openList(page)
    await page.context().setOffline(true)
    await page.getByRole('button', { name: /registrar movimiento/i }).first().click()
    await expect(submit(page)).toHaveText('Sin conexión')
    await expect(submit(page)).toBeDisabled()
    await expect(page.getByText('Puedes llenarlo; se podrá guardar cuando vuelva la conexión.')).toBeVisible()
    await snap(page, '34-offline-form', errors)
  })

  test('pierdo la conexión con el formulario lleno: lo escrito sigue; al volver, se guarda una sola vez', async ({ page }) => {
    const before = balance()
    await openList(page)
    const form = await fillExpense(page, '250', 'Gasto sin red QA')
    await page.context().setOffline(true)

    await expect(submit(page)).toHaveText('Sin conexión')
    await expect(submit(page)).toBeDisabled()
    await form.getByPlaceholder('Nota u observación...').press('Enter')
    await expect(form.getByPlaceholder('Nota u observación...')).toHaveValue('Gasto sin red QA')
    expect(savedCount('Gasto sin red QA'), 'offline nothing reaches the database').toBe(0)

    await page.context().setOffline(false)
    await expect(submit(page)).toHaveText('Registrar movimiento')
    await expect(page.getByText('Guardando...')).toHaveCount(0)
    await submit(page).click()
    await expect.poll(() => savedCount('Gasto sin red QA')).toBe(1)
    await expect.poll(balance).toBe(before - 250)
  })

  test('sin conexión, el filtro "Hoy" muestra solo los de hoy y dice que busca en el dispositivo', async ({ page }) => {
    const errors = watch(page)
    await openList(page)
    await page.context().setOffline(true)
    await expect(page.getByText(OFFLINE_LINE)).toHaveCount(0)

    await page.getByRole('button', { name: /^Filtros/ }).click()
    await page.getByRole('button', { name: 'Filtrar por rango de fechas' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Hoy', exact: true }).click()

    await expect(page.getByText(OFFLINE_LINE)).toBeVisible()
    await expect(page.getByText('Offline QA 0', { exact: true })).toBeVisible()
    await expect(page.getByText('Offline QA 1', { exact: true })).toHaveCount(0)
    await snap(page, '34-offline-filter', errors)

    await page.context().setOffline(false)
    await expect(page.getByText(OFFLINE_LINE)).toHaveCount(0)
    await expect(page.getByText('Offline QA 0', { exact: true })).toBeVisible()
  })

  test('sin conexión, si nada guardado cumple el filtro, lo dice así', async ({ page }) => {
    await openList(page)
    await page.context().setOffline(true)
    await page.locator('main').getByPlaceholder('Buscar...').fill('zzz sin resultado')
    await expect(page.getByText('No hay movimientos guardados aquí para este filtro')).toBeVisible()
    await expect(page.getByText('No hay movimientos en este período')).toHaveCount(0)
  })
})
