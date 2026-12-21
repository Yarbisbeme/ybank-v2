import { test, expect, type Page, type Route } from '@playwright/test'
import { chooseOnboardingBank, newAuditEmail, snap, sql, watch } from './helpers'

// "Verdad de los datos" (owner approved the scenarios, 2026-12-15):
//
//   Escenario A1: elijo USD junto al saldo de mi primera cuenta → la cuenta y mi moneda principal quedan en USD, en 3 pasos
//   Escenario A3: primera vez, la tasa tarda → un marcador de carga, nunca "Falta tasa" mientras llega
//   Escenario A3: la tasa falla y no hay ninguna guardada → "Falta tasa" (la verdad)
//   Escenario A3: vuelvo a abrir con una tasa guardada y la nueva falla → sigo viendo el total aproximado
//   Escenario A4: Ajustes → Moneda muestra el mismo total que Inicio (sin deudas, sin las cuentas que dejé fuera)
//   Escenario A5: una tarjeta bimoneda cuenta como una; su lado en dólares no se elige como principal;
//                 la tarjeta de Ajustes y la vista previa del editor muestran su disponible, como en Cuentas
//   Escenario M4: mi ahorro del mes incluye la otra moneda → se marca "≈", como el total
//
// Its own new user, so counts and totals do not depend on other specs. UI found by data-testid.

const PASSWORD = 'audit-pass-123'
let email = ''
let userId = ''

async function signIn(page: Page) {
  await page.goto('/sign-in')
  await page.locator('#signin-email').fill(email)
  await page.locator('#signin-password').fill(PASSWORD)
  await page.getByTestId('signin-submit').click()
  await page.waitForURL(/dashboard/, { timeout: 20_000 })
}

const RATE_RPC = '**/rest/v1/rpc/exchange_rate_quote'
const figure = (page: Page) => page.getByTestId('home-total-figure')

test.describe.serial('Verdad de los datos', () => {
  test('A1: la moneda se elige junto al saldo, en el único paso que le queda a quien se registró con correo', async ({ page }) => {
    const errors = watch(page)
    email = newAuditEmail()
    await page.goto('/sign-up')
    await page.locator('#signup-name').fill('Vera Datos')
    await page.locator('#signup-email').fill(email)
    await page.locator('#signup-password').fill(PASSWORD)
    await page.getByTestId('signup-submit').click()
    await page.waitForURL(/onboarding|dashboard/, { timeout: 20_000 })

    // Name and password came with the sign-up: only the account is left, so no counter and no Atrás.
    await expect(page.getByTestId('onboarding-step')).toHaveAttribute('data-kind', 'account')
    await expect(page.getByTestId('onboarding-step')).toHaveAttribute('data-total', '1')
    await expect(page.getByTestId('onboarding-step-counter')).toHaveCount(0)
    await expect(page.getByTestId('onboarding-back')).toHaveCount(0)
    await expect(page.getByTestId('initialBalance-optional')).toBeVisible()
    await expect(page.getByTestId('onboarding-account-currency-DOP')).toHaveAttribute('aria-checked', 'true')
    await chooseOnboardingBank(page, 'Banco Popular')
    await page.locator('#accountName').fill('Ahorro dólares')
    await page.locator('#initialBalance').fill('1000')
    await page.getByTestId('onboarding-account-currency-USD').click()
    await expect(page.getByTestId('onboarding-account-currency-USD')).toHaveAttribute('aria-checked', 'true')
    await snap(page, '89-onboarding-currency', errors)
    await page.getByTestId('onboarding-enter').click()
    await page.waitForURL(/dashboard/, { timeout: 30_000 })

    userId = sql(`select id from auth.users where email = '${email}'`)
    // One currency for both: the main account's is the profile's. (Every new profile also gets the
    // default "Efectivo" cash account in pesos, so look the main one up by name.)
    expect(sql(`select currency from accounts where user_id = '${userId}' and name = 'Ahorro dólares'`)).toBe('USD')
    expect(sql(`select currency_preference from profiles where id = '${userId}'`)).toBe('USD')
    sql(`update profiles set tour_completed = true where id = '${userId}'`)
  })

  test('A3: sin tasa guardada, mientras llega se ve un marcador y no "Falta tasa"', async ({ browser }) => {
    // A peso account next to the dollars: the total needs a rate.
    const bank = `(select id from institutions where name = 'Banco Popular')`
    sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
         values ('${userId}', ${bank}, 'Nómina pesos', 'checking', 'DOP', 30000, 30000)`)

    // A fresh browser: nothing stored. The rate is held until the placeholder has been seen.
    const context = await browser.newContext()
    const page = await context.newPage()
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(RATE_RPC, async (route: Route) => {
      await held
      await route.continue()
    })
    await signIn(page)
    await expect(page.getByTestId('home-total-skeleton')).toBeVisible()
    await expect(figure(page)).toHaveCount(0)
    release()
    await expect(figure(page)).toHaveAttribute('data-total-kind', 'combined')
    await expect(page.getByTestId('home-total-skeleton')).toHaveCount(0)

    // Same browser, the next launch: the stored rate is used even if the new one fails.
    await page.unroute(RATE_RPC)
    await page.route(RATE_RPC, (route) => route.abort())
    await page.reload()
    await expect(figure(page)).toHaveAttribute('data-total-kind', 'combined')
    await expect(page.getByTestId('home-total-skeleton')).toHaveCount(0)
    await context.close()
  })

  test('A3: la tasa falla y no hay ninguna guardada → "Falta tasa"', async ({ browser }) => {
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.route(RATE_RPC, (route) => route.abort())
    await signIn(page)
    await expect(figure(page)).toHaveAttribute('data-total-kind', 'separate')
    await expect(page.getByTestId('home-total-detail')).toHaveAttribute('data-kind', 'separate')
    await context.close()
  })

  test('A4: Ajustes no repite el total de Inicio, y su desglose deja fuera lo que el dueño apartó', async ({ page }) => {
    // The total lives on Inicio (Ajustes critique point 1, 2026-12-21): Ajustes shows the choice
    // of currency and what each currency holds, never a second «Tienes en total».
    const bank = `(select id from institutions where name = 'Banco Popular')`
    // Left out of the total by its owner: the breakdown does not count it either.
    sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, include_in_net_worth)
         values ('${userId}', ${bank}, 'Fondo aparte', 'savings', 'DOP', 99000, 99000, false)`)
    const expected = Number(
      sql(`select coalesce(sum(current_balance), 0) from accounts where user_id = '${userId}' and is_active
           and currency = 'DOP' and type <> 'credit_card' and include_in_net_worth is not false`),
    )
    await signIn(page)
    await page.goto('/settings?tab=currency')
    await expect(page.getByTestId('settings-currency-choice')).toBeVisible()
    await expect(page.getByTestId('settings-currency-total')).toHaveCount(0)
    await expect
      .poll(async () => Number(await page.getByTestId('settings-breakdown-DOP').getAttribute('data-amount')))
      .toBeCloseTo(expected, 2)
  })

  test('A5: la tarjeta bimoneda es una sola en Ajustes y muestra su disponible', async ({ page }) => {
    const errors = watch(page)
    const bank = `(select id from institutions where name = 'Banco Popular')`
    const dop = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
      values ('${userId}', ${bank}, 'Verdad RD', 'credit_card', 'DOP', 20000, -3000, -3000) returning id`).split('\n')[0]
    const usd = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
      values ('${userId}', ${bank}, 'Verdad US', 'credit_card', 'USD', 500, -10, -10) returning id`).split('\n')[0]
    sql(`update accounts set linked_card_id = '${dop}' where id = '${usd}'`)
    // The saved primary is the dollar side: Ajustes shows the card it belongs to.
    sql(`update profiles set primary_account_id = '${usd}' where id = '${userId}'`)
    const visible = Number(sql(`select count(*) from accounts where user_id = '${userId}' and is_active and linked_card_id is null`))

    await signIn(page)
    await page.goto('/settings?tab=currency')
    await expect(page.getByTestId('settings-hero-active-count')).toHaveAttribute('data-count', String(visible))
    const card = page.getByTestId('settings-hero-card')
    await expect(card).toHaveAttribute('data-account-id', dop)
    await snap(page, '89-settings-dual-card', errors)

    await page.getByTestId('settings-primary-picker').click()
    await expect(page.getByTestId('settings-primary-option')).toHaveCount(visible)
    await expect(page.locator(`[data-testid="settings-primary-option"][data-account-id="${usd}"]`)).toHaveCount(0)

    // The editor's preview: the same face as in Cuentas (available, both debts).
    await page.getByTestId('settings-primary-picker').click()
    await card.getByRole('button').click()
    await expect(page.getByTestId('account-form-preview')).toHaveAttribute('data-face', 'available')
  })

  test('M4: el ahorro del mes con la otra moneda convertida lleva "≈"', async ({ page }) => {
    // Main currency USD (A1); pesos earned this month are converted at today's market rate.
    const pesos = sql(`select id from accounts where user_id = '${userId}' and name = 'Nómina pesos'`)
    sql(`update profiles set monthly_savings_goal = 100 where id = '${userId}'`)
    sql(`insert into transactions (user_id, account_id, type, amount, description, date)
         values ('${userId}', '${pesos}', 'income', 6000, 'Ingreso QA', (now() at time zone 'America/Santo_Domingo')::date)`)
    await signIn(page)
    const savings = page.getByTestId('savings-goal')
    await expect(savings).toHaveAttribute('data-state', /progress|met/)
    await expect(savings.getByTestId('savings-goal-approx')).toBeVisible()
  })
})
