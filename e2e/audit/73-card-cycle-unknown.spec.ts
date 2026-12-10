import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// The cutoff nobody recorded (doc 09 K1, #276; owner 2026-12-09, maqueta corte-sin-anotar): a card
// added after its last cutoff, without the bank's balance, has statement_source = 'unknown'.
//
//   Escenario: no se sabe el corte en ninguna moneda → «Falta el corte del …», nunca «Al día»
//   Escenario: «Pagar» no elige nada por ti; «Al corte» desactivado; «Anotar» cambia la hoja
//   Escenario: «Registrar corte» una moneda a la vez; guardo las dos y el bloque muestra lo pendiente
//   Escenario: bimoneda con solo el lado en dólares sin corte
//
// UI by data-testid; approved copy asserted on its own. Requires 01 (audit user).

const UNKNOWN = 'Corte desconocido QA'
const UNKNOWN_USD = 'Corte desconocido US QA'
const HALF = 'Medio corte QA'
const HALF_USD = 'Medio corte US QA'
const PAID = 'Saldada QA'
const PAID_USD = 'Saldada US QA'
// Cutoff 3 days ago, due in 6 days, whatever today is.
const CUTOFF_DAY = `extract(day from public.today_rd() - 3)::int`
const PAYOFF_DAY = `extract(day from public.today_rd() + 6)::int`

let ids: { userId: string; unknown: string; half: string; paid: string }

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  const names = [UNKNOWN, UNKNOWN_USD, HALF, HALF_USD, PAID, PAID_USD].map((n) => `'${n}'`).join(', ')
  sql(`delete from card_statements where card_id in (select id from accounts where user_id = '${userId}' and name in (${names}))`)
  sql(`delete from accounts where user_id = '${userId}' and name in (${names})`)
  const insert = (fields: string) =>
    sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, payoff_day)
         values ('${userId}', ${fields}) returning id`).split('\n')[0]
  // Created today, after its last cutoff: what it owed that day is unknown.
  const unknown = insert(`${bank}, '${UNKNOWN}', 'credit_card', 'DOP', 100000, -12000, -12000, ${CUTOFF_DAY}, ${PAYOFF_DAY}`)
  const unknownUsd = insert(`${bank}, '${UNKNOWN_USD}', 'credit_card', 'USD', null, -140, -140, null, null`)
  sql(`update accounts set linked_card_id = '${unknown}' where id = '${unknownUsd}'`)
  // Same, but the bank's balance in pesos was recorded: only the dollar side is unknown.
  const half = insert(`${bank}, '${HALF}', 'credit_card', 'DOP', 100000, -8000, -8000, ${CUTOFF_DAY}, ${PAYOFF_DAY}`)
  const halfUsd = insert(`${bank}, '${HALF_USD}', 'credit_card', 'USD', null, -90, -90, null, null`)
  sql(`update accounts set linked_card_id = '${half}' where id = '${halfUsd}'`)
  sql(`insert into card_statements (user_id, card_id, cutoff_date, statement_balance_primary, source)
       values ('${userId}', '${half}', public.today_rd() - 3, 8000, 'manual')`)
  // Added after its cutoff too, but it owes nothing today (the owner's LAFISE on staging, #278):
  // what is left is 0 though the cutoff balance stays unknown.
  const paid = insert(`${bank}, '${PAID}', 'credit_card', 'DOP', 50000, 0, 0, ${CUTOFF_DAY}, ${PAYOFF_DAY}`)
  const paidUsd = insert(`${bank}, '${PAID_USD}', 'credit_card', 'USD', null, 0, 0, null, null`)
  sql(`update accounts set linked_card_id = '${paid}' where id = '${paidUsd}'`)
  return { userId, unknown, half, paid }
}

const block = (page: Page) => page.getByTestId('next-payment').filter({ visible: true }).first()

async function openCard(page: Page, id: string) {
  await page.goto(`/accounts?accountId=${id}`)
  await expect(block(page)).toBeVisible()
  await expect(page.getByTestId('next-payment-loading')).toHaveCount(0)
}

test.describe.serial('Corte sin anotar (statement_source = unknown)', () => {
  test.beforeAll(() => {
    ids = setup()
  })

  test('no se sabe el corte: dice qué falta, nunca «Al día»; el vencimiento sí se ve; nada se anima', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await openCard(page, ids.unknown)
    const unknown = block(page).getByTestId('next-payment-unknown')
    await expect(unknown).toBeVisible()
    await expect(block(page).getByTestId('next-payment-settled')).toHaveCount(0)
    await expect(block(page).locator('[data-testid^="next-payment-pending-"]')).toHaveCount(0)
    // One way to the sheet: no row of «Anotar» minimums, no «Registrar corte» link.
    await expect(block(page).locator('[data-minimum]')).toHaveCount(0)
    await expect(block(page).getByTestId('next-payment-record-statement')).toHaveCount(0)
    await expect(block(page).getByTestId('next-payment-import-statement')).toHaveAttribute('href', `/accounts/import?accountId=${ids.unknown}`)
    await expect(block(page).locator('[data-changed]')).toHaveCount(0)
    // Approved copy.
    await expect(unknown).toContainText('Falta el corte del')
    await expect(unknown).toContainText('desde el próximo corte lo calculamos solos')
    await expect(block(page).getByTestId('next-payment-due')).toHaveText(/^Vence en 6 días, el /)
    // Opening the screen records nothing.
    expect(sql(`select count(*) from card_statements where card_id = '${ids.unknown}'`)).toBe('0')
    await snap(page, '160-cutoff-unknown', errors)
    expect(errors).toEqual([])
  })

  test('«Pagar» no elige nada por ti, explica por qué y «Anotar» cambia la hoja (una sola capa)', async ({ page }) => {
    await signIn(page)
    await openCard(page, ids.unknown)
    await block(page).getByTestId('next-payment-pay').click()
    const sheet = page.getByRole('dialog', { name: 'Pagar tarjeta' })
    const options = sheet.getByRole('radiogroup', { name: 'Cuánto pagas' })
    await expect(options.locator('[aria-checked="true"]')).toHaveCount(0)
    await expect(options.locator('[data-value="statement"]')).toBeDisabled()
    await expect(options.locator('[data-value="total"]')).toBeEnabled()
    await expect(sheet.locator('#pay-amount')).toHaveValue('')
    await expect(sheet.getByRole('button', { name: 'Pagar', exact: true })).toBeDisabled()
    const line = sheet.getByTestId('pay-statement-unknown')
    await expect(line).toContainText('Anota el corte para saber cuánto pagar sin intereses.')
    await line.getByRole('button', { name: 'Anotar' }).click()
    await expect(page.getByRole('dialog', { name: 'Registrar corte' })).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Pagar tarjeta' })).toHaveCount(0)
  })

  test('«Registrar corte»: una moneda a la vez, el balance primero; guardo las dos y el bloque las muestra', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openCard(page, ids.unknown)
    await block(page).getByTestId('next-payment-note-statement').click()
    const sheet = page.getByRole('dialog', { name: 'Registrar corte' })
    const currency = sheet.getByTestId('statement-currency')
    await expect(currency.locator('[data-value="primary"]')).toHaveAttribute('aria-checked', 'true')
    await expect(sheet.locator('#st-min-secondary')).toHaveCount(0)
    await expect(sheet.getByText('Sin este balance no sabemos cuánto cortó.')).toBeVisible()
    await expect(sheet.getByText(/calculado/)).toHaveCount(0)
    await sheet.locator('#st-balance-primary').fill('11800')
    await currency.locator('[data-value="secondary"]').click()
    await sheet.locator('#st-balance-secondary').fill('140')
    await snap(page, '161-cutoff-unknown-statement', errors)
    await sheet.getByRole('button', { name: 'Guardar' }).click()
    await expect(sheet).toBeHidden()
    expect(sql(`select statement_balance_primary || ' ' || statement_balance_secondary from card_statements where card_id = '${ids.unknown}'`))
      .toBe('11800 140')
    // Known now: the figures come back, from the DB.
    await expect(block(page).getByTestId('next-payment-unknown')).toHaveCount(0)
    await expect(block(page).getByTestId('next-payment-pending-DOP')).toContainText('11,800.00')
    await expect(block(page).getByTestId('next-payment-pending-USD')).toContainText('140.00')
    expect(errors).toEqual([])
  })

  test('corte desconocido pero sin deuda: está al día, nunca «Falta el corte» (#278)', async ({ page }) => {
    await signIn(page)
    await openCard(page, ids.paid)
    await expect(block(page).getByTestId('next-payment-settled')).toBeVisible()
    await expect(block(page).getByTestId('next-payment-unknown')).toHaveCount(0)
    await expect(block(page).locator('[data-unknown]')).toHaveCount(0)
  })

  test('bimoneda con solo el lado en dólares sin corte', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openCard(page, ids.half)
    await expect(block(page).getByTestId('next-payment-pending-DOP')).toContainText('8,000.00')
    const usd = block(page).getByTestId('next-payment-pending-USD')
    await expect(usd).toHaveAttribute('data-unknown', 'true')
    await expect(usd).toContainText('USD: falta el corte')
    await expect(block(page).getByTestId('next-payment-record-statement')).toHaveCount(0)
    await expect(block(page).getByTestId('next-payment-settled')).toHaveCount(0)
    // «Registrar corte» opens on the side that is missing.
    await usd.getByRole('button', { name: 'Anotar el corte en USD' }).click()
    const sheet = page.getByRole('dialog', { name: 'Registrar corte' })
    await expect(sheet.getByTestId('statement-currency').locator('[data-value="secondary"]')).toHaveAttribute('aria-checked', 'true')
    await snap(page, '162-cutoff-unknown-usd', errors)
    expect(errors).toEqual([])
  })
})
