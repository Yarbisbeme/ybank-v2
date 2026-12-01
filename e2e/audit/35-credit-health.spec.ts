import { test, expect } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Doc 07, pending: the credit health block of Inicio, end to end.
//
// Pantalla: Inicio → Salud financiera
// Regla: la cifra es la de Postgres (credit_card_summary), no una cuenta propia
//   Escenario: una tarjeta DOP con límite 10,000 y deuda 2,500 → "25% usado" y "Óptimo"
// Regla: el aviso de corte dice la verdad
//   Escenario: el corte es hoy → lo avisa (hoy lo calcula como 30 días y no avisa)
// Requires 01.

const CARD = 'Salud QA'
let cardId = ''

test.describe.serial('Inicio: salud de crédito', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    const userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`delete from accounts where user_id = '${userId}' and name = '${CARD}'`)
    // The only active credit card of this user, so the block reflects it alone.
    sql(`update accounts set is_active = false where user_id = '${userId}' and type = 'credit_card'`)
    cardId = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
      values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${CARD}', 'credit_card', 'DOP', 10000, -2500, -2500)
      returning id`).split('\n')[0]
  })

  test('cuenta lo usado sobre el límite igual que Postgres: 25 % y "Óptimo"', async ({ page }) => {
    expect(Number(sql(`select round(used_percent) from public.credit_card_summary('${cardId}', 60)`))).toBe(25)
    await signIn(page)
    await expect(page.getByText(/25% usado/)).toBeVisible()
    await expect(page.getByText('Óptimo', { exact: true })).toBeVisible()
  })

  test.fail('KNOWN BUG: si el corte es hoy, no avisa (lo cuenta como 30 días)', async ({ page }) => {
    sql(`update accounts set cutoff_day = extract(day from public.today_rd())::int where id = '${cardId}'`)
    await signIn(page)
    await expect(page.getByText(/25% usado/)).toBeVisible()
    await expect(page.getByText(/Tu corte es/)).toBeVisible({ timeout: 5_000 })
  })
})
