import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// «Traspaso» to a credit card is paying it (owner, 2026-12-08): the same choices, figures and save
// as «Pagar» in Cuentas, inside «Nuevo movimiento». Balances are checked in the DB. Requires 01.

const CARD = 'Paga form QA'
const CARD_USD = 'Paga form US QA'
const NO_DAYS = 'Paga sin días QA'
const SOURCE = 'Origen paga QA'
const CASH = 'Efectivo paga QA'

// Cutoff 3 days ago, due in 6 days, whatever today is (day_in_month clamps short months).
const CUTOFF_DAY = `extract(day from public.today_rd() - 3)::int`
const PAYOFF_DAY = `extract(day from public.today_rd() + 6)::int`

let ids: { dop: string; usd: string; noDays: string; source: string; cash: string }

function setup() {
  const userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  const names = [CARD, CARD_USD, NO_DAYS, SOURCE, CASH].map((n) => `'${n}'`).join(', ')
  const mine = `select id from accounts where user_id = '${userId}' and name in (${names})`
  sql(`delete from transactions where account_id in (${mine}) or transfer_to_account_id in (${mine})`)
  sql(`delete from accounts where user_id = '${userId}' and name in (${names})`)
  const insert = (fields: string) =>
    sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, payoff_day, color)
         values ('${userId}', ${fields}) returning id`).split('\n')[0]
  const dop = insert(`${bank}, '${CARD}', 'credit_card', 'DOP', 100000, -12000, -12000, ${CUTOFF_DAY}, ${PAYOFF_DAY}, '#69b9bf'`)
  const usd = insert(`${bank}, '${CARD_USD}', 'credit_card', 'USD', null, -140, -140, null, null, null`)
  sql(`update accounts set linked_card_id = '${dop}' where id = '${usd}'`)
  // A card that already existed before its last cutoff: its statement is computed from the history
  // (a card added after its cutoff has an unknown statement, doc 09 K1).
  sql(`update accounts set history_from = public.today_rd() - 90 where id = '${dop}'`)
  const noDays = insert(`${bank}, '${NO_DAYS}', 'credit_card', 'DOP', 30000, -500, -500, null, null, null`)
  const source = insert(`${bank}, '${SOURCE}', 'savings', 'DOP', null, 50000, 50000, null, null, null`)
  const cash = insert(`null, '${CASH}', 'cash', 'DOP', null, 20000, 20000, null, null, null`)
  // The bank's minimum for the last cutoff, as «Registrar corte» records it.
  sql(`insert into card_statements (user_id, card_id, cutoff_date, minimum_payment_primary, minimum_payment_secondary)
       values ('${userId}', '${dop}', public.today_rd() - 3, 600, 15)`)
  return { dop, usd, noDays, source, cash }
}

const balance = (id: string) => Number(sql(`select current_balance from accounts where id = '${id}'`))
const sheet = (page: Page) => page.getByRole('dialog').filter({ has: page.locator('#tx-form') })
const option = (page: Page, value: string) => page.getByTestId('tx-pay-options').locator(`[data-value="${value}"]`)
const amount = (page: Page) => page.locator('#tx-amount')

async function pick(page: Page, field: 'tx-account' | 'tx-destination', id: string, name: string) {
  await page.locator(`#${field}`).click()
  await page.locator(`#${field}`).fill(name)
  await page.locator(`#${field}-listbox-opt-${id}`).click()
  await expect(page.locator(`#${field}`)).toHaveAttribute('data-value', id)
}

/** «Nuevo movimiento» → Traspaso from the savings account. */
async function newTransfer(page: Page, newButton = 'new-transaction') {
  await page.getByTestId(newButton).click()
  await expect(sheet(page)).toBeVisible()
  await page.getByTestId('tx-type').locator('[data-value="transfer"]').click()
  await pick(page, 'tx-account', ids.source, SOURCE)
}

test.describe.serial('Traspaso a una tarjeta = pagarla', () => {
  test.beforeAll(() => {
    ids = setup()
  })

  test('elegir la tarjeta trae las opciones de «Pagar», en «Al corte»', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await newTransfer(page)
    // Nothing moves when the sheet opens.
    await expect(page.getByTestId('tx-amount-figure')).not.toHaveAttribute('data-changed')
    await expect(page.getByTestId('tx-pay-options')).toHaveCount(0)

    await pick(page, 'tx-destination', ids.dop, CARD)
    await expect(option(page, 'statement')).toHaveAttribute('aria-checked', 'true')
    await expect(amount(page)).toHaveValue(/^12,?000/)
    await expect(page.getByTestId('tx-amount-figure')).toHaveAttribute('data-changed', 'true')
    // The sheet's title and the button say it is a payment.
    await expect(sheet(page)).toHaveAccessibleName('Pagar tarjeta')
    await expect(page.getByTestId('tx-submit')).toHaveAttribute('data-action', 'pay')
    await expect(page.getByTestId('tx-submit')).toContainText('DOP 12,000.00')
    // Each chosen account carries its card's colour, as in the search.
    await expect(page.getByTestId('search-select-swatch')).toHaveCount(2)
    await snap(page, '150-transfer-pays-card', errors)

    await option(page, 'minimum').click()
    await expect(amount(page)).toHaveValue('600')
    await expect(page.getByTestId('tx-submit')).toHaveAttribute('data-action', 'pay')
    await expect(page.getByTestId('tx-submit')).toContainText('DOP 600.00')

    // A typed amount marks no option.
    await amount(page).fill('700')
    await expect(page.getByTestId('tx-pay-options').locator('[aria-checked="true"]')).toHaveCount(0)
    await expect(page.getByTestId('tx-submit')).toHaveAttribute('data-action', 'pay')
    await expect(page.getByTestId('tx-submit')).toContainText('DOP 700.00')

    // The dollar side: the options are its own.
    await page.getByTestId('tx-destination-side').locator('[data-value="secondary"]').click()
    await expect(option(page, 'statement')).toHaveAttribute('aria-checked', 'true')
    await expect(amount(page)).toHaveValue('140')
    await expect(page.getByTestId('tx-submit')).toHaveAttribute('data-action', 'pay')
    await expect(page.getByTestId('tx-submit')).toContainText('USD 140.00')
    expect(errors).toEqual([])
  })

  test('otra cuenta destino vuelve al traspaso normal', async ({ page }) => {
    await signIn(page)
    await newTransfer(page)
    await pick(page, 'tx-destination', ids.dop, CARD)
    await expect(page.getByTestId('tx-pay-options')).toBeVisible()
    await pick(page, 'tx-destination', ids.cash, CASH)
    await expect(page.getByTestId('tx-pay-options')).toHaveCount(0)
    await expect(sheet(page)).toHaveAccessibleName('Nuevo movimiento')
    await expect(page.getByTestId('tx-submit')).toHaveAttribute('data-action', 'create')
  })

  test('lo que la app no sabe no se ofrece: sin corte solo queda «Todo»', async ({ page }) => {
    await signIn(page)
    await newTransfer(page)
    await pick(page, 'tx-destination', ids.noDays, NO_DAYS)
    await expect(option(page, 'minimum')).toBeDisabled()
    await expect(option(page, 'statement')).toBeDisabled()
    await expect(option(page, 'total')).toHaveAttribute('aria-checked', 'true')
    await expect(amount(page)).toHaveValue('500')
  })

  test('pagar desde el formulario guarda igual que «Pagar»: con la comisión DGII', async ({ page }) => {
    await signIn(page)
    await newTransfer(page)
    await pick(page, 'tx-destination', ids.dop, CARD)
    await expect(option(page, 'statement')).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('tx-submit').click()
    await expect(sheet(page)).toBeHidden()

    await expect.poll(() => balance(ids.dop)).toBe(0)
    // 12,000 plus the DGII tax left the source, computed by the DB.
    expect(balance(ids.source)).toBeLessThan(50000 - 12000)
    expect(sql(`select target_amount || ' ' || coalesce(description, '') from transactions where transfer_to_account_id = '${ids.dop}' and type = 'transfer'`))
      .toBe(`12000 Pago tarjeta ${CARD}`)
    expect(sql(`select count(*) from public.account_balance_check() where account_id in ('${ids.dop}', '${ids.source}') and abs(difference) > 0.005`)).toBe('0')
  })

  test('móvil (390 px, oscuro): la misma pieza bajo la cuenta destino', async ({ page }) => {
    const errors = watch(page)
    const me = `(select id from auth.users where email = '${auditUser().email}')`
    const theme = sql(`select theme_preference from profiles where id = ${me}`)
    sql(`update profiles set theme_preference = 'dark' where id = ${me}`)
    try {
      await page.setViewportSize({ width: 390, height: 844 })
      await signIn(page)
      await expect(page.locator('html')).toHaveClass(/\bdark\b/)
      await newTransfer(page, 'new-transaction-mobile')
      await pick(page, 'tx-destination', ids.dop, CARD)
      await page.getByTestId('tx-destination-side').locator('[data-value="secondary"]').click()
      await expect(amount(page)).toHaveValue('140')
      await page.getByTestId('tx-pay-options').scrollIntoViewIfNeeded()
      // The sign-in toast would cover the sheet's title in the capture.
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 })
      await snap(page, '151-transfer-pays-card-mobile-dark', errors)
    } finally {
      sql(`update profiles set theme_preference = '${theme}' where id = ${me}`)
    }
  })
})
