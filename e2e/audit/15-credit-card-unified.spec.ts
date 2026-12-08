import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// T4a (doc 09 §5): a dual-currency card is ONE card, and its face answers "how much
// can I spend?". Amounts come from credit_card_summary. Requires 01 (audit user).

const PRIMARY = 'Unificada RD'
const SECONDARY = 'Unificada US'
const NO_LIMIT = 'Sin límite QA'

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  sql(`delete from accounts where user_id = '${userId}' and name in ('${PRIMARY}', '${SECONDARY}', '${NO_LIMIT}')`)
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
    await expect(card.getByText('Disponible ≈')).toBeVisible()
    await expect(card.getByText(/Debes/)).toHaveCount(0)
  })

  test('el saldo a favor se muestra aparte y no suma al disponible', async ({ page }) => {
    sql(`update accounts set current_balance = 25, initial_balance = 25 where id = '${ids.usd}'`)
    await signIn(page)
    const card = await frontOnInicio(page, PRIMARY)
    await expect(card.getByText('A favor USD 25.00')).toBeVisible()
    // limit 100,000 - peso debt 12,000; the 25 in favour is not available credit.
    await expect(card.getByText('DOP 88,000.00')).toBeVisible()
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
    await expect(card.getByText('Debes', { exact: true })).toBeVisible()
    await expect(card.getByText('Disponible ≈')).toHaveCount(0)
  })
})
