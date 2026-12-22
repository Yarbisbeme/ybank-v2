import { test, expect, type Page } from '@playwright/test'
import { auditUser, moveRowById, signIn, snap, sql, watch } from './helpers'

// "Tu tarjeta y su recibo" (aprobado por el dueño 2026-12-15): todo movimiento anotado se abre como
// su recibo, con la tarjeta de la persona.
//
//   Escenario: gasto → sale por debajo de la tarjeta; ingreso → entra por arriba; traspaso → de una a otra
//   Escenario: a otra persona → una sola tarjeta, lo enviado y el impuesto
//   Escenario: a dólares → cuánto llegó y la tasa guardada
//   Escenario: vino de un correo → abre ese correo en la misma hoja, y Escape vuelve al recibo
//   Escenario: dentro de una cuenta, un traspaso recibido sigue siendo un traspaso
//   Escenario: no carga lo demás → el recibo sigue, con Reintentar; nunca un formulario en blanco
//   Escenario: sin conexión → se ve, no se edita, y dice por qué
//   No se anima: abrir un recibo
//
// Own accounts and movements, written straight to the database. UI found by data-testid only.

const FROM = 'Recibo pesos QA'
const TO = 'Recibo ahorro QA'
const USD = 'Recibo dólares QA'
let userId = ''
const ids: Record<string, string> = {}

const receipt = (page: Page) => page.getByTestId('transaction-detail')
const top = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!.y

function move(key: string, columns: Record<string, string>) {
  const row = { user_id: `'${userId}'`, account_id: `'${ids[FROM]}'`, date: 'public.today_rd()', description: `'Recibo ${key} QA'`, ...columns }
  ids[key] = sql(`insert into transactions (${Object.keys(row).join(', ')}) values (${Object.values(row).join(', ')}) returning id`)
}

async function open(page: Page, key: string) {
  await moveRowById(page.locator('main'), ids[key]).first().click()
  await expect(receipt(page)).toBeVisible()
}

/** Server actions are how a movement is read whole: without them, that read fails. */
const failActions = (page: Page) =>
  page.route('**/*', (route) =>
    route.request().method() === 'POST' && route.request().headers()['next-action'] ? route.abort() : route.fallback(),
  )

function clear() {
  sql(`delete from inbound_emails where user_id = '${userId}' and dedupe_key = 'receipt-qa'`)
  sql(`delete from transactions where user_id = '${userId}' and description like 'Recibo % QA'`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${FROM}', '${TO}', '${USD}')`)
}

test.describe.serial('Todo movimiento se abre como su recibo', () => {
  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    clear()
    for (const [name, currency, color] of [[FROM, 'DOP', '#0b3d91'], [TO, 'DOP', '#e4572e'], [USD, 'USD', '#067647']]) {
      ids[name] = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, color, last_4_digits)
        values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${name}', 'savings', '${currency}', 50000, 50000, '${color}', '4821') returning id`)
    }
    move('gasto', { type: "'expense'", amount: '350', category_id: "(select id from categories where user_id is null and type = 'expense' order by name limit 1)" })
    move('ingreso', { type: "'income'", amount: '6500' })
    move('traspaso', { type: "'transfer'", amount: '2000', target_amount: '2000', transfer_to_account_id: `'${ids[TO]}'` })
    move('cambio', { type: "'transfer'", amount: '6000', target_amount: '100', exchange_rate: '60', transfer_to_account_id: `'${ids[USD]}'` })
    // The database adds the tax and both lines by itself.
    move('tercero', { type: "'transfer'", amount: '3000' })
    move('correo', { type: "'expense'", amount: '720', origin: "'email_auto'" })
    sql(`insert into inbound_emails (user_id, dedupe_key, subject, status, transaction_id, body_text, from_address)
      values ('${userId}', 'receipt-qa', 'Consumo QA', 'recorded', '${ids.correo}', 'Compra de prueba', 'banco@example.test')`)
  })
  test.afterAll(clear)

  test('gasto, ingreso y traspaso: la dirección del papel dice qué pasó, y nada se anima', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto('/transactions')

    await open(page, 'gasto')
    await expect(receipt(page)).toHaveAttribute('data-direction', 'out')
    await expect(page.getByTestId('receipt-category')).toBeVisible()
    expect(await top(page, 'receipt-card-source')).toBeLessThan(await top(page, 'receipt-paper'))
    // The sheet itself slides in (Calma, approved 2026-12-17); once it has, nothing on the receipt moves.
    await expect(page.getByTestId('sheet-panel')).toHaveAttribute('data-motion', 'open')
    const moving = await page.getByRole('dialog').evaluate((el) => el.getAnimations({ subtree: true }).length)
    expect(moving, 'opening a receipt is not a change').toBe(0)
    await snap(page, '90-receipt-expense', errors)
    await page.keyboard.press('Escape')

    await open(page, 'ingreso')
    await expect(receipt(page)).toHaveAttribute('data-direction', 'in')
    expect(await top(page, 'receipt-paper')).toBeLessThan(await top(page, 'receipt-card-source'))
    await snap(page, '90-receipt-income', errors)
    await page.keyboard.press('Escape')

    await open(page, 'traspaso')
    await expect(receipt(page)).toHaveAttribute('data-direction', 'between')
    await expect(page.getByTestId('receipt-card-destination')).toContainText(TO)
    await expect(page.getByTestId('detail-items')).toHaveCount(0)
    await snap(page, '90-receipt-transfer', errors)
    expect(errors).toEqual([])
  })

  test('a otra persona imprime el impuesto; a dólares, lo que llegó y su tasa', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto('/transactions')
    await open(page, 'tercero')
    await expect(receipt(page)).toHaveAttribute('data-kind', 'transferThirdParty')
    await expect(page.getByTestId('receipt-card-destination')).toHaveCount(0)
    await expect(page.getByTestId('detail-items')).toHaveAttribute('data-count', '2')
    await snap(page, '90-receipt-third-party', errors)
    await page.keyboard.press('Escape')

    await open(page, 'cambio')
    await expect(page.getByTestId('receipt-arrived')).toContainText('USD 100.00')
    await expect(page.getByTestId('receipt-arrived')).toContainText('60.00')
    await snap(page, '90-receipt-dollars', errors)
    expect(errors).toEqual([])
  })

  test('el del banco abre su correo en la misma hoja; Escape vuelve al recibo', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    await open(page, 'correo')
    await page.getByTestId('receipt-email').click()
    await expect(page.getByTestId('inbound-email-text')).toHaveText('Compra de prueba')
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(receipt(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('dentro de la cuenta que lo recibió, un traspaso sigue siendo un traspaso al editarlo', async ({ page }) => {
    await signIn(page)
    await page.goto(`/accounts?accountId=${ids[USD]}`)
    await open(page, 'cambio')
    await expect(receipt(page)).toHaveAttribute('data-status', 'ready')
    await expect(receipt(page)).toHaveAttribute('data-kind', 'transferOwn')
    await page.getByTestId('receipt-edit').click()
    await expect(page.locator('#tx-amount')).toHaveValue(/^6,?000/)
    await expect(page.locator('#tx-rate')).toHaveValue('60')
  })

  test('si no carga lo demás, el recibo sigue y se puede reintentar', async ({ page }) => {
    await signIn(page)
    await page.goto(`/accounts?accountId=${ids[USD]}`)
    await expect(moveRowById(page.locator('main'), ids.cambio).first()).toBeVisible()
    await failActions(page)
    await open(page, 'cambio')
    await expect(page.getByTestId('receipt-failed')).toBeVisible()
    await expect(page.getByTestId('receipt-edit')).toHaveCount(0)
    await expect(page.locator('#tx-form')).toHaveCount(0)
    await page.unroute('**/*')
    await page.getByTestId('receipt-retry').click()
    await expect(receipt(page)).toHaveAttribute('data-status', 'ready')
    await expect(page.getByTestId('receipt-arrived')).toBeVisible()
  })

  test('sin conexión se ve pero no se edita', async ({ page, context }) => {
    await signIn(page)
    await page.goto('/transactions')
    await expect(moveRowById(page.locator('main'), ids.gasto).first()).toBeVisible()
    await context.setOffline(true)
    await open(page, 'gasto')
    await expect(page.getByTestId('receipt-offline')).toBeVisible()
    await expect(page.getByTestId('receipt-edit')).toBeDisabled()
    await context.setOffline(false)
    await expect(page.getByTestId('receipt-edit')).toBeEnabled()
  })
})

test.describe('teléfono', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('en el teléfono el recibo cabe, sin desborde', async ({ page }) => {
    // Movements of its own: the block above already cleared its data.
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    ids[FROM] = sql(`select id from accounts where user_id = '${userId}' and is_active order by created_at, id limit 1`)
    move('largo', { type: "'expense'", amount: '1234567.89' })
    try {
      const errors = watch(page)
      await signIn(page)
      await page.goto('/transactions')
      await open(page, 'largo')
      const paper = page.getByTestId('receipt-paper')
      expect(await paper.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
      await snap(page, '90-receipt-phone', errors)
    } finally {
      sql(`delete from transactions where id = '${ids.largo}'`)
    }
  })
})
