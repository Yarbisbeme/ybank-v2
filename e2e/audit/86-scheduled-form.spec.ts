import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// «Se repite» in the + form (docs/propuestas/movimientos-programados.md §2; escenarios aprobados
// por el dueño 2026-12-15):
//
//   Escenario: elijo Diario → vienen marcados lunes a viernes y veo las 5 próximas fechas
//   Escenario: Diario sin ningún día → el botón no guarda y dice «Elige al menos un día»
//   Escenario: Mensual el 31 → en un mes más corto toca el último día, y lo dice
//   Escenario: la primera fecha ya pasó → lo dice, y no se crea ningún movimiento atrasado
//   Escenario: «Anotar solo» y hoy toca → la regla se guarda y el de hoy ya queda anotado
//   Escenario: en efectivo, «El día que toca» viene en «Anotar solo»
//   Movimiento: la sección abre y cierra su alto, nada aparece ni desaparece de golpe
//
// Requires 01 (the audit user with «Nómina» and the default cash account). UI found by
// data-testid / id only, never by text or class.

test.use({ viewport: { width: 1440, height: 1000 } })

const me = () => `(select id from auth.users where email = '${auditUser().email}')`
const accountId = (where: string) =>
  sql(`select id from accounts where user_id = ${me()} and ${where} order by created_at, id limit 1`)

/** Today in Santo Domingo, as the app and the database count it. */
const todayDr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date())

const iso = (d: Date) => d.toISOString().slice(0, 10)

/** The next `count` dates of «monthly on the 31st» from today: the 31st, or the month's last day. */
function monthEnds(from: string, count: number): string[] {
  const [y, m, d] = from.split('-').map(Number)
  const out: string[] = []
  for (let i = 0; out.length < count; i++) {
    const last = new Date(Date.UTC(y, m - 1 + i + 1, 0))
    if (i === 0 && last.getUTCDate() < d) continue
    out.push(iso(last))
  }
  return out
}

async function openForm(page: Page) {
  await page.getByTestId('new-transaction').click()
  await expect(page.locator('#tx-account')).toBeVisible()
}

async function pickAccount(page: Page, id: string) {
  await page.locator('#tx-account').click()
  await page.locator(`#tx-account-listbox-opt-${id}`).click()
  await expect(page.locator('#tx-account')).toHaveAttribute('data-value', id)
}

const reveal = (page: Page) => page.getByTestId('form-repeat-reveal')
const submit = (page: Page) => page.getByTestId('tx-submit')

test('Diario: lunes a viernes, cinco fechas, y sin días no guarda', async ({ page }) => {
  const errors = watch(page)
  await signIn(page)
  await openForm(page)

  // On load nothing moves: the section is closed and was never animated.
  await expect(reveal(page)).toHaveAttribute('data-motion', 'none')
  await expect(reveal(page)).toHaveAttribute('aria-hidden', 'true')
  await expect(page.getByTestId('form-repeat-none')).toHaveAttribute('aria-checked', 'true')

  await page.getByTestId('form-repeat-daily').click()
  await expect(reveal(page)).toHaveAttribute('data-motion', 'enter')
  await expect(reveal(page)).not.toHaveAttribute('aria-hidden', 'true')
  for (const day of [1, 2, 3, 4, 5]) {
    await expect(page.getByTestId(`form-weekday-${day}`)).toHaveAttribute('aria-pressed', 'true')
  }
  for (const day of [6, 7]) {
    await expect(page.getByTestId(`form-weekday-${day}`)).toHaveAttribute('aria-pressed', 'false')
  }
  await expect(page.getByTestId('form-next-dates').locator('[data-testid^="form-next-date-"]')).toHaveCount(5)
  // Only Monday to Friday come, and today is marked when it is one of them.
  const dates = await page.getByTestId('form-next-dates').locator('[data-date]').evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-date')!),
  )
  for (const date of dates) {
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
    expect(weekday, `${date} is a weekday`).not.toBe(0)
    expect(weekday, `${date} is a weekday`).not.toBe(6)
  }
  const today = todayDr()
  if (dates[0] === today) await expect(page.getByTestId('form-next-date-0')).toHaveAttribute('data-today', 'true')
  await expect(submit(page)).toHaveAttribute('data-action', 'repeat')
  await snap(page, '86-repeat-daily', errors)

  // Changing one day only replaces the dates; the list keeps its five places.
  await page.getByTestId('form-weekday-6').click()
  await expect(page.getByTestId('form-weekday-6')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('form-next-dates').locator('li')).toHaveCount(5)

  // No day at all: the button cannot save and says why.
  for (const day of [1, 2, 3, 4, 5, 6]) await page.getByTestId(`form-weekday-${day}`).click()
  await expect(page.getByTestId('form-repeat-problem')).toBeVisible()
  await expect(submit(page)).toBeDisabled()
  await expect(submit(page)).toHaveAttribute('aria-describedby', 'form-repeat-problem')

  // Back to «No»: the section closes its height instead of vanishing.
  await page.getByTestId('form-repeat-none').click()
  await expect(reveal(page)).toHaveAttribute('data-motion', 'collapse')
  await expect(reveal(page)).toHaveAttribute('aria-hidden', 'true')
  await expect.poll(() => reveal(page).evaluate((el) => el.getBoundingClientRect().height)).toBe(0)
  await expect(submit(page)).toBeEnabled()
  await expect(submit(page)).toHaveAttribute('data-action', 'create')
  expect(errors).toEqual([])
})

test('Mensual el 31: en un mes corto toca el último día', async ({ page }) => {
  const errors = watch(page)
  await signIn(page)
  await openForm(page)

  await page.getByTestId('form-repeat-monthly').click()
  await page.getByTestId('form-month-day').fill('31')
  await expect(page.getByTestId('form-repeat-note-shorterMonth')).toBeVisible()
  const expected = monthEnds(todayDr(), 5)
  for (const [i, date] of expected.entries()) {
    await expect(page.getByTestId(`form-next-date-${i}`)).toHaveAttribute('data-date', date)
  }

  await page.getByTestId('form-repeat-biweekly').click()
  await expect(page.getByTestId('form-repeat-note-semimonthly')).toBeVisible()
  await expect(page.getByTestId('form-month-day')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('Anotar solo: guarda la regla, anota el de hoy y nada atrasado', async ({ page }) => {
  const errors = watch(page)
  const today = todayDr()
  const day = Number(today.slice(8, 10))
  test.skip(day === 1, 'needs an earlier day in this month for a past first date')

  const cash = accountId(`type = 'cash'`)
  const bank = accountId(`type <> 'cash' and type <> 'credit_card' and linked_card_id is null and currency = 'DOP'`)
  const note = `Audit pasaje ${Date.now()}`
  await signIn(page)
  await openForm(page)

  // In cash, the day's movement is written down by default.
  await pickAccount(page, cash)
  await page.getByTestId('form-repeat-daily').click()
  await expect(page.getByTestId('form-due-mode-auto')).toHaveAttribute('aria-checked', 'true')

  // Another account asks on the day, until the person chooses.
  await pickAccount(page, bank)
  await expect(page.getByTestId('form-due-mode-ask')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('form-due-mode-auto').click()

  await page.locator('#tx-amount').last().fill('150')
  await page.locator('#tx-note').fill(note)
  await page.getByTestId('form-weekday-6').click()
  await page.getByTestId('form-weekday-7').click()

  // A first date in the past says that it starts today.
  const past = `${today.slice(0, 8)}01`
  await page.locator('#tx-date').click()
  await page.locator(`button[data-date="${past}"]`).click()
  await expect(page.getByTestId('form-repeat-note-pastStart')).toBeVisible()
  await expect(page.getByTestId('form-next-date-0')).toHaveAttribute('data-date', today)
  await snap(page, '86-repeat-ready', errors)

  await submit(page).click()
  await expect(page.locator('#tx-account')).toHaveCount(0)

  const rule = () =>
    sql(`select id || '|' || frequency || '|' || mode || '|' || starts_on || '|' || array_length(weekdays, 1)
         from scheduled_transactions where user_id = ${me()} and description = '${note}'`)
  await expect.poll(rule).toMatch(/\|daily\|auto\|/)
  const [id, , , startsOn, days] = rule().split('|')
  expect(startsOn).toBe(past)
  expect(days).toBe('7')

  // Today's movement is recorded; nothing before today is.
  const recorded = (op: string) =>
    sql(`select count(*) from scheduled_occurrences o join transactions t on t.id = o.transaction_id
         where o.schedule_id = '${id}' and o.status = 'recorded' and o.due_date ${op} '${today}'`)
  expect(recorded('<')).toBe('0')
  expect(recorded('=')).toBe('1')
  expect(sql(`select t.origin || '|' || t.amount::float8 from transactions t join scheduled_occurrences o on o.transaction_id = t.id
              where o.schedule_id = '${id}'`)).toBe('scheduled|150')
  expect(errors).toEqual([])
})

test('si las fechas no se pueden calcular, no quedan cuadros vacíos y se puede reintentar', async ({ page }) => {
  const errors = watch(page)
  let fail = true
  await page.route('**/rest/v1/rpc/schedule_next_dates', (route) =>
    fail ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"unavailable"}' }) : route.continue(),
  )
  await signIn(page)
  await openForm(page)
  await page.getByTestId('form-repeat-daily').click()

  // A failure says so, with a retry, and leaves no loading placeholders behind.
  await expect(page.getByTestId('form-next-dates-failed')).toBeVisible()
  await expect(page.getByTestId('form-next-date-0')).toHaveCount(0)
  await expect(page.getByTestId('form-next-dates').locator('[aria-hidden="true"]')).toHaveCount(0)

  fail = false
  await page.getByTestId('form-next-dates-retry').click()
  await expect(page.getByTestId('form-next-dates-failed')).toHaveCount(0)
  await expect(page.getByTestId('form-next-date-0')).toBeVisible()
  // The failed request is expected noise in the console; everything else must be clean.
  expect(errors.filter((e) => !/503|schedule_next_dates/.test(e))).toEqual([])
})
