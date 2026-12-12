import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Doc 07, pending: the credit health block of Inicio, end to end.
//
// Pantalla: Inicio → Crédito (escritorio; en móvil la fila callada, 53)
// Regla: la cifra es la de Postgres (credit_card_summary), no una cuenta propia
//   Escenario: una tarjeta DOP con límite 10,000 y deuda 2,500 → "25% usado" y "Óptimo"
// Regla: el aviso de corte dice la verdad
//   Escenario: sin día de corte → "Sin día de corte", sin plazo inventado (antes se inventaba el día 30)
//   Escenario: el corte es hoy → "Corte hoy" (antes lo contaba como 30 días)
//   Escenario: el corte es mañana → "Corte mañana"
// The dates come from credit_card_cycle (Postgres), not from the browser.
// Requires 01.

const CARD = 'Salud QA'
let cardId = ''

/** This card's row in the credit column of Inicio (desktop). */
const cardRow = (page: Page) =>
  page
    .getByRole('region', { name: 'Crédito', exact: true })
    .locator(`[data-testid="credit-card-row"][data-account-id="${cardId}"]`)
const cutoff = (page: Page) => cardRow(page).getByTestId('credit-card-cutoff')

test.describe.serial('Inicio: salud de crédito', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    const userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`delete from accounts where user_id = '${userId}' and name = '${CARD}'`)
    // The only active credit card of this user, so the block reflects it alone.
    // Only the primary side: archiving it archives the dollar side too (a trigger), and updating
    // both in one statement makes Postgres reject the row the trigger already changed.
    sql(`update accounts set is_active = false where user_id = '${userId}' and type = 'credit_card' and linked_card_id is null`)
    cardId = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
      values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${CARD}', 'credit_card', 'DOP', 10000, -2500, -2500)
      returning id`).split('\n')[0]
  })

  test('cuenta lo usado sobre el límite igual que Postgres: 25 % y "Óptimo"', async ({ page }) => {
    expect(Number(sql(`select round(used_percent) from public.credit_card_summary('${cardId}', 60)`))).toBe(25)
    await signIn(page)
    // Desktop: the credit column of Inicio (phones: the quiet row, 53).
    const credit = page.getByRole('region', { name: 'Crédito', exact: true })
    await expect(credit.getByTestId('credit-usage')).toHaveAttribute('data-percent', '25')
    await expect(credit.getByTestId('credit-badge')).toHaveAttribute('data-badge', 'optimal')
  })

  test('sin día de corte no inventa un aviso de corte', async ({ page }) => {
    sql(`update accounts set cutoff_day = null where id = '${cardId}'`)
    await signIn(page)
    await expect(cutoff(page)).toHaveAttribute('data-kind', 'none')
    await expect(cutoff(page)).not.toHaveAttribute('data-days', /.*/)
  })

  test('si el corte es hoy, dice "Corte hoy"', async ({ page }) => {
    sql(`update accounts set cutoff_day = extract(day from public.today_rd())::int where id = '${cardId}'`)
    await signIn(page)
    await expect(cutoff(page)).toHaveAttribute('data-kind', 'today')
  })

  test('si el corte es mañana, dice "Corte mañana"', async ({ page }) => {
    sql(`update accounts set cutoff_day = extract(day from public.today_rd() + 1)::int where id = '${cardId}'`)
    await signIn(page)
    await expect(cutoff(page)).toHaveAttribute('data-kind', 'days')
    await expect(cutoff(page)).toHaveAttribute('data-days', '1')
  })
})
