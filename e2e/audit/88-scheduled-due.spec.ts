import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// "El día que toca" (docs/propuestas/movimientos-programados.md §3; escenarios aprobados por el
// dueño 2026-12-15):
//
//   Escenario: lo que toca hoy, o quedó atrás, espera en Hoy con «Confirmar» y «Saltar esta vez»
//   Escenario: confirmo → la fila se queda donde estaba, ya anotada, y «Deshacer» la devuelve
//   Escenario: salto → la fila se cierra y «Deshacer» la trae de vuelta
//   Escenario: Por revisar muestra primero los programados, como recibos
//   Escenario: Inicio cuenta los programados en «Por revisar»
//   Escenario: el detalle de un movimiento programado dice «Viene de …» y lleva a su regla
//   Movimiento: al cargar, nada se anima; una fila que se va se cierra, nunca desaparece de golpe
//
// Requires 01 (the audit user and its default cash account). UI found by data-testid / id only,
// never by text or class. The waiting dates are written straight to the database, as the engine
// would leave them, so this spec does not wait for the daily run.

const me = () => `(select id from auth.users where email = '${auditUser().email}')`

const todayDr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date())

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

interface Due {
  schedule: string
  late: string
  today: string
}

/**
 * A daily rule from yesterday to today, asking each time: yesterday was missed and today waits.
 * Nothing is left for the engine (it starts generating tomorrow and the rule ends today).
 */
function makeDue(description: string): Due {
  const today = todayDr()
  const yesterday = addDays(today, -1)
  const schedule = sql(`insert into scheduled_transactions
      (user_id, client_id, type, account_id, amount, description, mode, frequency, weekdays,
       starts_on, ends_on, generate_from)
    select ${me()}, gen_random_uuid(), 'expense',
      (select id from accounts where user_id = ${me()} order by created_at, id limit 1),
      150, '${description}', 'ask', 'daily', array[1,2,3,4,5,6,7]::smallint[],
      '${yesterday}', '${today}', '${addDays(today, 1)}'
    returning id`)
  const late = sql(`insert into scheduled_occurrences (schedule_id, user_id, due_date, reason_code)
    values ('${schedule}', ${me()}, '${yesterday}', 'missed_day') returning id`)
  const now = sql(`insert into scheduled_occurrences (schedule_id, user_id, due_date)
    values ('${schedule}', ${me()}, '${today}') returning id`)
  return { schedule, late, today: now }
}

const occurrence = (id: string) => sql(`select status || ':' || coalesce(amount::float8::text, '') from scheduled_occurrences where id = '${id}'`)

function clearAll() {
  // Movements recorded from a rule first (their dates turn skipped), then the rules and their dates.
  sql(`delete from transactions where user_id = ${me()} and origin = 'scheduled'`)
  sql(`delete from scheduled_transactions where user_id = ${me()}`)
}

const dueRow = (page: Page, id: string) => page.locator(`[data-testid="due-row"][data-occurrence-id="${id}"]`)

test.beforeEach(() => {
  clearAll()
})

test.afterAll(() => {
  clearAll()
})

test.describe('escritorio', () => {
  test.use({ viewport: { width: 1440, height: 1000 } })

  test('Hoy: confirmar se queda en su lugar y Deshacer lo devuelve', async ({ page }) => {
    const errors = watch(page)
    const due = makeDue('e2e transporte')
    await signIn(page)
    await page.goto('/transactions')

    // Both wait at the top of Hoy, the late one first, and nothing came in animated.
    const rows = page.getByTestId('due-rows').getByTestId('due-row')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toHaveAttribute('data-occurrence-id', due.late)
    await expect(rows.nth(1)).toHaveAttribute('data-occurrence-id', due.today)
    await expect(rows.nth(0)).toHaveAttribute('data-motion', 'none')
    await expect(rows.nth(1)).toHaveAttribute('data-motion', 'none')
    await expect(dueRow(page, due.late).getByTestId('due-reason')).toBeVisible()
    await snap(page, '88-due-today', errors)

    // Confirm today's with another amount: the row stays where it was, now recorded.
    const todayRow = dueRow(page, due.today)
    await page.locator(`#due-amount-${due.today}`).fill('175')
    await todayRow.getByTestId('due-confirm').click()
    await expect(todayRow).toHaveAttribute('data-state', 'recorded')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(1)).toHaveAttribute('data-occurrence-id', due.today)
    expect(occurrence(due.today)).toBe('recorded:175')
    expect(sql(`select origin from transactions where id = (select transaction_id from scheduled_occurrences where id = '${due.today}')`)).toBe('scheduled')

    // Undo puts it back to wait, in the same place.
    await todayRow.getByTestId('due-undo').click()
    await expect(todayRow).toHaveAttribute('data-state', 'pending')
    await expect(rows).toHaveCount(2)
    await expect.poll(() => occurrence(due.today).split(':')[0]).toBe('pending')
    expect(errors).toEqual([])
  })

  test('Hoy: saltar cierra la fila y Deshacer la trae', async ({ page }) => {
    const errors = watch(page)
    const due = makeDue('e2e transporte')
    await signIn(page)
    await page.goto('/transactions')

    const rows = page.getByTestId('due-rows').getByTestId('due-row')
    await expect(rows).toHaveCount(2)
    await dueRow(page, due.late).getByTestId('due-skip').click()

    // It closes (collapse), then leaves; the other one is still there.
    await expect(dueRow(page, due.late)).toHaveCount(0)
    await expect(rows).toHaveCount(1)
    await expect(page.getByTestId('due-skipped')).toBeVisible()
    await expect.poll(() => occurrence(due.late).split(':')[0]).toBe('skipped')

    await page.locator('[data-sonner-toast] [data-action]').click()
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toHaveAttribute('data-occurrence-id', due.late)
    await expect.poll(() => occurrence(due.late).split(':')[0]).toBe('pending')
    expect(errors).toEqual([])
  })

  test('Por revisar: los programados van primero, como recibos', async ({ page }) => {
    const errors = watch(page)
    const due = makeDue('e2e transporte')
    await signIn(page)

    // The Buzón opens from Inicio only (owner 2026-12-14).
    await page.goto('/dashboard')
    await page.getByTestId('inbox-trigger').filter({ visible: true }).click()
    const card = page.getByTestId('review-scheduled')
    await expect(card).toBeVisible()
    await expect(card).toHaveAttribute('data-occurrence-id', due.late)
    await snap(page, '88-review-scheduled', errors)

    // Confirm the late one: a receipt with «Deshacer», and the next card is today's.
    await card.getByTestId('review-scheduled-confirm').click()
    await expect(page.getByTestId('inbox-scheduled-confirmed')).toBeVisible()
    await expect(card).toHaveAttribute('data-occurrence-id', due.today)
    await expect.poll(() => occurrence(due.late).split(':')[0]).toBe('recorded')

    // Skip today's: no scheduled card is left.
    await card.getByTestId('review-scheduled-skip').click()
    await expect(page.getByTestId('review-scheduled')).toHaveCount(0)
    await expect.poll(() => occurrence(due.today).split(':')[0]).toBe('skipped')
    expect(errors).toEqual([])
  })

  test('el detalle dice «Viene de» y lleva a la regla', async ({ page }) => {
    const errors = watch(page)
    const due = makeDue('e2e transporte')
    await signIn(page)
    await page.goto('/transactions')
    await dueRow(page, due.today).getByTestId('due-confirm').click()
    await expect(dueRow(page, due.today)).toHaveAttribute('data-state', 'recorded')
    const txId = sql(`select transaction_id from scheduled_occurrences where id = '${due.today}'`)

    // Back on Movimientos the movement is in the ledger, marked as scheduled.
    await page.reload()
    const moved = page.locator(`[data-testid="move-row"][data-origin="scheduled"]`)
    await expect(moved).toHaveCount(1)
    await expect(moved.getByTestId('move-row-repeat')).toBeVisible()
    await moved.click()

    const detail = page.getByTestId('transaction-detail')
    await expect(detail).toBeVisible()
    const origin = detail.getByTestId('move-from-schedule')
    await expect(origin).toHaveAttribute('data-schedule-id', due.schedule)
    expect(txId).not.toBe('')
    await origin.click()

    // Programados, with that rule's sheet open on the page itself (one layer).
    await expect(page.getByTestId('scheduled-page')).toBeVisible()
    await expect(page.getByTestId('schedule-sheet')).toHaveAttribute('data-schedule-id', due.schedule)
    // It ends today: no date is left, which is not a failure.
    await expect(page.getByTestId('schedule-dates-hint')).toHaveAttribute('data-left', '0')
    expect(errors).toEqual([])
  })
})

test.describe('teléfono', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('Inicio cuenta los programados en Por revisar', async ({ page }) => {
    const errors = watch(page)
    // With nothing to review there is no row, so the first two dates are there before looking.
    makeDue('e2e transporte')
    await signIn(page)
    const row = page.getByTestId('home-review-row')
    await expect(row).toBeVisible()
    await expect.poll(async () => Number(await row.getAttribute('data-count'))).toBeGreaterThanOrEqual(2)
    const before = Number(await row.getAttribute('data-count'))

    makeDue('e2e almuerzo')
    await page.reload()
    await expect(page.getByTestId('home-review-row')).toHaveAttribute('data-count', String(before + 2))
    expect(errors).toEqual([])
  })
})
