import { test, expect, type Page } from '@playwright/test'
import { auditUser, moveRowById, signIn, sql, waitForScreen } from './helpers'

// Inicio sigue creciendo después de que se ven sus filas: el mes, las tarjetas y «Primeros pasos»
// llegan después y empujan Actividad reciente hacia abajo. Un toque en ese momento caía en el borde
// de la fila y no abría nada (la 03 falló así en CI del 16 al 21 de diciembre de 2026).
//
//   Escenario: mientras un bloque espera su primera respuesta, <main> lo dice (data-loading)
//   Escenario: cuando ya llegó todo, la fila no se mueve y abre su recibo
//
// Own account and movement, written straight to the database. UI found by data-testid only.

const ACCOUNT = 'Pantalla quieta QA'
const MOVE = 'Movimiento de pantalla quieta QA'
let userId = ''
let accountId = ''
let moveId = ''

const row = (page: Page) => moveRowById(page.locator('main'), moveId).first()

function clear() {
  sql(`delete from transactions where user_id = '${userId}' and description = '${MOVE}'`)
  sql(`delete from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)
}

test.describe.serial('Inicio dice cuándo terminó de llegar', () => {
  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    clear()
    accountId = sql(`insert into accounts (user_id, name, type, currency, initial_balance, current_balance)
      values ('${userId}', '${ACCOUNT}', 'savings', 'DOP', 1000, 1000) returning id`)
    moveId = sql(`insert into transactions (user_id, account_id, date, type, amount, description)
      values ('${userId}', '${accountId}', public.today_rd(), 'expense', 100, '${MOVE}') returning id`)
  })
  test.afterAll(clear)

  test('mientras «Primeros pasos» no responde, la pantalla sigue cargando; después la fila abre su recibo', async ({ page }) => {
    // «Primeros pasos» answers last: it waits until the row has been seen.
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await page.route('**/rest/v1/rpc/getting_started_progress*', async (route) => { await held; await route.continue() })
    await signIn(page)

    const main = page.locator('#main-content')
    await expect(row(page)).toBeVisible()
    await expect(main).toHaveAttribute('data-loading', 'true')

    const answered = page.waitForResponse((r) => r.url().includes('getting_started_progress'))
    release()
    await answered
    await waitForScreen(page)

    // Measured where the tap happens: the list is below the fold on desktop.
    await row(page).scrollIntoViewIfNeeded()
    const before = (await row(page).boundingBox())!.y
    await row(page).click()
    await expect(page.getByTestId('transaction-detail')).toBeVisible()
    await expect(page.getByTestId('receipt-title')).toHaveText(MOVE)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('transaction-detail')).toHaveCount(0)
    expect((await row(page).boundingBox())!.y).toBeCloseTo(before, 0)
  })
})
