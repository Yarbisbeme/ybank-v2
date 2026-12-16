import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// A repeating expense with a breakdown (docs/propuestas/movimientos-programados.md §7; escenarios
// aprobados por el dueño 2026-12-15, «en todos lados»):
//
//   Escenario: en el + desgloso y elijo «Se repite» → la regla guarda los ítems y el total es su suma
//   Escenario: el día que toca, Hoy enseña los ítems; cambio uno y el total se recalcula
//   Escenario: un ítem sin monto no se puede confirmar, y lo dice
//   Escenario: Por revisar y la hoja de la regla enseñan el desglose
//   Movimiento: al cargar nada se anima; los ítems abren su alto, nunca aparecen de golpe
//
// Requires 01 (the audit user, its default cash account and its expense categories). UI found by
// data-testid / id only, never by text or class. Waiting dates are written straight to the
// database, as the engine would leave them.

test.use({ viewport: { width: 1440, height: 1000 } })

const me = () => `(select id from auth.users where email = '${auditUser().email}')`

const todayDr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date())

/** Two expense categories the audit user can pick (their own or the shared ones), for the two parts. */
function expenseCategories(): [string, string] {
  const ids = sql(`select id from categories where (user_id = ${me()} or user_id is null) and type = 'expense'
    and parent_id is null order by name, id limit 2`).split('\n')
  expect(ids, 'the audit user has two expense categories').toHaveLength(2)
  return [ids[0], ids[1]]
}

function clearAll() {
  sql(`delete from transactions where user_id = ${me()} and origin = 'scheduled'`)
  sql(`delete from scheduled_transactions where user_id = ${me()}`)
}

interface SplitDue {
  schedule: string
  occurrence: string
}

/** A daily expense of 150 split as 100 + 50 that asks each time, waiting today. */
function makeSplitDue(description: string): SplitDue {
  const [a, b] = expenseCategories()
  const today = todayDr()
  const items = JSON.stringify([
    { name: 'e2e guagua', category_id: a, amount: 100 },
    { name: 'e2e concho', category_id: b, amount: 50 },
  ])
  const schedule = sql(`insert into scheduled_transactions
      (user_id, client_id, type, account_id, amount, description, mode, frequency, weekdays,
       starts_on, ends_on, generate_from, items)
    select ${me()}, gen_random_uuid(), 'expense',
      (select id from accounts where user_id = ${me()} order by created_at, id limit 1),
      150, '${description}', 'ask', 'daily', array[1,2,3,4,5,6,7]::smallint[],
      '${today}', '${today}', '${today}'::date + 1, '${items}'::jsonb
    returning id`)
  const occurrence = sql(`insert into scheduled_occurrences (schedule_id, user_id, due_date)
    values ('${schedule}', ${me()}, '${today}') returning id`)
  return { schedule, occurrence }
}

const dueRow = (page: Page, id: string) => page.locator(`[data-testid="due-row"][data-occurrence-id="${id}"]`)

/** Picks a category in a breakdown row by its id (the option's id ends with it). */
async function pickPartCategory(page: Page, row: number, categoryId: string) {
  await page.getByTestId(`form-split-item-${row}-category`).locator('[role="combobox"]').click()
  await page.locator(`[role="option"][id$="-opt-${categoryId}"]`).click()
}

const partAmount = (page: Page, row: number) => page.getByTestId(`form-split-item-${row}-amount`).locator('input').first()

test.beforeEach(() => {
  clearAll()
})

test.afterAll(() => {
  clearAll()
})

test('el + guarda una regla con desglose y el total es la suma de los ítems', async ({ page }) => {
  const errors = watch(page)
  const [a, b] = expenseCategories()
  const cash = sql(`select id from accounts where user_id = ${me()} and type = 'cash' order by created_at, id limit 1`)
  const note = `Audit transporte ${Date.now()}`
  await signIn(page)
  await page.getByTestId('new-transaction').click()
  await expect(page.locator('#tx-account')).toBeVisible()

  await page.locator('#tx-account').click()
  await page.locator(`#tx-account-listbox-opt-${cash}`).click()
  await page.locator('#tx-amount').last().fill('100')
  await page.locator('#tx-note').fill(note)

  // On load the breakdown is closed and never animated; opening it opens its height.
  await expect(page.getByTestId('form-split-reveal')).toHaveCount(0)
  await page.getByTestId('tx-split-toggle').click()
  await expect(page.getByTestId('tx-split-toggle')).toHaveAttribute('data-state', 'on')
  await expect(page.getByTestId('form-split-reveal')).toBeVisible()

  // The amount typed first moves into the first item; the total follows the items from now on.
  const total = page.getByTestId('form-split-total')
  await expect(total).toHaveAttribute('data-total', '100.00')
  await expect(page.locator('#tx-amount').last()).toBeDisabled()

  await page.getByTestId('form-split-item-0-name').locator('input').fill('Guagua')
  await pickPartCategory(page, 0, a)
  await partAmount(page, 0).fill('60')
  await expect(total).toHaveAttribute('data-total', '60.00')

  await page.getByTestId('form-split-add').click()
  await expect(page.getByTestId('form-split-count')).toHaveAttribute('data-count', '2')
  await page.getByTestId('form-split-item-1-name').locator('input').fill('Concho')
  await pickPartCategory(page, 1, b)
  await partAmount(page, 1).fill('40')
  await expect(total).toHaveAttribute('data-total', '100.00')

  // «Se repite» stays available with a breakdown: every day, written down by itself in cash.
  await page.getByTestId('form-repeat-daily').click()
  await page.getByTestId('form-weekday-6').click()
  await page.getByTestId('form-weekday-7').click()
  await expect(page.getByTestId('form-due-mode-auto')).toHaveAttribute('aria-checked', 'true')
  await snap(page, '89-form-split-repeat', errors)

  await page.getByTestId('tx-submit').click()
  await expect(page.locator('#tx-account')).toHaveCount(0)

  // The rule keeps both items and its amount is their sum.
  const rule = () =>
    sql(`select id || '|' || amount::float8 || '|' || jsonb_array_length(items) || '|' || (category_id is null)
         from scheduled_transactions where user_id = ${me()} and description = '${note}'`)
  await expect.poll(rule).toMatch(/\|100\|2\|true$/)
  const id = rule().split('|')[0]

  // Today's movement was written down with the same breakdown.
  expect(sql(`select count(*) || '|' || sum(i.total_price)::float8 from transaction_items i
              join scheduled_occurrences o on o.transaction_id = i.transaction_id
              where o.schedule_id = '${id}' and o.due_date = '${todayDr()}'`)).toBe('2|100')
  expect(errors).toEqual([])
})

test('Hoy enseña los ítems, cambio uno y se confirma con el nuevo total', async ({ page }) => {
  const errors = watch(page)
  const due = makeSplitDue('e2e transporte desglosado')
  await signIn(page)
  await page.goto('/transactions')

  const row = dueRow(page, due.occurrence)
  await expect(row).toBeVisible()
  await expect(row).toHaveAttribute('data-motion', 'none')
  await expect(row.getByTestId('due-amount')).toHaveAttribute('data-amount', '150')

  // The items are closed on load, and open their height when asked.
  const toggle = row.getByTestId('due-parts-toggle')
  const parts = page.locator(`#due-parts-${due.occurrence}`)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(parts).toHaveCount(0)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(parts).toBeVisible()
  await expect(page.getByTestId('due-parts')).toHaveAttribute('data-motion', 'none')
  await expect.poll(() => page.getByTestId('due-parts').evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(0)
  await expect(parts.getByTestId('due-part-amount-0')).toHaveValue('100')
  await expect(parts.getByTestId('due-part-amount-1')).toHaveValue('50')
  await snap(page, '89-due-parts', errors)

  // An item without an amount cannot be confirmed, and says why.
  await parts.getByTestId('due-part-amount-1').fill('0')
  await expect(page.getByTestId('due-parts-invalid')).toBeVisible()
  await expect(row.getByTestId('due-confirm')).toBeDisabled()

  // Another amount: the total is recalculated and the movement takes both items.
  await parts.getByTestId('due-part-amount-1').fill('80')
  await expect(page.getByTestId('due-parts-invalid')).toHaveCount(0)
  await expect(row.getByTestId('due-amount')).toHaveAttribute('data-amount', '180')
  await row.getByTestId('due-confirm').click()
  await expect(row).toHaveAttribute('data-state', 'recorded')

  await expect
    .poll(() => sql(`select status || ':' || coalesce(amount::float8::text, '') || ':' || coalesce(jsonb_array_length(items), 0)
                     from scheduled_occurrences where id = '${due.occurrence}'`))
    .toBe('recorded:180:2')
  expect(sql(`select count(*) || '|' || sum(i.total_price)::float8 from transaction_items i
              join scheduled_occurrences o on o.transaction_id = i.transaction_id
              where o.id = '${due.occurrence}'`)).toBe('2|180')
  // The rule itself keeps its plan.
  expect(sql(`select amount::float8 || '|' || (items->1->>'amount') from scheduled_transactions where id = '${due.schedule}'`)).toBe('150|50')
  expect(errors).toEqual([])
})

test('Por revisar y la hoja de la regla enseñan el desglose', async ({ page }) => {
  const errors = watch(page)
  const due = makeSplitDue('e2e transporte desglosado')
  await signIn(page)
  // The inbox opens from Inicio (#309).
  await page.goto('/dashboard')

  await page.getByTestId('inbox-trigger').filter({ visible: true }).click()
  const card = page.getByTestId('review-scheduled')
  await expect(card).toHaveAttribute('data-occurrence-id', due.occurrence)
  await expect(card.getByTestId('review-scheduled-parts')).toHaveAttribute('data-count', '2')
  await snap(page, '89-review-parts', errors)

  await page.goto('/transactions/scheduled')
  const rule = page.locator(`[data-testid="scheduled-row"][data-schedule-id="${due.schedule}"]`)
  await expect(rule.getByTestId('scheduled-row-parts')).toHaveAttribute('data-count', '2')
  await rule.click()
  const sheet = page.getByTestId('schedule-sheet')
  await expect(sheet).toHaveAttribute('data-schedule-id', due.schedule)
  await expect(sheet.getByTestId('schedule-parts')).toHaveAttribute('data-count', '2')
  await expect(sheet.getByTestId('schedule-parts-0')).toBeVisible()
  // This rule ends today and today's date is already made: it says so, with no empty boxes and no
  // failed request (the end date is before the next date it would make).
  await expect(sheet.getByTestId('schedule-no-dates')).toBeVisible()
  await expect(sheet.locator('[data-testid^="schedule-date-"]')).toHaveCount(0)
  await expect(sheet.locator('li[aria-hidden]')).toHaveCount(0)
  await snap(page, '89-sheet-parts', errors)
  expect(errors).toEqual([])
})
