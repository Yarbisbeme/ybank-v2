import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// T4a (doc 09 §5): a dual-currency card is ONE card, and its face answers "how much
// can I spend?". Amounts come from credit_card_summary. Requires 01 (audit user).

const PRIMARY = 'Unificada RD'
const SECONDARY = 'Unificada US'
const NO_LIMIT = 'Sin límite QA'
const OVER = 'Pasada QA'

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  sql(`delete from accounts where user_id = '${userId}' and name in ('${PRIMARY}', '${SECONDARY}', '${NO_LIMIT}', '${OVER}')`)
  const dop = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
    values ('${userId}', ${bank}, '${PRIMARY}', 'credit_card', 'DOP', 100000, -12000, -12000) returning id`).split('\n')[0]
  const usd = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
    values ('${userId}', ${bank}, '${SECONDARY}', 'credit_card', 'USD', null, -140, -140) returning id`).split('\n')[0]
  sql(`update accounts set linked_card_id = '${dop}' where id = '${usd}'`)
  return { dop, usd, userId, bank }
}

/** The face of a card, found by the name on its "Abrir cuenta" overlay. */
const face = (page: Page, name: string) =>
  page.locator('article', { has: page.getByRole('button', { name: `Abrir cuenta ${name}` }) })
    .locator('visible=true')
    .first()

/** Inicio shows a stack: only the card in front opens, so bring it there by its dash first. */
async function frontOnInicio(page: Page, name: string) {
  await page.getByRole('tab', { name, exact: true }).filter({ visible: true }).first().click()
  return face(page, name)
}

test.describe.serial('Una tarjeta bimoneda es una sola tarjeta', () => {
  let ids: ReturnType<typeof setup>

  test.beforeAll(() => {
    ids = setup()
  })

  // The over-limit card would raise every later spec's credit use: it leaves with this spec.
  test.afterAll(() => {
    sql(`delete from accounts where user_id = '${ids.userId}' and name = '${OVER}'`)
  })

  test('el Inicio la muestra una sola vez, con su parte en US$ dentro', async ({ page }) => {
    await signIn(page)
    await expect(await frontOnInicio(page, PRIMARY)).toBeVisible()
    await expect(page.getByRole('button', { name: `Abrir cuenta ${SECONDARY}` })).toHaveCount(0)
    // Its dollar side has no card (nor dash) of its own.
    await expect(page.getByRole('tab', { name: SECONDARY, exact: true })).toHaveCount(0)
  })

  test('la cara muestra lo disponible (≈) sin repetir "Debes" cuando hay límite', async ({ page }) => {
    await signIn(page)
    const card = await frontOnInicio(page, PRIMARY)
    await expect(card.getByTestId('card-face-lead')).toHaveAttribute('data-kind', 'available')
  })

  test('el saldo a favor se muestra aparte y no suma al disponible', async ({ page }) => {
    sql(`update accounts set current_balance = 25, initial_balance = 25 where id = '${ids.usd}'`)
    await signIn(page)
    const card = await frontOnInicio(page, PRIMARY)
    await expect(card.getByTestId('card-face-favor')).toContainText('USD 25.00')
    // limit 100,000 - peso debt 12,000; the 25 in favour is not available credit.
    await expect(card.getByTestId('card-face-lead')).toContainText('DOP 88,000.00')
    sql(`update accounts set current_balance = -140, initial_balance = -140 where id = '${ids.usd}'`)
  })

  test('un enlace a la parte en US$ abre la tarjeta a la que pertenece', async ({ page }) => {
    await signIn(page)
    await page.goto(`/accounts?accountId=${ids.usd}`)
    await page.waitForURL(new RegExp(`accountId=${ids.dop}`))
    await expect(face(page, PRIMARY)).toBeVisible()
  })

  test('la salud de crédito del Inicio cuenta también la deuda en dólares', async ({ page }) => {
    await signIn(page)
    const meter = page.getByRole('meter').filter({ visible: true }).first()
    // Peso debt alone is 12% of the limit; the USD 140 (at ~50–80 DOP) adds more.
    await expect
      .poll(async () => Number(await meter.getAttribute('aria-valuenow')))
      .toBeGreaterThan(12)
  })

  test('una tarjeta sin límite muestra solo lo que debe, sin "disponible"', async ({ page }) => {
    sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
      values ('${ids.userId}', ${ids.bank}, '${NO_LIMIT}', 'credit_card', 'DOP', null, -500, -500)`)
    await signIn(page)
    const card = await frontOnInicio(page, NO_LIMIT)
    await expect(card.getByTestId('card-face-lead')).toHaveAttribute('data-kind', 'debt')
  })

  test('pasada del límite: lo dice con palabras y la cifra va sin signo', async ({ page }) => {
    // Limit 10,000 and 12,000 owed: 2,000 past the limit (owner 2026-12-20).
    // Created first, so it leads the stack and its dot is inside the window however many cards
    // the audit user has (cards are ordered by creation).
    const id = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, created_at)
      values ('${ids.userId}', ${ids.bank}, '${OVER}', 'credit_card', 'DOP', 10000, -12000, -12000, '2000-01-01') returning id`).split('\n')[0]
    await signIn(page)
    await page.locator(`[data-testid="card-stack-dot"][data-account-id="${id}"]`).filter({ visible: true }).first().click()
    const card = face(page, OVER)
    const lead = card.getByTestId('card-face-lead')
    await expect(lead).toHaveAttribute('data-kind', 'available')
    await expect(lead).toHaveAttribute('data-over-limit', 'true')
    await expect(card.getByTestId('card-face-label')).toBeVisible()
    await expect(lead).toContainText('DOP 2,000.00')
    await expect(lead).not.toContainText(/[−-]\s?DOP/)
  })
})
