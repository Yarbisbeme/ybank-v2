import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// T4b (doc 09 §5): "Próximo pago" answers "when and how much do I pay?", "Pagar" pays in a few
// taps (opens on "Al corte", owner's decision 2026-11-29) and "Registrar corte" notes what only
// the bank knows. Balances are checked in the DB. Requires 01 (audit user).

const CARD = 'Pago RD QA'
const CARD_USD = 'Pago US QA'
const SOURCE = 'Nómina pago QA'
const CASH = 'Efectivo pago QA'
const NO_DAYS = 'Sin días QA'

// Cutoff 3 days ago, due in 6 days, whatever today is (day_in_month clamps short months).
const CUTOFF_DAY = `extract(day from public.today_rd() - 3)::int`
const PAYOFF_DAY = `extract(day from public.today_rd() + 6)::int`

let ids: { userId: string; dop: string; usd: string; source: string; cash: string; noDays: string }

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  const names = [CARD, CARD_USD, SOURCE, CASH, NO_DAYS].map((n) => `'${n}'`).join(', ')
  sql(`delete from transactions where account_id in (select id from accounts where user_id = '${userId}' and name in (${names}))
         or transfer_to_account_id in (select id from accounts where user_id = '${userId}' and name in (${names}))`)
  sql(`delete from accounts where user_id = '${userId}' and name in (${names})`)
  const insert = (fields: string) =>
    sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, payoff_day)
         values ('${userId}', ${fields}) returning id`).split('\n')[0]
  const dop = insert(`${bank}, '${CARD}', 'credit_card', 'DOP', 100000, -12000, -12000, ${CUTOFF_DAY}, ${PAYOFF_DAY}`)
  const usd = insert(`${bank}, '${CARD_USD}', 'credit_card', 'USD', null, -140, -140, null, null`)
  sql(`update accounts set linked_card_id = '${dop}' where id = '${usd}'`)
  // A card that already existed before its last cutoff: its statement is computed from the history
  // (a card added after its cutoff has an unknown statement, doc 09 K1).
  sql(`update accounts set history_from = public.today_rd() - 90 where id = '${dop}'`)
  const source = insert(`${bank}, '${SOURCE}', 'savings', 'DOP', null, 50000, 50000, null, null`)
  const cash = insert(`null, '${CASH}', 'cash', 'DOP', null, 20000, 20000, null, null`)
  const noDays = insert(`${bank}, '${NO_DAYS}', 'credit_card', 'DOP', 30000, -500, -500, null, null`)
  // Also an older card (it only lacked its days): with them set, its cycle is computed, not unknown.
  sql(`update accounts set history_from = public.today_rd() - 90 where id = '${noDays}'`)
  return { userId, dop, usd, source, cash, noDays }
}

const block = (page: Page) => page.getByTestId('next-payment').filter({ visible: true }).first()
const pending = (page: Page, currency: string) => block(page).getByTestId(`next-payment-pending-${currency}`)
const minimum = (page: Page, currency: string) => block(page).getByTestId(`next-payment-minimum-${currency}`)
const payButton = (page: Page) => block(page).getByTestId('next-payment-pay')
const balance = (id: string) => Number(sql(`select current_balance from accounts where id = '${id}'`))

async function openCard(page: Page, id: string) {
  await page.goto(`/accounts?accountId=${id}`)
  await expect(block(page)).toBeVisible()
}

async function chooseSource(page: Page, name: string) {
  const sheet = page.getByRole('dialog', { name: 'Pagar tarjeta' })
  await sheet.locator('#pay-source').click()
  await sheet.locator('#pay-source').fill(name)
  await page.getByRole('option', { name: new RegExp(name) }).click()
}

test.describe.serial('Próximo pago de una tarjeta', () => {
  test.beforeAll(() => {
    ids = setup()
  })

  test('dice cuándo vence y cuánto queda en cada moneda; al cargar no se anima nada', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openCard(page, ids.dop)
    await expect(block(page).getByTestId('next-payment-due')).toHaveAttribute('data-days', '6')
    // Design rule (owner, 2026-12-09): the due line is a phrase, never joined with "·".
    await expect(block(page).getByTestId('next-payment-due')).not.toContainText('·')
    await expect(block(page).locator('[data-urgent]')).toHaveCount(0)
    await expect(pending(page, 'DOP')).toHaveText('DOP 12,000.00')
    await expect(pending(page, 'USD')).toHaveText('USD 140.00')
    // No minimum recorded: ask for it, never show an invented one.
    await expect(block(page).getByRole('button', { name: 'Anotar pago mínimo en DOP' })).toBeVisible()
    await expect(block(page).locator('[data-changed]')).toHaveCount(0)
    await snap(page, '70-next-payment', errors)
  })

  test('a 5 días o menos el bloque pide atención', async ({ page }) => {
    sql(`update accounts set payoff_day = extract(day from public.today_rd() + 2)::int where id = '${ids.dop}'`)
    await signIn(page)
    await openCard(page, ids.dop)
    await expect(block(page).locator('[data-urgent]')).toHaveAttribute('data-days', '2')
    sql(`update accounts set payoff_day = ${PAYOFF_DAY} where id = '${ids.dop}'`)
  })

  test('Registrar corte: el mínimo anotado aparece en el bloque', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openCard(page, ids.dop)
    await block(page).getByRole('button', { name: 'Anotar pago mínimo en DOP' }).click()
    const sheet = page.getByRole('dialog', { name: 'Registrar corte' })
    await sheet.locator('#st-min-primary').fill('600')
    // One currency at a time (owner, 2026-12-09); «Guardar» keeps what was typed in both.
    await sheet.getByTestId('statement-currency').locator('[data-value="secondary"]').click()
    await sheet.locator('#st-min-secondary').fill('15')
    await snap(page, '71-register-statement', errors)
    await sheet.getByRole('button', { name: 'Guardar' }).click()
    await expect(sheet).toBeHidden()
    // Dual card: the currency heads the column, the cell carries the figure.
    await expect(minimum(page, 'DOP')).toHaveText('600.00')
    await expect(minimum(page, 'USD')).toHaveText('15.00')
    expect(sql(`select minimum_payment_primary || ' ' || minimum_payment_secondary || ' ' || source from card_statements where card_id = '${ids.dop}'`))
      .toBe('600 15 manual')
  })

  test('Pagar abre en "Al corte"; cambiar de opción cambia el monto', async ({ page }) => {
    await signIn(page)
    await openCard(page, ids.dop)
    await payButton(page).click()
    const sheet = page.getByRole('dialog', { name: 'Pagar tarjeta' })
    await expect(sheet.getByRole('radio', { name: 'Al corte' })).toHaveAttribute('aria-checked', 'true')
    await expect(sheet.getByLabel('Monto a pagar')).toHaveValue(/^12,?000/)
    await sheet.getByRole('radio', { name: 'Mínimo' }).click()
    await expect(sheet.getByLabel('Monto a pagar')).toHaveValue('600')
    await sheet.getByRole('radio', { name: 'Todo' }).click()
    await expect(sheet.getByLabel('Monto a pagar')).toHaveValue(/^12,?000/)
  })

  test('si guardar falla, la hoja sigue abierta con lo escrito', async ({ page }) => {
    await signIn(page)
    await openCard(page, ids.dop)
    await page.route('**/accounts**', (route) =>
      route.request().method() === 'POST' && route.request().headers()['next-action'] ? route.abort() : route.continue(),
    )
    await payButton(page).click()
    const sheet = page.getByRole('dialog', { name: 'Pagar tarjeta' })
    await chooseSource(page, SOURCE)
    await sheet.getByRole('button', { name: /^Pagar DOP/ }).click()
    await expect(sheet.getByRole('alert')).toBeVisible()
    await expect(sheet).toBeVisible()
    await expect(sheet.getByLabel('Monto a pagar')).toHaveValue(/^12,?000/)
    expect(balance(ids.dop), 'nothing paid').toBe(-12000)
  })

  test('pagar el corte en pesos: lleva la comisión DGII y el pendiente cambia', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openCard(page, ids.dop)
    await payButton(page).click()
    const sheet = page.getByRole('dialog', { name: 'Pagar tarjeta' })
    await chooseSource(page, SOURCE)
    await expect(sheet.getByTestId('transfer-tax')).toHaveAttribute('data-rate', /^0\.\d+$/)
    await snap(page, '72-pay-sheet', errors)
    await sheet.getByRole('button', { name: /^Pagar DOP 12,000\.00/ }).click()
    await expect(sheet).toBeHidden()

    await expect.poll(() => balance(ids.dop)).toBe(0)
    // 12,000 + the DGII tax left the source.
    expect(balance(ids.source)).toBeLessThan(50000 - 12000)
    await expect(pending(page, 'DOP')).toHaveText('DOP 0.00')
    // The change is animated (something the user did), the untouched dollar side is not.
    await expect(pending(page, 'DOP').locator('[data-changed]')).toHaveCount(1)
    await expect(pending(page, 'USD').locator('[data-changed]')).toHaveCount(0)
    expect(sql(`select count(*) from public.account_balance_check() where account_id in ('${ids.dop}', '${ids.source}') and abs(difference) > 0.005`)).toBe('0')
  })

  test('pagar en efectivo no lleva comisión DGII', async ({ page }) => {
    await signIn(page)
    await openCard(page, ids.dop)
    await payButton(page).click()
    const sheet = page.getByRole('dialog', { name: 'Pagar tarjeta' })
    await chooseSource(page, CASH)
    await expect(sheet.getByTestId('transfer-tax')).toHaveAttribute('data-rate', '0')
  })

  test('pagar los dólares desde pesos: la tasa se puede corregir y se ve cuánto sale', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openCard(page, ids.dop)
    await payButton(page).click()
    const sheet = page.getByRole('dialog', { name: 'Pagar tarjeta' })
    // Only the dollar side has something left: Pagar opens on it.
    await expect(sheet.getByRole('radio', { name: 'Saldo en USD' })).toHaveAttribute('aria-checked', 'true')
    await expect(sheet.getByLabel('Monto a pagar')).toHaveValue('140')
    await chooseSource(page, SOURCE)
    await sheet.locator('#pay-rate').fill('60')
    await expect(sheet.getByTestId('transfer-leaves')).toContainText('DOP 8,400.00')
    await snap(page, '73-pay-usd-from-dop', errors)
    await sheet.getByRole('button', { name: /^Pagar USD 140\.00/ }).click()
    await expect(sheet).toBeHidden()

    await expect.poll(() => balance(ids.usd)).toBe(0)
    expect(sql(`select target_amount || ' ' || exchange_rate from transactions where transfer_to_account_id = '${ids.usd}'`)).toBe('140 60')
    expect(sql(`select count(*) from public.account_balance_check() where account_id in ('${ids.usd}', '${ids.source}') and abs(difference) > 0.005`)).toBe('0')
  })

  test('con todo el corte pagado, el bloque dice "Al día" sin botón Pagar', async ({ page }) => {
    await signIn(page)
    await openCard(page, ids.dop)
    await expect(block(page).getByTestId('next-payment-settled')).toBeVisible()
    await expect(payButton(page)).toHaveCount(0)
  })

  test('sin días de corte y pago, invita a configurarlos y luego muestra el próximo pago', async ({ page }) => {
    await signIn(page)
    await openCard(page, ids.noDays)
    await block(page).getByTestId('next-payment-setup').click()
    const editor = page.getByRole('dialog', { name: /editar cuenta/i })
    await editor.locator('#acc-cutoff-day').fill(sql(`select ${CUTOFF_DAY}`))
    await editor.locator('#acc-payoff-day').fill(sql(`select ${PAYOFF_DAY}`))
    await editor.getByRole('button', { name: /guardar cambios/i }).click()
    await expect(editor).toBeHidden()
    expect(sql(`select payoff_day = ${PAYOFF_DAY} from accounts where id = '${ids.noDays}'`)).toBe('t')
    await expect(block(page).getByTestId('next-payment-due')).toHaveAttribute('data-days', '6')
  })
})
