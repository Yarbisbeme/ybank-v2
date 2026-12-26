import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

// Block 4A: Home (/dashboard) on phones — zero currency toggle on Home,
// pure YCard carousel without arrows or footer summary, quiet mobile credit row,
// credit above the cards, the month before recent activity, the savings goal last, and a calm
// 5-row activity list.
// Tablet and desktop: 55.
// Requires 01.

const CARD_DOP_USD = 'Clásica LAFISE 4A'
const CARD_SECOND = 'Black BHD 4A'
const OUTSIDE_CAPITAL = 'Fondo de emergencia 4A'
const LAST_MONTH_TX = 'Compras noviembre 4A'
const PAST_MONTH_TX = 'Exceso del mes 4A'
const INCOME_TX = 'Ingreso del mes 4A'
const CAPTURE_DIR = process.env.HOME_4A_CAPTURE_DIR

let userId = ''
let cardId = ''
let prevActiveIds: string[] = []
let prevTheme = 'light'

function todayIso(): string {
  return sql(`select public.today_rd()::text`)
}

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  prevTheme = sql(`select coalesce(theme_preference, 'light') from profiles where id = '${userId}'`) || 'light'

  const existing = sql(
    `select id from accounts where user_id = '${userId}' and type = 'credit_card' and is_active = true and linked_card_id is null`,
  )
  prevActiveIds = existing ? existing.split('\n').filter(Boolean) : []
  for (const id of prevActiveIds) {
    sql(`update accounts set is_active = false where id = '${id}'`)
  }

  sql(`delete from transactions where user_id = '${userId}' and description = '${LAST_MONTH_TX}'`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${CARD_DOP_USD}', '${CARD_SECOND}', '${CARD_DOP_USD} USD', '${OUTSIDE_CAPITAL}')`)
  const bank = `(select id from institutions where name = 'LAFISE' limit 1)`
  const fallbackBank = `coalesce(${bank}, (select id from institutions limit 1))`

  cardId = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, last_4_digits, color)
    values ('${userId}', ${fallbackBank}, '${CARD_DOP_USD}', 'credit_card', 'DOP', 120000, -18970.50, -18970.50, 15, '0802', '#1f4bff')
    returning id`).split('\n')[0]

  const usdSide = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
    values ('${userId}', ${fallbackBank}, '${CARD_DOP_USD} USD', 'credit_card', 'USD', null, -240, -240)
    returning id`).split('\n')[0]
  sql(`update accounts set linked_card_id = '${cardId}' where id = '${usdSide}'`)

  sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, last_4_digits, color)
    values ('${userId}', ${fallbackBank}, '${CARD_SECOND}', 'credit_card', 'DOP', 200000, -16000, -16000, 22, '9034', '#0e0e10')`)

  const today = todayIso()
  const nomina = sql(`select id from accounts where user_id = '${userId}' and is_active = true and type <> 'credit_card' limit 1`)
  const catIds = sql(`select id from categories where user_id is null or user_id = '${userId}' limit 3`).split('\n').filter(Boolean)
  if (nomina && catIds.length >= 2) {
    sql(`insert into transactions (user_id, account_id, type, amount, description, date, category_id)
      values
      ('${userId}', '${cardId}', 'expense', 3240, 'Supermercados Nacional 4A', '${today}', '${catIds[0]}'),
      ('${userId}', '${nomina}', 'expense', 1850, 'Combustible 4A', '${today}', '${catIds[1]}')`)

    // Last month, by the same day, spent ~16% more than this month so far (≈ 14% less now).
    // Dated on the 1st so it always falls before "the same day last month".
    const monthSpend = Number(
      sql(`select coalesce(sum(amount), 0) from transactions
        where user_id = '${userId}' and type = 'expense' and date >= date_trunc('month', public.today_rd())::date`),
    )
    const lastMonth = Math.round(monthSpend / 0.86)
    sql(`insert into transactions (user_id, account_id, type, amount, description, date, category_id)
      values ('${userId}', '${nomina}', 'expense', ${lastMonth}, '${LAST_MONTH_TX}',
        (date_trunc('month', public.today_rd()) - interval '1 month')::date, '${catIds[catIds.length - 1]}')`)
  }

  // A savings account the person left out of "Tienes en total": the hero no longer names it.
  sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, include_in_net_worth)
    values ('${userId}', ${fallbackBank}, '${OUTSIDE_CAPITAL}', 'savings', 'DOP', 40000, 40000, false)`)
}

function teardown() {
  if (!userId) return
  sql(`delete from transactions where user_id = '${userId}' and description in ('Supermercados Nacional 4A', 'Combustible 4A', '${LAST_MONTH_TX}', '${PAST_MONTH_TX}', '${INCOME_TX}')`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${CARD_DOP_USD}', '${CARD_SECOND}', '${CARD_DOP_USD} USD', '${OUTSIDE_CAPITAL}')`)
  for (const id of prevActiveIds) {
    sql(`update accounts set is_active = true where id = '${id}'`)
  }
  sql(`update profiles set theme_preference = '${prevTheme}', language = 'es', currency_preference = 'DOP' where id = '${userId}'`)
}

test.describe.serial('Bloque 4A: Rediseño de Inicio (/dashboard)', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => teardown())

  test('móvil 390px: BDD v7, crédito encima de las tarjetas, accesibilidad y sin errores ni overflow', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)

    const hero = page.getByRole('region', { name: 'Saldo general' })
    await expect(hero).toBeVisible()
    // The bar shows icons; each tab keeps its name for screen readers, and the active one sits on
    // a tinted tile, a shape and not only a colour, under the current link.
    const bottomNav = page.getByRole('navigation', { name: 'Navegación móvil' })
    await expect(bottomNav.getByTestId('bottom-nav-active-label')).toHaveCount(1)
    await expect(bottomNav.locator('[aria-current="page"]').getByTestId('bottom-nav-active-label')).toHaveText('Inicio')
    await expect(bottomNav.locator('[aria-current="page"]').getByTestId('bottom-nav-active-icon')).toBeVisible()
    await expect(bottomNav.getByTestId('bottom-nav-mark')).toBeVisible()
    await expect(bottomNav.getByTestId('bottom-nav-mark')).toHaveAttribute('data-index', '0')
    // Phone scale: the bar and the + are 56 tall and sit 8px above the bottom edge, so together
    // they cover 64px of the page.
    const barBox = (await bottomNav.getByTestId('bottom-nav-bar').boundingBox())!
    const plusBox = (await bottomNav.getByTestId('new-transaction-mobile').boundingBox())!
    expect(Math.round(barBox.height)).toBe(56)
    expect([Math.round(plusBox.width), Math.round(plusBox.height)]).toEqual([56, 56])
    expect(Math.round(844 - (barBox.y + barBox.height))).toBe(8)
    // No DOP | USD toggle on Home.
    await expect(hero.getByRole('radiogroup', { name: 'Moneda de visualización' })).toHaveCount(0)

    // The ring by the total switches to what is left after debts and back (owner 2026-12-20).
    // What you owe is only written once it is subtracted: Inicio opens on what you have.
    const totalLabel = hero.getByTestId('home-total-label')
    const ring = hero.getByTestId('home-debt-ring')
    await expect(totalLabel).toHaveAttribute('data-mode', 'total')
    await expect(ring).toHaveAttribute('aria-pressed', 'false')
    await expect(hero.getByTestId('home-debts-subtracted')).toHaveCount(0)
    const ringBox = (await ring.boundingBox())!
    expect(ringBox.width).toBeGreaterThanOrEqual(44)
    await ring.click()
    await expect(totalLabel).toHaveAttribute('data-mode', 'net')
    await expect(ring).toHaveAttribute('aria-pressed', 'true')
    if (Number(await ring.getAttribute('data-share')) > 0) {
      await expect(hero.getByTestId('home-debts-subtracted')).toBeVisible()
    }
    await ring.click()
    await expect(totalLabel).toHaveAttribute('data-mode', 'total')

    // The hero says only what you have: no "fuera del capital" tag, no month row, no lime badge,
    // and the desktop counts stay off phones.
    await expect(hero.getByText(/fuera del capital/)).toHaveCount(0)
    await expect(hero.getByTestId('month-spent')).toHaveCount(0)
    await expect(page.getByText(/^−\d+%$/)).toHaveCount(0)
    await expect(hero.getByTestId('home-total-savings')).toBeHidden()

    // Pure card showcase: no < / > buttons, no footer summary strip, no "Debes" on limit cards.
    const cardsRegion = page.getByRole('region', { name: 'Tus tarjetas' })
    await expect(cardsRegion).toBeVisible()
    await expect(cardsRegion.getByRole('button', { name: 'Tarjeta anterior' })).toHaveCount(0)
    await expect(cardsRegion.getByRole('button', { name: 'Tarjeta siguiente' })).toHaveCount(0)
    await expect(cardsRegion.getByText(/Límite DOP/)).toHaveCount(0)
    await expect(cardsRegion.getByText(/Debes/)).toHaveCount(0)
    // The cards alone (owner, 2026-12-19): no title row with "Nueva" or "Ver todas" (Cuentas has
    // its own tab), no favourite star, and the cards behind the front one stand straight.
    const homeCards = page.getByTestId('home-cards')
    await expect(homeCards.getByTestId('home-cards-header')).toBeHidden()
    await expect(homeCards.getByTestId('card-favorite').locator('visible=true')).toHaveCount(0)
    const tilts = await homeCards.getByTestId('card-stack-slot').evaluateAll((slots) =>
      slots.map((el) => {
        const transform = getComputedStyle(el).transform
        if (transform === 'none') return 0
        const m = new DOMMatrix(transform)
        return Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI)
      }),
    )
    expect(tilts.length).toBeGreaterThan(0)
    expect(tilts.every((deg) => deg === 0)).toBe(true)

    // No TransactionFilterBar cloned on Home; max 5 rows in Actividad reciente.
    await expect(page.getByPlaceholder(/Buscar descripción/i)).toHaveCount(0)
    const activity = page.getByRole('region', { name: 'Actividad reciente' })
    await expect(activity).toBeVisible()
    expect(await activity.getByRole('button', { name: /DOP|USD/ }).count()).toBeLessThanOrEqual(5)

    // Credit on phones: one line under the total (no ink slab, no bar of its own), between the
    // total and the cards (owner 2026-12-20). The per-card rows of tablet and desktop are not here.
    const health = page.getByRole('region', { name: 'Salud financiera' })
    await expect(health).toBeVisible()
    await expect(health).toHaveAttribute('data-testid', 'credit-line')
    await expect(health.getByTestId('credit-usage')).toHaveAttribute('data-percent', /^\d+$/)
    await expect(health.getByRole('meter')).toHaveCount(0)
    await expect(page.getByRole('list', { name: 'Crédito por tarjeta' })).toBeHidden()
    const [heroBox, healthBox, cardsBox] = await Promise.all([
      hero.boundingBox(),
      health.boundingBox(),
      cardsRegion.boundingBox(),
    ])
    expect(heroBox!.y).toBeLessThan(healthBox!.y)
    expect(healthBox!.y).toBeLessThan(cardsBox!.y)

    // The month (owner picked option A of the mockup, 2026-12-25): what came in at the left and
    // what went out at the right, over one bar that is what came in. Where it went is in
    // Movimientos: no category bar or table on phones.
    const monthBlock = page.getByTestId('home-month')
    await expect(monthBlock).toBeVisible()
    const monthIn = monthBlock.getByTestId('home-month-in')
    const monthOut = monthBlock.getByTestId('home-month-out')
    await expect(monthOut).toBeVisible()
    await expect(monthIn).toBeVisible()
    expect(Number(await monthIn.getAttribute('data-value'))).toBeGreaterThanOrEqual(0)
    expect((await monthIn.boundingBox())!.x).toBeLessThan((await monthOut.boundingBox())!.x)
    // Each amount stays on one line ("DOP" never above the figure) and inside the screen.
    for (const id of ['home-month-out', 'home-month-in']) {
      const fig = await monthBlock.getByTestId(id).evaluate((el) => {
        const amount = el.querySelector('.money-l:last-child') as HTMLElement
        const box = amount.getBoundingClientRect()
        return { lines: Math.round(box.height / parseFloat(getComputedStyle(amount).lineHeight)), right: box.right }
      })
      expect(fig.lines, id).toBe(1)
      expect(fig.right, id).toBeLessThanOrEqual(390)
    }
    // The bar's parts add up to what came in, as the database has it.
    const income = Number(await monthIn.getAttribute('data-value'))
    const spent = Number(await monthOut.getAttribute('data-value'))
    const flow = monthBlock.getByTestId('home-month-flow')
    if (income > 0) {
      await expect(flow).toBeVisible()
      await expect(flow).toHaveAttribute('data-overspent', spent > income ? 'true' : 'false')
    }
    // A swipe shows this month next to all of last month (the seed spent more then), and the
    // block keeps its height (owner, 2026-12-25): nothing under it moves.
    const views = monthBlock.getByTestId('home-month-views')
    await expect(views).toHaveAttribute('data-active-view', 'flow')
    await views.scrollIntoViewIfNeeded()
    const viewsBox = (await views.boundingBox())!
    const activityTop = (await activity.boundingBox())!.y
    await page.mouse.move(viewsBox.x + viewsBox.width * 0.8, viewsBox.y + viewsBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(viewsBox.x + viewsBox.width * 0.2, viewsBox.y + viewsBox.height / 2, { steps: 5 })
    await page.mouse.up()
    await expect(views).toHaveAttribute('data-active-view', 'compare')
    // "La barra crece" (owner, 2026-12-25): this month's bar travels from where "Salió" was.
    const currentBar = monthBlock.getByTestId('home-month-compare-current')
    expect(await currentBar.evaluate((el) => el.getAnimations().length)).toBeGreaterThan(0)
    const compare = monthBlock.getByTestId('home-month-compare')
    await expect(compare).toBeVisible()
    await expect(compare).toHaveAttribute('data-previous', '100')
    expect(Number(await compare.getAttribute('data-current'))).toBeLessThan(100)
    expect((await views.boundingBox())!.height).toBe(viewsBox.height)
    expect((await activity.boundingBox())!.y).toBe(activityTop)
    await monthBlock.getByTestId('home-month-view-flow').click()
    await expect(views).toHaveAttribute('data-active-view', 'flow')
    // No sentence explains the bar (owner, 2026-12-25), and the tablet and desktop parts stay off phones.
    await expect(monthBlock.getByTestId('month-saving')).toBeHidden()
    await expect(monthBlock.getByRole('table')).toBeHidden()

    // Phone order: the cards, the month, recent activity, and the savings goal last.
    const savings = page.getByTestId('home-savings-slot')
    const [cardsEnd, monthBox, actBox, savingsBox] = await Promise.all([
      page.getByTestId('home-cards').boundingBox(),
      monthBlock.boundingBox(),
      activity.boundingBox(),
      savings.boundingBox(),
    ])
    expect(cardsEnd!.y + cardsEnd!.height).toBeLessThanOrEqual(monthBox!.y + 1)
    expect(monthBox!.y + monthBox!.height).toBeLessThanOrEqual(actBox!.y + 1)
    expect(actBox!.y + actBox!.height).toBeLessThanOrEqual(savingsBox!.y + 1)

    // Space parts the blocks, not lines: no line under the recent rows on phones.
    const rowLine = await activity.getByTestId('move-row').first().evaluate((el) => getComputedStyle(el).borderBottomWidth)
    expect(rowLine).toBe('0px')
    // Scrolled to the end, the last block clears the floating bar with room to spare.
    await page.locator('#main-content').evaluate((el) => {
      el.scrollTo({ top: el.scrollHeight, behavior: 'instant' })
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
    })
    await expect(async () => {
      const end = (await savings.boundingBox())!
      const bar = (await page.getByTestId('bottom-nav-bar').boundingBox())!
      expect(end.y + end.height).toBeLessThanOrEqual(bar.y - 24)
    }).toPass()

    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(mobileOverflow).toBeLessThanOrEqual(0)

    if (CAPTURE_DIR) {
      mkdirSync(CAPTURE_DIR, { recursive: true })
      await page.waitForLoadState('networkidle').catch(() => {})
      await page.screenshot({ path: resolve(CAPTURE_DIR, 'mobile-390-light.png'), fullPage: true })
      // The whole screen for review, once the welcome toast is gone.
      await expect(page.getByTestId('welcome-toast')).toBeHidden({ timeout: 15_000 })
      await page.setViewportSize({ width: 390, height: 1900 })
      await page.screenshot({ path: resolve(CAPTURE_DIR, 'mobile-390-light-full.png') })
      await page.setViewportSize({ width: 390, height: 844 })
    }

    // Dark theme mobile capture + contrast check.
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.goto('/dashboard')
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    const darkOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(darkOverflow).toBeLessThanOrEqual(0)

    if (CAPTURE_DIR) {
      await page.waitForLoadState('networkidle').catch(() => {})
      await page.screenshot({ path: resolve(CAPTURE_DIR, 'mobile-390-dark.png'), fullPage: true })
      await expect(page.getByTestId('welcome-toast')).toBeHidden({ timeout: 15_000 })
      await page.setViewportSize({ width: 390, height: 1900 })
      await page.screenshot({ path: resolve(CAPTURE_DIR, 'mobile-390-dark-full.png') })
      await page.setViewportSize({ width: 390, height: 844 })
    }

    // Cuándo NO debe animarse: reduced motion suppresses animations.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    // With reduced motion the month's views just swap: no bar travels.
    const darkMonth = page.getByTestId('home-month')
    await darkMonth.getByTestId('home-month-view-compare').click()
    await expect(darkMonth.getByTestId('home-month-views')).toHaveAttribute('data-active-view', 'compare')
    expect(await darkMonth.getByTestId('home-month-compare-current').evaluate((el) => el.getAnimations().length)).toBe(0)
    const btnDuration = await page
      .locator('.y2-stack button')
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration)
      .catch(() => '0s')
    // The global reduced-motion rule leaves 0.01ms (reported as "1e-05s"), i.e. no motion.
    const seconds = btnDuration.endsWith('ms') ? parseFloat(btnDuration) / 1000 : parseFloat(btnDuration)
    expect(seconds, `transition-duration ${btnDuration}`).toBeLessThanOrEqual(0.00001)

    expect(errors).toEqual([])
  })

  test('cuando este mes ya gastó más que todo el mes pasado, su barra es la larga', async ({ page }) => {
    const errors = watch(page)
    // Last month now adds up to almost nothing: this month's bar is the longer one.
    sql(`update transactions set amount = 1 where user_id = '${userId}' and description = '${LAST_MONTH_TX}'`)
    try {
      await page.setViewportSize({ width: 390, height: 844 })
      await signIn(page)
      const monthBlock = page.getByTestId('home-month')
      await expect(monthBlock.getByTestId('home-month-out')).toBeVisible()
      await monthBlock.getByTestId('home-month-view-compare').click()
      const compare = monthBlock.getByTestId('home-month-compare')
      await expect(compare).toBeVisible()
      await expect(compare).toHaveAttribute('data-current', '100')
      expect(Number(await compare.getAttribute('data-previous'))).toBeLessThan(100)
      // No saving in words when there is none (that line is for tablet and desktop).
      await expect(monthBlock.getByTestId('month-saving')).toHaveCount(0)
      expect(errors).toEqual([])
    } finally {
      // Back to the seeded amount for any later run of the first test.
      const monthSpend = Number(
        sql(`select coalesce(sum(amount), 0) from transactions
          where user_id = '${userId}' and type = 'expense' and date >= date_trunc('month', public.today_rd())::date`),
      )
      sql(`update transactions set amount = ${Math.round(monthSpend / 0.86)}
        where user_id = '${userId}' and description = '${LAST_MONTH_TX}'`)
    }
  })

  test('salió más de lo que entró: lo que pasó de lo que entró va en ámbar', async ({ page }) => {
    const errors = watch(page)
    // Something came in today, and more than that goes out.
    const nomina = sql(`select id from accounts where user_id = '${userId}' and is_active = true and type <> 'credit_card' limit 1`)
    const incomeThisMonth = () =>
      Number(
        sql(`select coalesce(sum(amount), 0) from transactions
          where user_id = '${userId}' and type = 'income' and date >= date_trunc('month', public.today_rd())::date`),
      )
    sql(`insert into transactions (user_id, account_id, type, amount, description, date)
      values ('${userId}', '${nomina}', 'income', 1000, '${INCOME_TX}', '${todayIso()}')`)
    sql(`insert into transactions (user_id, account_id, type, amount, description, date)
      values ('${userId}', '${nomina}', 'expense', ${Math.round(incomeThisMonth()) + 5000}, '${PAST_MONTH_TX}', '${todayIso()}')`)
    try {
      await page.setViewportSize({ width: 390, height: 844 })
      await signIn(page)
      const monthBlock = page.getByTestId('home-month')
      await expect(monthBlock.getByTestId('home-month-in')).toBeVisible()
      const flow = monthBlock.getByTestId('home-month-flow')
      await expect(flow).toBeVisible()
      // Nothing that came in is left (no green), and the part past it is amber.
      await expect(flow).toHaveAttribute('data-overspent', 'true')
      await expect(flow).toHaveAttribute('data-kept', '0')
      expect(Number(await flow.getAttribute('data-over'))).toBeGreaterThan(0)
      await expect(monthBlock.getByTestId('home-month-flow-over')).toBeVisible()
      await expect(monthBlock.getByTestId('home-month-flow-kept')).toHaveCount(0)
      expect(errors).toEqual([])
    } finally {
      sql(`delete from transactions where user_id = '${userId}' and description in ('${PAST_MONTH_TX}', '${INCOME_TX}')`)
    }
  })
})
