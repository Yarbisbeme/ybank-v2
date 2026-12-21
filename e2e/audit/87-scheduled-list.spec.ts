import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Movimientos «Esta semana viene», the Programados page and its sheet
// (docs/propuestas/movimientos-programados.md §2; escenarios aprobados por el dueño 2026-12-15):
//
//   Escenario: con reglas, arriba de Hoy sale «Esta semana viene», en cajas punteadas y en gris, y no cuenta en saldos
//   Escenario: «Ver los programados» abre la página con el resumen hasta fin de mes
//   Escenario: salto una fecha → se tacha, dice «Saltada esa vez» y «Deshacer» la devuelve
//   Escenario: pausar → la fila queda «En pausa» y deja de sumar; reanudar la devuelve
//   Escenario: terminar → sale de la lista con «Deshacer»
//   Movimiento: al cargar, nada se anima; solo cambia lo que el usuario toca
//
// Requires 01 (the audit user and its default cash account). UI found by data-testid / id only,
// never by text or class. Rules are written straight to the database so this spec does not
// depend on the form (86 covers it).

test.use({ viewport: { width: 1440, height: 1000 } })

const me = () => `(select id from auth.users where email = '${auditUser().email}')`

const todayDr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date())

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** A daily rule, every weekday, starting tomorrow: it always has dates this week. */
function makeRule(description: string): string {
  const tomorrow = addDays(todayDr(), 1)
  return sql(`insert into scheduled_transactions
      (user_id, client_id, type, account_id, amount, description, mode, frequency, weekdays,
       starts_on, generate_from)
    select ${me()}, gen_random_uuid(), 'expense',
      (select id from accounts where user_id = ${me()} order by created_at, id limit 1),
      150, '${description}', 'ask', 'daily', array[1,2,3,4,5,6,7]::smallint[],
      '${tomorrow}', '${tomorrow}'
    returning id`)
}

const clearRules = () => sql(`delete from scheduled_transactions where user_id = ${me()}`)

const row = (page: Page, id: string) => page.locator(`[data-testid="scheduled-row"][data-schedule-id="${id}"]`)

test.beforeEach(() => {
  clearRules()
})

test.afterAll(() => {
  clearRules()
})

test('sin reglas, Movimientos se ve como siempre', async ({ page }) => {
  const errors = watch(page)
  await signIn(page)
  await page.goto('/transactions')
  await expect(page.getByTestId('new-transaction')).toBeVisible()
  // Reveal keeps its content mounted to animate a later opening: closed, it takes no height and is inert.
  const reveal = page.getByTestId('upcoming-reveal')
  await expect(reveal).toHaveAttribute('aria-hidden', 'true')
  await expect(reveal).toHaveAttribute('data-motion', 'none')
  await expect(reveal).toHaveCSS('height', '0px')
  await expect(page.getByTestId('upcoming-row')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('Esta semana viene, la página y la hoja', async ({ page }) => {
  const errors = watch(page)
  const id = makeRule('e2e transporte')
  await signIn(page)
  await page.goto('/transactions')

  // On a first visit the dates are fetched after the rules, so they may arrive after the list was
  // painted: then the block opens its height ('enter') instead of popping in; if they were already
  // there it simply shows ('none'). Either way it ends fully open, nothing cut.
  const block = page.getByTestId('upcoming-block')
  const reveal = page.getByTestId('upcoming-reveal')
  await expect(block).toBeVisible()
  await expect(reveal).toHaveAttribute('data-motion', /^(none|enter)$/)
  await expect.poll(() => reveal.evaluate((el) => {
    const outer = el.getBoundingClientRect().height
    const inner = el.firstElementChild?.getBoundingClientRect().height ?? 0
    return inner > 0 && Math.abs(outer - inner) < 1
  })).toBe(true)
  const rows = block.getByTestId('upcoming-row')
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toHaveAttribute('data-schedule-id', id)
  await expect(rows.first()).toHaveAttribute('data-date', addDays(todayDr(), 1))
  // In a low voice (Movimientos critique point 4): the row keeps its dotted box (the owner kept it),
  // the card mark is only outlined, and the first date reads in words.
  await expect(rows.first()).toHaveCSS('border-top-style', 'dashed')
  await expect(rows.first().getByTestId('upcoming-mark')).toHaveCSS('border-top-style', 'dashed')
  await expect(rows.first().getByTestId('upcoming-when')).not.toBeEmpty()
  await snap(page, '87-week-ahead', errors)

  // «Ver los programados» opens the page.
  await page.getByTestId('upcoming-see-all').click()
  await expect(page.getByTestId('scheduled-page')).toBeVisible()
  await expect(page.getByTestId('scheduled-summary')).toBeVisible()
  await expect(page.getByTestId('scheduled-summary-expense').first()).toBeVisible()
  await expect(row(page, id)).toHaveAttribute('data-state', 'active')
  await expect(row(page, id)).toHaveAttribute('data-motion', 'none')
  await snap(page, '87-scheduled-page', errors)

  // The sheet: five next dates.
  await row(page, id).click()
  const sheet = page.getByTestId('schedule-sheet')
  await expect(sheet).toBeVisible()
  for (const i of [0, 1, 2, 3, 4]) {
    await expect(sheet.getByTestId(`schedule-date-${i}`)).toHaveAttribute('data-state', 'planned')
  }
  const first = sheet.getByTestId('schedule-date-0')
  const firstDate = await first.getAttribute('data-date')

  // Skip one date, then undo it.
  await first.click()
  await expect(first).toHaveAttribute('data-state', 'skipped')
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await expect(sheet.getByTestId('schedule-skipped-note')).toBeVisible()
  expect(sql(`select count(*) from scheduled_occurrences where schedule_id = '${id}'
    and due_date = '${firstDate}' and status = 'skipped'`)).toBe('1')
  await sheet.getByTestId('schedule-unskip').click()
  await expect(first).toHaveAttribute('data-state', 'planned')
  expect(sql(`select count(*) from scheduled_occurrences where schedule_id = '${id}'
    and due_date = '${firstDate}' and status = 'skipped'`)).toBe('0')

  // Pause, and the row says so; resume.
  await sheet.getByTestId('schedule-pause').getByRole('switch').click()
  await expect(sheet.getByTestId('schedule-pause')).toHaveAttribute('data-state', 'on')
  await expect(row(page, id)).toHaveAttribute('data-state', 'paused')
  expect(sql(`select pause_reason from scheduled_transactions where id = '${id}'`)).toBe('by_user')
  await sheet.getByTestId('schedule-pause').getByRole('switch').click()
  await expect(sheet.getByTestId('schedule-pause')).toHaveAttribute('data-state', 'off')
  await expect(row(page, id)).toHaveAttribute('data-state', 'active')

  // End: the rule leaves the list; the toast's undo brings it back.
  await sheet.getByTestId('schedule-end').click()
  await expect(sheet).toBeHidden()
  await expect(row(page, id)).toHaveCount(0)
  expect(sql(`select ended_at is not null from scheduled_transactions where id = '${id}'`)).toBe('t')
  // Sonner marks its action button with data-action (no test id of ours reaches it).
  await page.locator('[data-sonner-toast] [data-action]').click()
  await expect(row(page, id)).toBeVisible()
  expect(sql(`select ended_at is null from scheduled_transactions where id = '${id}'`)).toBe('t')

  // Back to Movimientos: the dates are already known, so the block is just there and nothing moves.
  await page.getByTestId('scheduled-back').click()
  await expect(page.getByTestId('upcoming-block')).toBeVisible()
  await expect(page.getByTestId('upcoming-reveal')).toHaveAttribute('data-motion', 'none')
  expect(errors).toEqual([])
})
