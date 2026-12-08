import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Doc 07, pending: the date range filter of Movimientos, and T8 (an income without category).
//
// Pantalla: Movimientos → Filtros → Rango de fechas
// Regla: el rango responde "¿en qué se fue mi dinero entre estas fechas?"
//   Escenario: elijo inicio y fin en el calendario
//     Entonces veo los movimientos de esas dos fechas y los de en medio, y ninguno de fuera
//   Escenario: elijo solo el inicio
//     Entonces veo desde esa fecha en adelante
//   Escenario: el rango no tiene movimientos
//     Entonces leo "No hay movimientos en este período" y "Limpiar" me devuelve todos
//   Escenario: atajo "Hoy"
//     Entonces solo veo los de hoy
// Regla: cada fila dice qué es (T8)
//   Escenario: un ingreso sin categoría
//     Entonces su fila dice "Movimiento", no "Transferencia"
//
// Dates are relative to public.today_rd() so the spec passes any day of the month. Requires 01.

const ACCOUNT = 'Auditoria rango QA'
const ROWS = {
  before: { label: 'Rango QA antes', offset: 12 },
  start: { label: 'Rango QA inicio', offset: 10 },
  inside: { label: 'Rango QA dentro', offset: 7 },
  end: { label: 'Rango QA fin', offset: 4 },
  after: { label: 'Rango QA despues', offset: 2 },
  today: { label: 'Rango QA hoy', offset: 0 },
} as const
type RowKey = keyof typeof ROWS
const ALL = Object.keys(ROWS) as RowKey[]
const INCOME = 'Rango QA ingreso sin categoria'

let accountId = ''
const dayOf = (offset: number) => sql(`select (public.today_rd() - ${offset})::text`)

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const mine = `(select id from accounts where user_id = '${userId}' and name = '${ACCOUNT}')`
  sql(`delete from transactions where account_id in ${mine}`)
  sql(`delete from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)
  accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
    values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${ACCOUNT}', 'savings', 'DOP', 50000, 50000)
    returning id`).split('\n')[0]
  for (const { label, offset } of Object.values(ROWS)) {
    sql(`insert into transactions (user_id, account_id, type, amount, description, date)
      values ('${userId}', '${accountId}', 'expense', 10, '${label}', public.today_rd() - ${offset})`)
  }
  // T8: an income with no category (seeded: the form always offers one).
  sql(`insert into transactions (user_id, account_id, type, amount, description, date, category_id)
    values ('${userId}', '${accountId}', 'income', 500, '${INCOME}', public.today_rd() - 1, null)`)
}

const row = (page: Page, label: string) => page.locator('main').getByRole('button').filter({ hasText: label })

async function openFilters(page: Page) {
  await signIn(page)
  await page.goto(`/transactions?accountId=${accountId}`)
  for (const key of ALL) await expect(row(page, ROWS[key].label)).toBeVisible()
  await page.getByRole('button', { name: /^Filtros/ }).click()
}

/** Day button of the calendar, as a screen reader names it ("5 de noviembre de 2026"). */
async function pickDay(page: Page, iso: string) {
  const name = new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${iso}T12:00:00Z`))
  const calendar = page.getByRole('dialog', { name: /calendario|fecha/i })
  // disabled: false skips the neighbouring month's days the grid shows greyed out.
  const day = calendar.getByRole('button', { name, exact: true, disabled: false })
  // The range can cross a month (start in the previous month, end in this one): move towards the day
  // from whatever month is showing, in either direction.
  for (let i = 0; i < 3 && !(await day.isVisible()); i++) {
    const shown = await calendar.locator('button[data-date]:not(:disabled)').first().getAttribute('data-date')
    const back = shown !== null && iso < shown
    await calendar.getByRole('button', { name: back ? /anterior/i : /siguiente/i }).click()
  }
  await day.click()
}

async function expectOnly(page: Page, shown: RowKey[]) {
  for (const key of ALL) {
    const r = row(page, ROWS[key].label)
    if (shown.includes(key)) await expect(r, `${key} debería verse`).toBeVisible()
    else await expect(r, `${key} no debería verse`).toHaveCount(0)
  }
}

/** What the database says lies in [from, to]: the screen must match it, not a guess. */
function inDb(from: number, to: number | null): RowKey[] {
  const labels = sql(`select string_agg(description, '|') from transactions
    where account_id = '${accountId}' and type = 'expense'
      and date >= public.today_rd() - ${from} ${to === null ? '' : `and date <= public.today_rd() - ${to}`}`).split('|')
  return ALL.filter((key) => labels.includes(ROWS[key].label))
}

test.describe.serial('Movimientos: filtro por rango de fechas', () => {
  test.beforeAll(setup)

  test('un rango elegido en el calendario incluye sus dos extremos y nada más', async ({ page }) => {
    const errors = watch(page)
    await openFilters(page)
    await page.getByRole('button', { name: 'Filtrar por rango de fechas' }).click()
    await pickDay(page, dayOf(ROWS.start.offset))
    await pickDay(page, dayOf(ROWS.end.offset))

    expect(inDb(ROWS.start.offset, ROWS.end.offset)).toEqual(['start', 'inside', 'end'])
    await expectOnly(page, ['start', 'inside', 'end'])
    await expect(page.getByRole('button', { name: /^Filtros \(1\)|^Filtros 1/ })).toBeVisible()
    await snap(page, '33-date-range', errors)
    expect(errors).toEqual([])
  })

  test('si solo elijo el inicio, veo desde esa fecha en adelante', async ({ page }) => {
    await openFilters(page)
    await page.getByRole('button', { name: 'Filtrar por rango de fechas' }).click()
    await pickDay(page, dayOf(ROWS.inside.offset))
    await page.keyboard.press('Escape')

    expect(inDb(ROWS.inside.offset, null)).toEqual(['inside', 'end', 'after', 'today'])
    await expectOnly(page, ['inside', 'end', 'after', 'today'])
  })

  test('un rango sin movimientos lo dice, y "Limpiar" devuelve todos', async ({ page }) => {
    await openFilters(page)
    await page.getByRole('button', { name: 'Filtrar por rango de fechas' }).click()
    await pickDay(page, dayOf(40))
    await pickDay(page, dayOf(35))

    await expect(page.getByText('No hay movimientos en este período')).toBeVisible()
    await expectOnly(page, [])

    await page.getByRole('button', { name: 'Limpiar', exact: true }).click()
    await expectOnly(page, ALL)
  })

  test('el atajo "Hoy" muestra solo los de hoy', async ({ page }) => {
    await openFilters(page)
    await page.getByRole('button', { name: 'Filtrar por rango de fechas' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Hoy', exact: true }).click()
    await expectOnly(page, ['today'])
  })

  test('T8: un ingreso sin categoría se llama "Movimiento"', async ({ page }) => {
    await signIn(page)
    await page.goto(`/transactions?accountId=${accountId}`)
    const income = row(page, INCOME)
    await expect(income).toBeVisible()
    await expect(income).toContainText(/Movimiento/)
    await expect(income).not.toContainText(/transferencia/i)
  })
})
