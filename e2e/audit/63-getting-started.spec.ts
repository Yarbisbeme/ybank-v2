import { test, expect, type Locator, type Page } from '@playwright/test'
import { newAuditEmail, snap, sql, watch } from './helpers'

// "Primeros pasos" and the short tour (owner approved 2026-12-08, maqueta guia-primeros-pasos;
// 4 steps and hand marks: owner 2026-12-09, maqueta tareas-ui-2026-12-09/primeros-pasos.html).
//
//   Escenario: soy nuevo → la guía tiene 3 paradas en Inicio y termina en mis primeros pasos ("Cuatro cosas")
//   Escenario: ya no se pide agregar cuentas: 4 pasos, empieza por registrar un movimiento
//   Escenario: "Muéstrame" me lleva al control exacto (Correos del banco: mi dirección)
//   Escenario: un paso se marca solo cuando lo hago (no al abrirlo), y no se desmarca
//   Escenario: marco un paso a mano (se guarda en mi perfil) y lo desmarco tocando otra vez; con teclado también
//   Escenario: la BD rechaza la marca → el círculo vuelve y lo dice
//   Escenario: oculto la lista → "Deshacer" la trae; "Ver la guía" en Ajustes también
//
// UI found by data-testid; copy is asserted only where the scenario approved it, as its own check.
// Its own new user, so the four steps start undone whatever earlier specs did.

async function signUp(page: Page, email: string) {
  await page.goto('/sign-up')
  await page.locator('#signup-name').fill('Ana Primeros')
  await page.locator('#signup-email').fill(email)
  await page.locator('#signup-password').fill('audit-pass-123')
  await page.getByTestId('signup-submit').click()
  await page.waitForURL(/onboarding|dashboard/, { timeout: 20_000 })
  // Seeded reference data: the bank is chosen by its name.
  await page.locator('#institution').selectOption({ label: 'Banco Popular' })
  await page.locator('#accountName').fill('Nómina')
  await page.getByTestId('onboarding-account-save').click()
  await page.getByTestId('onboarding-enter').click()
  await page.waitForURL(/dashboard/, { timeout: 30_000 })
}

/**
 * The spotlight drawn around the step's target covers the whole of it. A full-bleed target (the
 * cards band on a phone) is framed up to the tour's 3 px edge margin, so it is compared clipped.
 */
async function expectSpotlightOn(page: Page, target: Locator) {
  const spotlight = page.getByTestId('tour-spotlight')
  const EDGE = 3
  await expect(spotlight).toHaveCSS('opacity', '1')
  await expect
    .poll(async () => {
      const [s, t] = [await spotlight.boundingBox(), await target.boundingBox()]
      const width = page.viewportSize()!.width
      if (!s || !t) return false
      const left = Math.max(t.x, EDGE)
      const right = Math.min(t.x + t.width, width - EDGE)
      return s.x <= left + 1 && s.y <= t.y + 1 && s.x + s.width >= right - 1 && s.y + s.height >= t.y + t.height - 1
    })
    .toBe(true)
}

const tour = (page: Page, id?: string) => page.locator(id ? `[data-testid="tour-card"][data-step="${id}"]` : '[data-testid="tour-card"]')
const step = (page: Page, id: string) => page.locator(`[data-testid="getting-started-step"][data-step="${id}"]`)
const mark = (page: Page, id: string) => step(page, id).getByTestId('getting-started-mark')
const open = (page: Page, id: string) => step(page, id).getByTestId('getting-started-open')
const subtitle = (page: Page, id: string) => step(page, id).getByTestId('getting-started-subtitle')
const count = (page: Page) => page.getByTestId('getting-started-count')
const toast = (page: Page) => page.locator('[data-sonner-toast]')
const MARK_RPC = '**/rest/v1/rpc/set_getting_started_mark'

test('primeros pasos: guía corta, Muéstrame, se marcan solos o a mano y se pueden ocultar', async ({ page }) => {
  test.setTimeout(150_000)
  const errors = watch(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  const email = newAuditEmail()
  await signUp(page, email)
  const list = page.getByTestId('getting-started')
  const userId = () => sql(`select id from auth.users where email = '${email}'`)
  const marksInDb = () => sql(`select array_to_string(getting_started_marked, ',') from profiles where id = '${userId()}'`)

  await test.step('la guía: 3 paradas en Inicio, la última en mis primeros pasos', async () => {
    await expect(tour(page, 'home-balance')).toBeVisible({ timeout: 15_000 })
    await expect(tour(page).getByTestId('tour-progress')).toHaveText('Paso 1 de 3')
    await tour(page).getByTestId('tour-next').click()
    await expect(tour(page, 'home-cards')).toBeVisible()
    // Regression (owner 2026-12-09): the Inicio 4A redesign lost the stop's target, so the frame
    // around the cards was never drawn.
    await expectSpotlightOn(page, page.getByTestId('home-cards'))
    await snap(page, '136-tour-cards', errors)
    await tour(page).getByTestId('tour-next').click()
    await expect(tour(page, 'getting-started')).toBeVisible()
    await expect(tour(page).getByTestId('tour-progress')).toHaveText('Paso 3 de 3')
    // Approved copy (escenarios 2026-12-09): four things now.
    await expect(tour(page).getByTestId('tour-description')).toContainText('Cuatro cosas')
    await expectSpotlightOn(page, list)
    await expect(page).toHaveURL(/\/dashboard/)
    await snap(page, '130-tour-first-steps', errors)
    await tour(page).getByTestId('tour-next').click()
    await expect(tour(page)).toHaveCount(0)
  })

  await test.step('nada hecho: 0 de 4, sin "agregar cuentas", el siguiente es registrar un movimiento', async () => {
    await expect(count(page)).toHaveText('0 de 4')
    await expect(page.getByTestId('getting-started-step')).toHaveCount(4)
    expect(await page.getByTestId('getting-started-step').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-step'))))
      .toEqual(['move', 'emails', 'statement', 'style'])
    await expect(page.locator('[data-testid="getting-started-step"][data-done="true"]')).toHaveCount(0)
    await snap(page, '131-first-steps-desktop', errors)
  })

  await test.step('Muéstrame en correos: abre la pestaña y resalta mi dirección', async () => {
    await open(page, 'emails').click()
    await expect(page).toHaveURL(/\/settings\?tab=emails/)
    await expect(tour(page, 'focus-emails')).toBeVisible()
    await expect(page.getByTestId('tab-emails')).toHaveAttribute('aria-selected', 'true')
    await expectSpotlightOn(page, page.locator('[data-tour="bank-email-address"]'))
    await snap(page, '132-focus-bank-email', errors)
    await tour(page).getByTestId('tour-next').click()
    await expect(tour(page)).toHaveCount(0)
  })

  await test.step('un paso se marca cuando lo hago (no al abrirlo) y no se desmarca', async () => {
    const accountId = sql(`select primary_account_id from profiles where id = '${userId()}'`)
    sql(
      `insert into transactions (user_id, account_id, type, amount, description, date) values ('${userId()}', '${accountId}', 'expense', 150, 'Café', current_date)`,
    )
    await page.goto('/dashboard')
    await expect(step(page, 'move')).toHaveAttribute('data-how', 'real')
    await expect(count(page)).toHaveText('1 de 4')
    // Approved copy: done for real says what happened.
    await expect(subtitle(page, 'move')).toHaveText('Ya registraste movimientos.')
    // Done for real: no checkbox, so it cannot be unmarked; it reads "Hecho".
    await expect(mark(page, 'move')).toHaveCount(0)
    await expect(step(page, 'move').getByTestId('getting-started-done-mark')).toHaveAccessibleName('Hecho')
    // Opening "Muéstrame" on emails earlier did not tick it.
    await expect(step(page, 'emails')).toHaveAttribute('data-done', 'false')
  })

  await test.step('marco un paso a mano, se guarda en mi perfil, y lo desmarco tocando otra vez', async () => {
    await expect(mark(page, 'style')).toHaveAttribute('aria-checked', 'false')
    await expect(mark(page, 'style')).toHaveAccessibleName('Marcar «Hazla tuya» como hecho')
    await mark(page, 'style').click()
    await expect(mark(page, 'style')).toHaveAttribute('aria-checked', 'true')
    await expect(step(page, 'style')).toHaveAttribute('data-how', 'marked')
    await expect(subtitle(page, 'style')).toHaveText('Lo marcaste tú')
    await expect(count(page)).toHaveText('2 de 4')
    await expect.poll(marksInDb).toBe('style')
    // Still marked on return: it lives in the profile, not on this device.
    await page.reload()
    await expect(mark(page, 'style')).toHaveAttribute('aria-checked', 'true')
    await expect(count(page)).toHaveText('2 de 4')
    await snap(page, '135-first-steps-marked', errors)

    await mark(page, 'style').click()
    await expect(mark(page, 'style')).toHaveAttribute('aria-checked', 'false')
    await expect(step(page, 'style')).toHaveAttribute('data-how', 'none')
    await expect(count(page)).toHaveText('1 de 4')
    await expect.poll(marksInDb).toBe('')
    // Tapping again is the undo: no toast.
    await expect(toast(page)).toHaveCount(0)
  })

  await test.step('con teclado: espacio marca y desmarca', async () => {
    await mark(page, 'statement').focus()
    await page.keyboard.press('Space')
    await expect(mark(page, 'statement')).toHaveAttribute('aria-checked', 'true')
    await expect(mark(page, 'statement')).toBeFocused()
    await expect.poll(marksInDb).toBe('statement')
    await page.keyboard.press('Space')
    await expect(mark(page, 'statement')).toHaveAttribute('aria-checked', 'false')
    await expect.poll(marksInDb).toBe('')
  })

  await test.step('la BD rechaza la marca: el círculo vuelve y lo dice', async () => {
    await page.route(MARK_RPC, (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ code: '23514', message: 'Paso no válido', details: null, hint: null }),
      }),
    )
    await mark(page, 'emails').click()
    // Approved copy: the error names the step.
    await expect(toast(page)).toContainText('No se pudo marcar «Que tus movimientos se anoten solos». Inténtalo otra vez.')
    await expect(mark(page, 'emails')).toHaveAttribute('aria-checked', 'false')
    await expect(count(page)).toHaveText('1 de 4')
    await expect.poll(marksInDb).toBe('')
    await page.unroute(MARK_RPC)
    // The refused request is this scenario's doing, not a bug.
    const refused = errors.findIndex((e) => e.includes('status of 400'))
    if (refused >= 0) errors.splice(refused, 1)
  })

  await test.step('ocultar → Deshacer la trae; oculta sigue así al volver; "Ver la guía" la trae', async () => {
    await list.getByTestId('getting-started-hide').click()
    await expect(list).toHaveCount(0)
    await toast(page).getByRole('button').click()
    await expect(list).toBeVisible()

    await list.getByTestId('getting-started-hide').click()
    await expect(list).toHaveCount(0)
    await page.reload()
    await expect(page.locator('[data-tour="hero-balance"]').first()).toBeVisible()
    await expect(list).toHaveCount(0)

    await page.goto('/settings?tab=profile')
    await page.getByTestId('tour-start').click()
    await expect(page).toHaveURL(/\/dashboard/)
    await expect(tour(page, 'home-balance')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(list).toBeVisible()
  })

  await test.step('capturas: 390 px y oscuro', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await list.scrollIntoViewIfNeeded()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await snap(page, '133-first-steps-mobile', errors)
    await page.setViewportSize({ width: 1440, height: 900 })
    sql(`update profiles set theme_preference = 'dark' where id = '${userId()}'`)
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await list.scrollIntoViewIfNeeded()
    await snap(page, '134-first-steps-dark', errors)
  })

  await test.step('390 px y oscuro: la parada "Tus tarjetas" también enmarca las tarjetas', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/settings?tab=profile')
    await page.getByTestId('tour-start').click()
    await expect(tour(page, 'home-balance')).toBeVisible()
    await tour(page).getByTestId('tour-next').click()
    await expect(tour(page, 'home-cards')).toBeVisible()
    await expectSpotlightOn(page, page.getByTestId('home-cards'))
    await snap(page, '137-tour-cards-mobile-dark', errors)
    await page.keyboard.press('Escape')
  })

  expect(errors).toEqual([])
})
