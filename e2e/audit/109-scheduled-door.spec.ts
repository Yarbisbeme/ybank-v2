import { test, expect } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Movimientos critique point 6 (approved 2026-12-21): the arrows button leaves the header. The door
// to Programados is «Esta semana viene»; when the rules have nothing this week, only «Ver los
// programados» stays, so there is always a way in.
//
//   Escenario: con una regla que empieza en diez días, no hay filas, pero el enlace a Programados queda
//   Escenario: la cabecera ya no tiene el botón de las flechas
//
// Requires 01 (the audit user and its default cash account). UI found by data-testid only. The rule
// is written straight to the database and removed at the end.

test.use({ viewport: { width: 390, height: 844 } })

const me = () => `(select id from auth.users where email = '${auditUser().email}')`
const todayDr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date())

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const DESCRIPTION = 'Puerta de Programados 109'
// Like 87: no other rule may have dates this week, or the rows would show instead of the door.
const clear = () => sql(`delete from scheduled_transactions where user_id = ${me()}`)

test.beforeAll(() => {
  clear()
  const later = addDays(todayDr(), 10)
  sql(`insert into scheduled_transactions
      (user_id, client_id, type, account_id, amount, description, mode, frequency, month_day,
       starts_on, generate_from)
    select ${me()}, gen_random_uuid(), 'expense',
      (select id from accounts where user_id = ${me()} order by created_at, id limit 1),
      150, '${DESCRIPTION}', 'ask', 'monthly', ${Number(later.slice(8, 10))},
      '${later}', '${later}'
    returning id`)
})

test.afterAll(() => {
  clear()
})

test('sin nada esta semana, Programados sigue a un toque', async ({ page }) => {
  const errors = watch(page)
  await signIn(page)
  await page.goto('/transactions')
  // On a phone the + lives in the bar; wait for the door itself, then look at the header.
  const door = page.getByTestId('upcoming-door')
  await expect(door).toBeVisible()
  await expect(page.getByTestId('scheduled-entry')).toHaveCount(0)
  await expect(page.getByTestId('upcoming-row')).toHaveCount(0)
  await snap(page, '109-scheduled-door', errors)

  await door.getByTestId('upcoming-see-all').click()
  await expect(page.getByTestId('scheduled-page')).toBeVisible()
  expect(errors).toEqual([])
})
