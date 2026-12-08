import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

// Block 4A on tablet and desktop: one tinted "what I have" block on desktop (the mobile shape on
// tablet), "Cómo va <mes>" with its pace bar, "Crédito" per card, "Por revisar", one blue action
// per size. Phones: 53. Requires 01.

const CARD_DUAL = 'Clásica LAFISE 4D'
const CARD_BHD = 'Black BHD 4D'
const CARD_NO_CUTOFF = 'Sin corte 4D'
const OUTSIDE = 'Fondo 4D'
const TX = ['Supermercados Nacional 4D', 'Combustible 4D', 'Compras noviembre 4D']
const CAPTURE_DIR = process.env.HOME_4A_CAPTURE_DIR

let userId = ''
const cardIds: Record<string, string> = {}
let prevActiveIds: string[] = []
let prevTheme = 'light'
let parked: string[] = []

const month = () =>
  new Intl.DateTimeFormat('es-DO', { month: 'long', timeZone: 'America/Santo_Domingo' }).format(new Date())

function seedEmail(key: string, minutesAgo: number, subject: string, event: object | null) {
  const dedupe = `e2e-home4d-${key}-${Date.now()}`
  sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, subject, event, received_at)
    values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', 'needs_review', null, '${subject}',
            ${event ? `'${JSON.stringify(event)}'::jsonb` : 'null'}, now() - interval '${minutesAgo} minutes')`)
}

function cleanup() {
  sql(`delete from transactions where user_id = '${userId}' and description in (${TX.map((d) => `'${d}'`).join(', ')})`)
  sql(`delete from accounts where user_id = '${userId}' and linked_card_id in (select id from accounts where user_id = '${userId}' and name = '${CARD_DUAL}')`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${CARD_DUAL}', '${CARD_BHD}', '${CARD_NO_CUTOFF}', '${OUTSIDE}')`)
  sql(`delete from inbound_emails where user_id = '${userId}' and dedupe_key like 'e2e-home4d-%'`)
}

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  prevTheme = sql(`select coalesce(theme_preference, 'light') from profiles where id = '${userId}'`) || 'light'
  const existing = sql(
    `select id from accounts where user_id = '${userId}' and type = 'credit_card' and is_active = true and linked_card_id is null`,
  )
  prevActiveIds = existing ? existing.split('\n').filter(Boolean) : []
  for (const id of prevActiveIds) sql(`update accounts set is_active = false where id = '${id}'`)
  cleanup()
  // Only this spec's emails in "Por revisar": the others are parked and put back in teardown.
  const pending = sql(`select id || ':' || status from inbound_emails
    where user_id = '${userId}' and status in ('needs_review', 'unknown_template', 'failed')`)
  parked = pending ? pending.split('\n').filter(Boolean) : []
  for (const entry of parked) sql(`update inbound_emails set status = 'ignored' where id = '${entry.split(':')[0]}'`)

  const bank = `coalesce((select id from institutions where bank_code = 'lafise'), (select id from institutions limit 1))`
  cardIds[CARD_DUAL] = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, last_4_digits, color)
    values ('${userId}', ${bank}, '${CARD_DUAL}', 'credit_card', 'DOP', 120000, -18970.50, -18970.50, 15, '0802', '#1f4bff') returning id`).split('\n')[0]
  const usd = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
    values ('${userId}', ${bank}, '${CARD_DUAL} USD', 'credit_card', 'USD', null, -240, -240) returning id`).split('\n')[0]
  sql(`update accounts set linked_card_id = '${cardIds[CARD_DUAL]}' where id = '${usd}'`)
  cardIds[CARD_BHD] = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, last_4_digits, color)
    values ('${userId}', ${bank}, '${CARD_BHD}', 'credit_card', 'DOP', 200000, -16000, -16000, 22, '9034', '#0e0e10') returning id`).split('\n')[0]
  cardIds[CARD_NO_CUTOFF] = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, color)
    values ('${userId}', ${bank}, '${CARD_NO_CUTOFF}', 'credit_card', 'DOP', 50000, 0, 0, null, '#6fc2b0') returning id`).split('\n')[0]
  sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, include_in_net_worth)
    values ('${userId}', ${bank}, '${OUTSIDE}', 'savings', 'DOP', 40000, 40000, false)`)

  const nomina = sql(`select id from accounts where user_id = '${userId}' and is_active = true and type <> 'credit_card' and include_in_net_worth is not false limit 1`)
  const cats = sql(`select id from categories where user_id is null or user_id = '${userId}' limit 3`).split('\n').filter(Boolean)
  sql(`insert into transactions (user_id, account_id, type, amount, description, date, category_id) values
    ('${userId}', '${cardIds[CARD_DUAL]}', 'expense', 3240, '${TX[0]}', public.today_rd(), '${cats[0]}'),
    ('${userId}', '${nomina}', 'expense', 1850, '${TX[1]}', public.today_rd(), '${cats[1]}')`)
  // Last month by the same day spent more than this month so far: a real saving to show.
  const monthSpend = Number(
    sql(`select coalesce(sum(amount), 0) from transactions
      where user_id = '${userId}' and type = 'expense' and date >= date_trunc('month', public.today_rd())::date`),
  )
  sql(`insert into transactions (user_id, account_id, type, amount, description, date, category_id)
    values ('${userId}', '${nomina}', 'expense', ${Math.round(monthSpend / 0.86)}, '${TX[2]}',
      (date_trunc('month', public.today_rd()) - interval '1 month')::date, '${cats[cats.length - 1]}')`)

  // Newest first: a purchase, a transfer received, an email without an amount, and an older one.
  seedEmail('buy', 1, 'Compra aprobada', { eventType: 'purchase', amount: '1245', currency: 'DOP', merchant: 'Supermercados Bravo 4D', bankId: 'lafise' })
  seedEmail('in', 2, 'Transferencia recibida 4D', { eventType: 'transfer_in', amount: '5000', currency: 'DOP', bankId: 'apap' })
  seedEmail('notice', 3, 'Aviso 4D', null)
  seedEmail('old', 60 * 24 * 3, 'Compra vieja 4D', { eventType: 'purchase', amount: '10', currency: 'DOP', merchant: 'Vieja 4D' })
}

function teardown() {
  if (!userId) return
  cleanup()
  for (const entry of parked) {
    const [id, status] = entry.split(':')
    sql(`update inbound_emails set status = '${status}' where id = '${id}'`)
  }
  for (const id of prevActiveIds) sql(`update accounts set is_active = true where id = '${id}'`)
  sql(`update profiles set theme_preference = '${prevTheme}', language = 'es', currency_preference = 'DOP' where id = '${userId}'`)
}

/** What the screen must say about a card's cutoff, from credit_card_cycle in the database. */
function expectedCutoff(name: string): string {
  const days = sql(`select case when last_cutoff = public.today_rd() then 0 else next_cutoff - public.today_rd() end
    from public.credit_card_cycle('${cardIds[name]}')`)
  const n = Number(days)
  return n === 0 ? 'Corte hoy' : n === 1 ? 'Corte mañana' : `Corte en ${n} días`
}

const overflowX = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

const washOf = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor)

test.describe.serial('Bloque 4A: Inicio en tableta y escritorio', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => teardown())

  test('escritorio: lo que tengo es un solo bloque teñido por la tarjeta en foco', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await signIn(page)

    const wallet = page.locator('[data-home-wallet]')
    const hero = wallet.getByRole('region', { name: 'Balance general' })
    const cards = wallet.getByRole('region', { name: 'Tus tarjetas' })
    await expect(hero).toBeVisible()
    await expect(cards).toBeVisible()
    // Total left, cards right, in one tinted block.
    const [heroBox, cardsBox] = await Promise.all([hero.boundingBox(), cards.boundingBox()])
    expect(heroBox!.x + heroBox!.width).toBeLessThanOrEqual(cardsBox!.x)
    expect(Math.abs(heroBox!.y + heroBox!.height / 2 - (cardsBox!.y + cardsBox!.height / 2))).toBeLessThan(cardsBox!.height)
    expect(await washOf(page, '[data-home-wallet]')).not.toBe('rgba(0, 0, 0, 0)')
    await expect(hero.getByText('Cuentas de ahorro')).toBeVisible()
    await expect(hero.getByText('Corriente y efectivo')).toBeVisible()

    // No arrows; the dashes choose the card.
    await expect(cards.getByRole('button', { name: 'Tarjeta anterior' })).toHaveCount(0)
    await expect(cards.getByRole('button', { name: 'Tarjeta siguiente' })).toHaveCount(0)

    // Nothing animates when the page opens.
    await page.waitForLoadState('networkidle').catch(() => {})
    expect(await wallet.evaluate((el) => el.getAnimations({ subtree: false }).length)).toBe(0)

    // Choosing a card tints the block with its colour; the total does not move.
    const total = await hero.locator('[data-total-kind]').innerText()
    const before = await washOf(page, '[data-home-wallet]')
    await cards.getByRole('tab', { name: CARD_BHD }).click()
    await expect(cards.getByRole('tab', { name: CARD_BHD })).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => washOf(page, '[data-home-wallet]')).not.toBe(before)
    expect(await hero.locator('[data-total-kind]').innerText()).toBe(total)
    // The change is what animates: the tint has a colour transition.
    expect(await wallet.evaluate((el) => getComputedStyle(el).transitionProperty)).toMatch(/background-color|all/)

    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
  })

  test('escritorio: cómo va el mes, crédito por tarjeta y por revisar', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await signIn(page)

    // The month: figure, saving in words and the pace bar.
    const monthRegion = page.getByRole('region', { name: `Cómo va ${month()}` })
    await expect(monthRegion).toBeVisible()
    await expect(page.getByRole('region', { name: `En qué se fue ${month()}` })).toHaveCount(0)
    await expect(monthRegion.getByText('Gastaste')).toBeVisible()
    await expect(monthRegion.getByText(/^\d+% menos que al \d+ de /)).toBeVisible()
    const pace = monthRegion.getByRole('img', { name: /va en (≈ )?DOP .* Al \d+ de .* ibas en (≈ )?DOP .* completo fue (≈ )?DOP/ })
    await expect(pace).toBeVisible()
    const fill = Number(await pace.getAttribute('data-pace-fill'))
    const mark = Number(await pace.getAttribute('data-pace-mark'))
    expect(fill).toBeLessThan(mark)
    await expect(monthRegion.getByText(/^Al \d+ .+: (≈ )?DOP /)).toBeVisible()
    await expect(monthRegion.getByText(/ completo: (≈ )?DOP /)).toBeVisible()

    // Credit: total use, then one row per card ordered by the nearest cutoff.
    const credit = page.getByRole('region', { name: 'Crédito', exact: true })
    await expect(credit).toBeVisible()
    await expect(credit.getByText(/^\d+% usado$/)).toBeVisible()
    const rows = credit.getByRole('list', { name: 'Crédito por tarjeta' }).getByRole('listitem')
    await expect(rows).toHaveCount(3)
    // What is owed, as the database has it (the seeded purchase on this card already moved it).
    const owed = (name: string) =>
      Number(sql(`select -current_balance from accounts where id = '${cardIds[name]}'`)).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    const dual = rows.filter({ hasText: CARD_DUAL })
    await expect(dual).toContainText(`Debes DOP ${owed(CARD_DUAL)} · USD 240.00`)
    await expect(dual).toContainText(expectedCutoff(CARD_DUAL))
    const bhd = rows.filter({ hasText: CARD_BHD })
    await expect(bhd).toContainText(`Debes DOP ${owed(CARD_BHD)}`)
    await expect(bhd).not.toContainText('USD')
    await expect(bhd).toContainText(expectedCutoff(CARD_BHD))
    const noCutoff = rows.filter({ hasText: CARD_NO_CUTOFF })
    await expect(noCutoff).toContainText('Sin día de corte')
    await expect(noCutoff).toContainText('Sin deuda')
    // The card without a cutoff goes last; the other two by days to their cutoff.
    const daysDual = Number(sql(`select case when last_cutoff = public.today_rd() then 0 else next_cutoff - public.today_rd() end from public.credit_card_cycle('${cardIds[CARD_DUAL]}')`))
    const daysBhd = Number(sql(`select case when last_cutoff = public.today_rd() then 0 else next_cutoff - public.today_rd() end from public.credit_card_cycle('${cardIds[CARD_BHD]}')`))
    const expectedOrder = daysDual <= daysBhd ? [CARD_DUAL, CARD_BHD, CARD_NO_CUTOFF] : [CARD_BHD, CARD_DUAL, CARD_NO_CUTOFF]
    for (const [i, name] of expectedOrder.entries()) await expect(rows.nth(i)).toContainText(name)

    // To review: under credit, the newest 3 of 4, signs by direction, no amount when there is none.
    const review = page.getByRole('region', { name: 'Por revisar (4)' })
    await expect(review).toBeVisible()
    await expect(review.getByText('Aún no cuentan en tus cifras')).toBeVisible()
    const mails = review.getByRole('listitem')
    await expect(mails).toHaveCount(3)
    await expect(mails.nth(0)).toContainText('Supermercados Bravo 4D')
    await expect(mails.nth(0)).toContainText('− DOP 1,245.00')
    await expect(mails.nth(0)).toContainText(/Correo de .+ · hoy/)
    await expect(mails.nth(1)).toContainText('Transferencia recibida 4D')
    await expect(mails.nth(1)).toContainText('+ DOP 5,000.00')
    await expect(mails.nth(2)).toContainText('Aviso 4D')
    await expect(mails.nth(2)).not.toContainText('DOP')
    const [creditBox, reviewBox, monthBox] = await Promise.all([credit.boundingBox(), review.boundingBox(), monthRegion.boundingBox()])
    expect(creditBox!.y).toBeLessThan(reviewBox!.y)
    expect(monthBox!.x + monthBox!.width).toBeLessThanOrEqual(creditBox!.x)

    // Activity below both columns.
    const activity = page.getByRole('region', { name: 'Actividad reciente' })
    expect((await activity.boundingBox())!.y).toBeGreaterThan(reviewBox!.y)

    // One blue action: the sidebar's; the tablet header button is not shown.
    await expect(page.getByRole('button', { name: 'Registrar movimiento' }).filter({ visible: true })).toHaveCount(1)

    await review.getByRole('button', { name: 'Abrir buzón', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()

    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    if (CAPTURE_DIR) {
      mkdirSync(CAPTURE_DIR, { recursive: true })
      await page.keyboard.press('Escape')
      await expect(page.getByText('Bienvenido de nuevo')).toBeHidden({ timeout: 15_000 })
      // <main> scrolls inside the shell: a tall viewport shows the whole page.
      await page.setViewportSize({ width: 1280, height: 1500 })
      await page.screenshot({ path: resolve(CAPTURE_DIR, 'desktop-light-full.png') })
    }
    expect(errors).toEqual([])
  })

  test('tableta: total plano y franja de tarjetas como en móvil, Registrar arriba', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 834, height: 1112 })
    await signIn(page)

    const wallet = page.locator('[data-home-wallet]')
    const hero = wallet.getByRole('region', { name: 'Balance general' })
    const cards = wallet.getByRole('region', { name: 'Tus tarjetas' })
    await expect(cards).toBeVisible()
    // The total sits flat above; only the band is tinted, edge to edge.
    expect(await washOf(page, '[data-home-wallet]')).toBe('rgba(0, 0, 0, 0)')
    const [heroBox, cardsBox] = await Promise.all([hero.boundingBox(), cards.boundingBox()])
    expect(heroBox!.y + heroBox!.height).toBeLessThanOrEqual(cardsBox!.y + 1)
    expect(cardsBox!.width).toBeGreaterThan(heroBox!.width)
    await expect(hero.getByText('Cuentas de ahorro')).toBeHidden()

    // The one blue action of the size, in the header.
    await expect(page.getByRole('button', { name: 'Registrar movimiento' }).filter({ visible: true })).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Registrar movimiento' }).filter({ visible: true })).toHaveText('Registrar')

    // Month and attention side by side.
    const monthRegion = page.getByRole('region', { name: `Cómo va ${month()}` })
    const credit = page.getByRole('region', { name: 'Crédito', exact: true })
    await expect(monthRegion.getByRole('img')).toBeVisible()
    const [monthBox, creditBox] = await Promise.all([monthRegion.boundingBox(), credit.boundingBox()])
    expect(monthBox!.x + monthBox!.width).toBeLessThanOrEqual(creditBox!.x)

    // Turning the tablet keeps the card in focus.
    await cards.getByRole('tab', { name: CARD_BHD }).click()
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(cards.getByRole('tab', { name: CARD_BHD })).toHaveAttribute('aria-selected', 'true')
    await page.setViewportSize({ width: 834, height: 1112 })
    await expect(cards.getByRole('tab', { name: CARD_BHD })).toHaveAttribute('aria-selected', 'true')

    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    if (CAPTURE_DIR) {
      mkdirSync(CAPTURE_DIR, { recursive: true })
      await cards.getByRole('tab').first().click()
      await expect(page.getByText('Bienvenido de nuevo')).toBeHidden({ timeout: 15_000 })
      await page.setViewportSize({ width: 834, height: 2000 })
      await page.screenshot({ path: resolve(CAPTURE_DIR, 'tablet-834-light-full.png') })
    }
    expect(errors).toEqual([])
  })

  test('oscuro y movimiento reducido: sin desborde y el cambio de tarjeta no se anima', async ({ page }) => {
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1280, height: 900 })
    await signIn(page)
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    const wallet = page.locator('[data-home-wallet]')
    await expect(wallet).toBeVisible()
    const duration = await wallet.evaluate((el) => getComputedStyle(el).transitionDuration)
    const seconds = duration.endsWith('ms') ? parseFloat(duration) / 1000 : parseFloat(duration)
    expect(seconds, `transition-duration ${duration}`).toBeLessThanOrEqual(0.00001)
    expect(await overflowX(page)).toBeLessThanOrEqual(0)

    if (CAPTURE_DIR) {
      mkdirSync(CAPTURE_DIR, { recursive: true })
      await expect(page.getByText('Bienvenido de nuevo')).toBeHidden({ timeout: 15_000 })
      await page.setViewportSize({ width: 1280, height: 1500 })
      await page.screenshot({ path: resolve(CAPTURE_DIR, 'desktop-dark-full.png') })
      await page.setViewportSize({ width: 834, height: 2000 })
      await page.screenshot({ path: resolve(CAPTURE_DIR, 'tablet-834-dark-full.png') })
    }
    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
  })

  test('si falla la carga del crédito: Reintentar, nunca un 0 inventado; sin correos no hay Por revisar', async ({ page }) => {
    sql(`update inbound_emails set status = 'ignored' where user_id = '${userId}' and dedupe_key like 'e2e-home4d-%'`)
    await page.route('**/rest/v1/rpc/credit_health*', (route) => route.abort())
    await page.setViewportSize({ width: 1280, height: 900 })
    await signIn(page)
    const credit = page.getByRole('region', { name: 'Crédito', exact: true })
    await expect(credit.getByRole('alert')).toContainText('No pudimos leer tus tarjetas', { timeout: 20_000 })
    await expect(credit.getByRole('button', { name: 'Reintentar' })).toBeVisible()
    await expect(credit.getByText(/^0% usado$/)).toHaveCount(0)
    await expect(page.getByRole('region', { name: /^Por revisar/ })).toHaveCount(0)
  })
})
