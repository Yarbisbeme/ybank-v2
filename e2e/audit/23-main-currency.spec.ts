import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Main currency (Ajustes → Moneda and Inicio's DOP | USD): one preference, saved in the profile,
// and totals across currencies converted only with a real rate, marked "≈" (owner's decisions,
// 2026-11-30). The E2E server uses a fixed market rate (playwright.config.ts). Requires 01.

const USD_ACCOUNT = 'Ahorro USD moneda QA'
const FAVOR_CARD = 'Tarjeta a favor QA'
let userId = ''

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${USD_ACCOUNT}', '${FAVOR_CARD}')`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
       values ('${userId}', ${bank}, '${USD_ACCOUNT}', 'savings', 'USD', 100, 100)`)
  // A card with money in favour: subtracting debts must not subtract it.
  sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
       values ('${userId}', ${bank}, '${FAVOR_CARD}', 'credit_card', 'DOP', 10000, 500, 500)`)
  sql(`update profiles set currency_preference = 'DOP' where id = '${userId}'`)
}

const preference = () => sql(`select currency_preference from profiles where id = '${userId}'`)
const hero = (page: Page) => page.getByRole('region', { name: 'Saldo general' })
const heroTotal = (page: Page) => hero(page).locator('[data-total-kind]')

/** The big figure in Inicio, as a number in its currency. */
async function heroAmount(page: Page): Promise<{ currency: string; amount: number }> {
  const text = (await heroTotal(page).locator('.money-hero').first().innerText()).replace(/\s+/g, ' ')
  const [, currency, amount] = text.match(/(DOP|USD)\s*([\d,.\-−]+)/) ?? []
  return { currency, amount: Number(amount.replace(/,/g, '').replace('−', '-')) }
}

async function chooseInSettings(page: Page, currency: 'DOP' | 'USD') {
  await page.goto('/settings')
  await page.getByRole('tab', { name: 'Moneda' }).click()
  await page.getByRole('group', { name: 'Seleccionar moneda principal' }).getByRole('button', { name: currency }).click()
}

test.describe.serial('Moneda principal y totales en varias monedas', () => {
  test.beforeAll(() => setup())

  test('con dólares y la tasa del día: el total es aproximado y dice qué incluye', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await expect(heroTotal(page)).toHaveAttribute('data-total-kind', 'combined')
    await expect(hero(page).getByLabel('aproximado')).toHaveText('≈')
    // The audit user is shared with other specs: what to expect comes from the DB.
    const sum = (currency: string) =>
      Number(sql(`select coalesce(sum(current_balance), 0) from accounts where user_id = '${userId}' and currency = '${currency}' and type <> 'credit_card' and is_active`))
    const pesos = sum('DOP')
    const dollars = sum('USD')
    const usdText = Math.abs(dollars).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const escapedUsd = usdText.replace('.', '\\.')
    // The amount carries its own sign: the sentence never puts an operator in front of it.
    const sign = dollars < 0 ? '[−-]\\s?' : ''
    await expect(hero(page).getByTestId('home-total-detail')).toHaveAttribute('data-kind', 'combined')
    await expect(hero(page).getByTestId('home-total-detail')).toContainText(new RegExp(`${sign}USD ${escapedUsd}`))
    // Regression: "+ − USD 1,750.00" read as money added when it was subtracted.
    expect(await hero(page).innerText()).not.toMatch(/\+\s*[−-]/)
    const { currency, amount } = await heroAmount(page)
    expect(currency).toBe('DOP')
    // Dollars at the fixed market rate (60) plus the bank's spread: never 1:1.
    expect(amount).toBeGreaterThan(pesos + dollars * 55)
    expect(amount).toBeLessThan(pesos + dollars * 70)
    await snap(page, '101-main-currency-combined', errors)
  })

  test('restar deudas con el anillo no resta el saldo a favor de una tarjeta', async ({ page }) => {
    await signIn(page)
    // Compare like with like: both readings after the rate arrived (combined total).
    await expect(heroTotal(page)).toHaveAttribute('data-total-kind', 'combined')
    const without = await heroAmount(page)
    // The ring by the total subtracts what you owe (owner 2026-12-20); it replaced «Con deudas».
    await hero(page).getByTestId('home-debt-ring').click()
    await expect(hero(page).getByTestId('home-debt-ring')).toHaveAttribute('aria-pressed', 'true')
    await expect(hero(page).getByTestId('home-total-label')).toHaveAttribute('data-mode', 'net')
    await expect(heroTotal(page)).toHaveAttribute('data-total-kind', 'combined')
    const debts = Number(sql(`select coalesce(sum(current_balance), 0) from accounts where user_id = '${userId}' and type = 'credit_card' and is_active and current_balance < 0 and currency = 'DOP'`))
    const usdDebts = Number(sql(`select coalesce(sum(current_balance), 0) from accounts where user_id = '${userId}' and type = 'credit_card' and is_active and current_balance < 0 and currency = 'USD'`))
    const withDebts = await heroAmount(page)
    if (debts === 0 && usdDebts === 0) expect(withDebts.amount).toBe(without.amount)
    else expect(withDebts.amount).toBeLessThan(without.amount)
    // Never more than without debts: money in favour is not added either.
    expect(withDebts.amount).toBeLessThanOrEqual(without.amount)
  })

  test('elijo USD en Ajustes: se guarda en el perfil e Inicio lo usa', async ({ page }) => {
    await signIn(page)
    await chooseInSettings(page, 'USD')
    await expect.poll(preference).toBe('USD')
    await page.goto('/dashboard')
    expect((await heroAmount(page)).currency).toBe('USD')
  })

  test('Home no duplica el selector de moneda y Ajustes vuelve a DOP', async ({ page }) => {
    await signIn(page)
    await expect(hero(page).getByRole('radiogroup', { name: 'Moneda de visualización' })).toHaveCount(0)
    await chooseInSettings(page, 'DOP')
    await expect.poll(preference).toBe('DOP')
    await page.goto('/dashboard')
    expect((await heroAmount(page)).currency).toBe('DOP')
  })

  test('en otro navegador (sin caché) arranca con la moneda guardada en el perfil', async ({ browser }) => {
    sql(`update profiles set currency_preference = 'USD' where id = '${userId}'`)
    const context = await browser.newContext()
    const page = await context.newPage()
    await signIn(page)
    expect((await heroAmount(page)).currency).toBe('USD')
    await context.close()
    sql(`update profiles set currency_preference = 'DOP' where id = '${userId}'`)
  })
})
