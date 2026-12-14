import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// "Ideas y mejoras" (fase 1): the 26 approved scenarios of the ideas inbox in Ajustes, for the
// person who hands in cards and for the workshop's admin. Each assertion on a stage or a note
// also checks the row in the database. Requires 01 (audit user).

let userId = ''

const count = (where = 'true') =>
  Number(sql(`select count(*) from suggestions where user_id = '${userId}' and ${where}`))
const statusOf = (title: string) =>
  sql(`select status from suggestions where user_id = '${userId}' and title = '${title}'`)
const idOf = (title: string) =>
  sql(`select id from suggestions where user_id = '${userId}' and title = '${title}'`)

async function openIdeas(page: Page) {
  await page.goto('/settings?tab=ideas')
  await expect(page.getByTestId('tab-ideas')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('idea-composer')).toBeVisible()
}

async function openWorkshop(page: Page) {
  await page.goto('/settings?tab=taller')
  await expect(page.getByTestId('tab-taller')).toHaveAttribute('aria-selected', 'true')
}

async function handIn(page: Page, kind: 'idea' | 'improvement' | 'problem', title: string, body = '') {
  await page.getByTestId(`idea-kind-${kind}`).click()
  await page.getByTestId('idea-title').fill(title)
  await page.getByTestId('idea-body').fill(body)
  await page.getByTestId('idea-submit').click()
  await expect(page.getByTestId('idea-title')).toHaveValue('')
}

/** The card on top of the deck, found by its own title (test data this spec wrote). */
const deckCard = (page: Page) => page.getByTestId('idea-deck').getByTestId('idea-card')

async function showInDeck(page: Page, title: string) {
  for (let i = 0; i < 8; i++) {
    if ((await deckCard(page).getByRole('heading', { name: title }).count()) > 0) return
    await page.getByTestId('idea-next').click()
  }
  throw new Error(`card "${title}" not in the deck`)
}

async function pickWorkshopCard(page: Page, kind: string, title: string) {
  await page.locator(`[data-testid="workshop-pile"][data-kind="${kind}"]`).click()
  for (let i = 0; i < 8; i++) {
    if ((await page.getByTestId('workshop-card').getByRole('heading', { name: title }).count()) > 0) return
    await page.getByTestId('workshop-next').click()
  }
  throw new Error(`card "${title}" not in the ${kind} pile`)
}

/** Screenshots for the design exam in the PR (desktop, 390 px, dark): kept in the CI report. */
async function evidence(page: Page, testInfo: TestInfo, name: string) {
  await page.waitForLoadState('networkidle').catch(() => {})
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

test.describe.configure({ mode: 'serial' })

test.describe('Ideas y mejoras', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`delete from suggestions where user_id = '${userId}'`)
    sql(`delete from app_admins where user_id = '${userId}'`)
  })

  test.afterAll(() => {
    sql(`delete from suggestions where user_id = '${userId}'`)
    sql(`delete from app_admins where user_id = '${userId}'`)
  })

  test('primera visita: ficha en blanco, tipo Idea, sin mazo y nada animado', async ({ page }, testInfo) => {
    await signIn(page)
    await openIdeas(page)
    await expect(page.getByTestId('idea-kind-idea')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('idea-deck')).toHaveCount(0)
    await expect(page.locator('[data-fresh="true"]')).toHaveCount(0)
    await evidence(page, testInfo, 'ideas-vacio-escritorio')
  })

  test('el título que no sirve no se entrega', async ({ page }) => {
    await signIn(page)
    await openIdeas(page)
    await page.getByTestId('idea-submit').click()
    await expect(page.getByTestId('idea-title-error')).toHaveText('Escribe tu idea en una frase.')
    await page.getByTestId('idea-title').fill('Ok')
    await page.getByTestId('idea-submit').click()
    await expect(page.getByTestId('idea-title-error')).toHaveText('Usa al menos 3 letras.')
    expect(count()).toBe(0)
  })

  test('el detalle se detiene en 2000 caracteres', async ({ page }) => {
    await signIn(page)
    await openIdeas(page)
    await page.getByTestId('idea-body').fill('a'.repeat(2100))
    await expect(page.getByTestId('idea-body')).toHaveValue('a'.repeat(2000))
    await expect(page.getByTestId('idea-count')).toHaveText('2000 / 2000')
  })

  test('sin conexión lo escrito sigue y no se puede entregar', async ({ page }) => {
    await signIn(page)
    await openIdeas(page)
    await page.getByTestId('idea-title').fill('Idea sin red QA')
    await page.getByTestId('idea-body').fill('Detalle sin red')
    await page.context().setOffline(true)
    await expect(page.getByTestId('idea-offline')).toBeVisible()
    await expect(page.getByTestId('idea-submit')).toBeDisabled()
    await expect(page.getByTestId('idea-title')).toHaveValue('Idea sin red QA')
    await page.context().setOffline(false)
    await expect(page.getByTestId('idea-submit')).toBeEnabled()
    expect(count()).toBe(0)
  })

  test('entregar una Mejora: aparece primera con solo "Recibida" perforada', async ({ page }) => {
    await signIn(page)
    await openIdeas(page)
    await handIn(page, 'improvement', 'Ver el gasto del mes por semana', 'Como en el resumen del banco')
    await expect(deckCard(page)).toHaveAttribute('data-kind', 'improvement')
    await expect(deckCard(page).getByRole('heading')).toHaveText('Ver el gasto del mes por semana')
    const holes = deckCard(page).getByTestId('idea-stage')
    await expect(holes).toHaveCount(5)
    await expect(holes.nth(0)).toHaveAttribute('data-state', 'current')
    for (let i = 1; i < 5; i++) await expect(holes.nth(i)).toHaveAttribute('data-state', 'open')
    await expect(page.getByTestId('idea-kind-idea')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('idea-body')).toHaveValue('')
    expect(statusOf('Ver el gasto del mes por semana')).toBe('new')
  })

  test('pulsar dos veces entrega una sola ficha', async ({ page }) => {
    await signIn(page)
    await openIdeas(page)
    await page.getByTestId('idea-title').fill('Doble toque QA')
    await page.getByTestId('idea-submit').dblclick()
    await expect(page.getByTestId('idea-title')).toHaveValue('')
    await expect.poll(() => count(`title = 'Doble toque QA'`)).toBe(1)
  })

  test('sin ser admin no hay taller, y ?tab=taller abre Moneda', async ({ page }) => {
    await signIn(page)
    await page.goto('/settings')
    await expect(page.getByTestId('tab-ideas')).toBeVisible()
    await expect(page.getByTestId('tab-taller')).toHaveCount(0)
    await page.goto('/settings?tab=taller')
    await expect(page.getByTestId('tab-currency')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('tab-taller')).toHaveCount(0)
  })

  test('el admin: taller a todo el ancho, con fichas nuevas y montones por tipo', async ({ page }, testInfo) => {
    sql(`insert into app_admins (user_id) values ('${userId}') on conflict do nothing`)
    await signIn(page)
    await openWorkshop(page)
    await expect(page.getByTestId('settings-hero')).toHaveCount(0)
    await expect(page.getByTestId('tab-taller-count')).toContainText(String(count(`status = 'new'`)))
    await expect(page.locator('[data-testid="workshop-pile"][data-kind="improvement"]')).toHaveAttribute('data-count', '1')
    await expect(page.locator('[data-testid="workshop-pile"][data-kind="idea"]')).toHaveAttribute('data-count', '1')
    await expect(page.locator('[data-testid="workshop-pile"][data-kind="problem"]')).toHaveAttribute('data-count', '0')
    await evidence(page, testInfo, 'taller-escritorio')
  })

  test('sellar con el botón y con la flecha derecha; la nota interna no llega', async ({ page }) => {
    const title = 'Ver el gasto del mes por semana'
    await signIn(page)
    await openWorkshop(page)
    await pickWorkshopCard(page, 'improvement', title)

    await expect(page.getByTestId('workshop-advance')).toHaveAttribute('data-next', 'reviewing')
    await page.getByTestId('workshop-advance').click()
    await expect.poll(() => statusOf(title)).toBe('reviewing')

    await page.getByTestId('workshop-card').locator('..').focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => statusOf(title)).toBe('planned')

    await page.getByTestId('workshop-note').fill('Buena idea, la planeamos para enero')
    await page.getByTestId('workshop-note-send').click()
    await expect(page.getByTestId('workshop-back').getByTestId('idea-note')).toHaveCount(1)

    await page.getByTestId('workshop-note').fill('Revisar con el gráfico mensual')
    await page.getByTestId('workshop-internal').check()
    await page.getByTestId('workshop-note-send').click()
    await expect(page.locator('[data-testid="idea-note"][data-internal="true"]')).toHaveCount(1)
    expect(Number(sql(`select count(*) from suggestion_messages where suggestion_id = '${idOf(title)}' and not visible_to_author`))).toBe(1)
  })

  test('el autor: las etapas nuevas se perforan una vez y lee la nota al voltear', async ({ page }, testInfo) => {
    const title = 'Ver el gasto del mes por semana'
    await signIn(page)
    await openIdeas(page)
    await expect(page.getByTestId('tab-ideas-count')).toContainText('1')
    await showInDeck(page, title)
    const card = deckCard(page)
    await expect(card.locator('[data-stage="reviewing"]')).toHaveAttribute('data-fresh', 'true')
    await expect(card.locator('[data-stage="planned"]')).toHaveAttribute('data-fresh', 'true')
    await expect(card.getByTestId('idea-unread')).toBeVisible()
    await evidence(page, testInfo, 'ideas-mazo-escritorio')

    await card.getByTestId('idea-flip').click()
    const back = page.getByTestId('idea-notes')
    await expect(back.getByTestId('idea-note')).toHaveCount(1)
    await expect(back.getByTestId('idea-note-signature')).toContainText('YBank')
    await expect(page.getByTestId('tab-ideas-count')).toHaveCount(0)
    await evidence(page, testInfo, 'ideas-dorso-escritorio')

    await back.getByTestId('idea-reply').fill('Gracias, que la semana empiece el lunes')
    await back.getByTestId('idea-reply-send').click()
    await expect(back.locator('[data-testid="idea-note"][data-mine="true"]')).toContainText('Gracias, que la semana empiece el lunes')

    // Punched once: the deck tells the database after the animation.
    await expect.poll(() => sql(`select author_seen_status from suggestions where id = '${idOf(title)}'`)).toBe('planned')
    await openIdeas(page)
    await expect(page.locator('[data-fresh="true"]')).toHaveCount(0)
  })

  test('el admin ve la respuesta como nota sin leer', async ({ page }) => {
    await signIn(page)
    await openWorkshop(page)
    expect(Number(sql(`select count(*) from suggestion_messages where suggestion_id = '${idOf('Ver el gasto del mes por semana')}' and author_role = 'user'`))).toBe(1)
    await pickWorkshopCard(page, 'improvement', 'Ver el gasto del mes por semana')
    await expect(page.getByTestId('workshop-back').locator('[data-testid="idea-note"][data-role="user"]')).toBeVisible()
  })

  test('descartar pide una razón, y el autor la lee con el talón cortado', async ({ page }) => {
    const title = 'Doble toque QA'
    await signIn(page)
    await openWorkshop(page)
    await pickWorkshopCard(page, 'idea', title)
    await page.getByTestId('workshop-decline').click()
    await page.getByTestId('workshop-decline-confirm').click()
    await expect(page.getByTestId('workshop-reason')).toHaveAttribute('aria-invalid', 'true')
    expect(statusOf(title)).toBe('new')
    await page.getByTestId('workshop-reason').fill('YBank no mueve dinero entre bancos')
    await page.getByTestId('workshop-decline-confirm').click()
    await expect.poll(() => statusOf(title)).toBe('declined')

    await openIdeas(page)
    await showInDeck(page, title)
    await expect(deckCard(page)).toHaveAttribute('data-status', 'declined')
    await expect(deckCard(page).getByTestId('idea-stub-cut')).toBeVisible()
    await expect(deckCard(page).getByTestId('idea-decline-reason')).toContainText('YBank no mueve dinero entre bancos')
  })

  test('llevar una idea a YBank con destino: el autor ve el logro y "Muéstrame" abre la meta', async ({ page }, testInfo) => {
    const title = 'Ver el gasto del mes por semana'
    sql(`update suggestions set status = 'in_progress', status_changed_at = now() where id = '${idOf(title)}'`)
    await signIn(page)
    await openWorkshop(page)
    await pickWorkshopCard(page, 'improvement', title)
    await expect(page.getByTestId('workshop-advance')).toHaveAttribute('data-next', 'done')
    await page.getByTestId('workshop-advance').click()
    await page.getByTestId('workshop-destination').selectOption('/settings?tab=goals')
    await page.getByTestId('workshop-ship-confirm').click()
    await expect.poll(() => statusOf(title)).toBe('done')

    await openIdeas(page)
    await showInDeck(page, title)
    const card = deckCard(page)
    await expect(card.getByTestId('idea-achievement')).toBeVisible()
    for (const state of await card.getByTestId('idea-stage').evaluateAll((els) => els.map((e) => e.getAttribute('data-state')))) {
      expect(state).toBe('punched')
    }
    await evidence(page, testInfo, 'ideas-en-ybank-escritorio')
    await card.getByTestId('idea-show-me').click()
    // The monthly goal lives in Inicio since plan step 7; the old address still leads there.
    await expect(page).toHaveURL(/\/dashboard#savings-goal$/)
  })

  test('retirar: solo mientras nadie la revisó', async ({ page }) => {
    await signIn(page)
    await openIdeas(page)
    await handIn(page, 'problem', 'Retirar esta QA')
    await showInDeck(page, 'Retirar esta QA')
    await deckCard(page).getByTestId('idea-withdraw').click()
    await deckCard(page).getByTestId('idea-withdraw-confirm').click()
    await expect.poll(() => statusOf('Retirar esta QA')).toBe('withdrawn')
    await expect(page.getByTestId('idea-deck').getByRole('heading', { name: 'Retirar esta QA' })).toHaveCount(0)

    await handIn(page, 'problem', 'Ya en estudio QA')
    sql(`update suggestions set status = 'reviewing' where id = '${idOf('Ya en estudio QA')}'`)
    await openIdeas(page)
    await showInDeck(page, 'Ya en estudio QA')
    await expect(deckCard(page).getByTestId('idea-withdraw')).toHaveCount(0)
  })

  test('el límite del día deja lo escrito en la ficha', async ({ page }) => {
    const today = `(created_at at time zone 'America/Santo_Domingo')::date = (now() at time zone 'America/Santo_Domingo')::date`
    const missing = Math.max(0, 5 - count(today))
    if (missing > 0) {
      sql(`insert into suggestions (user_id, kind, title, client_id)
        select '${userId}', 'idea', 'Relleno QA ' || n, gen_random_uuid() from generate_series(1, ${missing}) n`)
    }
    await signIn(page)
    await openIdeas(page)
    await page.getByTestId('idea-title').fill('Una más QA')
    await page.getByTestId('idea-submit').click()
    await expect(page.getByTestId('idea-error')).toHaveText('Ya entregaste 5 fichas hoy. Puedes volver mañana.')
    await expect(page.getByTestId('idea-title')).toHaveValue('Una más QA')
    expect(count(`title = 'Una más QA'`)).toBe(0)
  })

  test('390 px: el mazo se pasa deslizando y con los botones', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await openIdeas(page)
    await expect(page.getByTestId('idea-position')).toContainText('Ficha 1 de')
    const box = await deckCard(page).boundingBox()
    if (!box) throw new Error('no card')
    const y = box.y + 80
    await deckCard(page).dispatchEvent('pointerdown', { pointerType: 'touch', clientX: box.x + box.width - 30, clientY: y, bubbles: true })
    await deckCard(page).dispatchEvent('pointerup', { pointerType: 'touch', clientX: box.x + 30, clientY: y, bubbles: true })
    await expect(page.getByTestId('idea-position')).toContainText('Ficha 2 de')
    await page.getByTestId('idea-prev').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('idea-position')).toContainText('Ficha 1 de')
    // One stage name under the holes, on one line; the five are still there for screen readers.
    await showInDeck(page, 'Ver el gasto del mes por semana')
    const stageName = deckCard(page).getByTestId('idea-stage-name')
    await expect(stageName).toHaveText('En YBank')
    expect((await stageName.boundingBox())?.height).toBeLessThanOrEqual(18)
    await expect(deckCard(page).getByTestId('idea-stage')).toHaveCount(5)
    await evidence(page, testInfo, 'ideas-movil-390')

    await openWorkshop(page)
    await evidence(page, testInfo, 'taller-movil-390')
  })

  test('390 px: cambiar, voltear y leer notas no mueve la pantalla', async ({ page }, testInfo) => {
    const title = 'Ver el gasto del mes por semana'
    // A long conversation: it has to scroll inside the card, opened at the latest note.
    sql(`insert into suggestion_messages (suggestion_id, author_id, author_role, body, visible_to_author)
      select '${idOf(title)}', '${userId}', 'admin', 'Nota larga QA ' || n || repeat(' con detalle', 8), true from generate_series(1, 6) n`)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await openIdeas(page)
    await expect(page.getByTestId('idea-next')).toBeVisible()
    // Opening the screen animates nothing.
    await expect(page.getByTestId('idea-holder')).toHaveAttribute('data-motion', 'none')
    await page.getByTestId('idea-next').scrollIntoViewIfNeeded()

    const top = async () => Math.round((await page.getByTestId('idea-next').boundingBox())?.y ?? -1)
    const start = await top()
    const total = Number((await page.getByTestId('idea-position').textContent())?.match(/de (\d+)/)?.[1])
    for (let i = 0; i < total; i++) {
      await page.getByTestId('idea-next').click()
      expect(await top()).toBe(start)
    }

    await showInDeck(page, title)
    await page.getByTestId('idea-flip').click()
    expect(await top()).toBe(start)
    const back = page.getByTestId('idea-notes')
    await expect(back.getByTestId('idea-note').last()).toBeInViewport()
    await expect(back.getByTestId('idea-note').first()).not.toBeInViewport()
    expect(await top()).toBe(start)
    await expect(page.getByTestId('idea-flip')).toBeFocused()
    await evidence(page, testInfo, 'ideas-dorso-movil-390')

    // The send button is as tall as the field beside it.
    // Layout heights, not boxes: on a slow machine the card may still be turning, and a box
    // measured mid-turn is skewed by the rotation.
    const height = (id: string) => back.getByTestId(id).evaluate((el) => (el as HTMLElement).offsetHeight)
    expect(await height('idea-reply-send')).toBe(await height('idea-reply'))

    await page.getByTestId('idea-flip').click()
    await expect(deckCard(page)).toBeVisible()
    expect(await top()).toBe(start)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  })

  test('las notas que no cargan ofrecen Reintentar sin encoger la ficha', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/rpc/suggestion_notes', (route) =>
      route.fulfill({ status: 400, contentType: 'application/json', body: '{"message":"boom"}' }),
    )
    await signIn(page)
    await openIdeas(page)
    await showInDeck(page, 'Ver el gasto del mes por semana')
    const front = await deckCard(page).evaluate((el) => (el as HTMLElement).offsetHeight)
    await page.getByTestId('idea-flip').click()
    const back = page.getByTestId('idea-notes')
    await expect(back.getByTestId('idea-notes-error')).toBeVisible({ timeout: 20_000 })
    expect(await back.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(front)
    await page.unroute('**/rpc/suggestion_notes')
    await back.getByTestId('idea-notes-retry').click()
    await expect(back.getByTestId('idea-note').last()).toBeVisible()
  })

  test('al escribir, el texto va sobre los renglones y la pregunta cabe entera', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await openIdeas(page)
    const title = page.getByTestId('idea-title')
    const empty = (await title.boundingBox())?.height ?? 0
    expect(empty).toBeGreaterThanOrEqual(50)
    expect(await title.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0)
    await title.fill('Corto')
    expect((await title.boundingBox())?.height).toBe(empty)
    await title.fill('Ver el gasto del mes por semana, por cuenta, por categoría y también por tarjeta')
    expect(await title.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0)
    const body = page.getByTestId('idea-body')
    await body.fill('Quiero ver cuánto gasté cada semana y compararlo con la semana anterior.\nTambién por cuenta.')
    const ruled = await body.evaluate((el) => {
      const style = getComputedStyle(el)
      return { line: style.lineHeight, image: style.backgroundImage, height: el.clientHeight % 28 }
    })
    expect(ruled.line).toBe('28px')
    expect(ruled.image).toContain('28px')
    expect(ruled.height).toBe(0)
    await evidence(page, testInfo, 'ideas-escribir-movil-390')
    // Enter hands the card in, as it did on one line: it never adds a line break.
    await title.fill('')
    await title.press('Enter')
    await expect(page.getByTestId('idea-title-error')).toBeVisible()
    await expect(title).toHaveValue('')
  })

  test('escritorio: el formulario y "Mis ideas" empiezan a la misma altura', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await openIdeas(page)
    const heading = await page.getByRole('heading', { name: 'Ideas y mejoras' }).boundingBox()
    const deck = await page.getByRole('heading', { name: 'Mis ideas' }).boundingBox()
    expect(Math.abs((heading?.y ?? 0) - (deck?.y ?? 999))).toBeLessThanOrEqual(12)
    expect(deck?.x ?? 0).toBeGreaterThan((heading?.x ?? 0) + 400)
    await evidence(page, testInfo, 'ideas-dos-columnas')
  })

  test('modo oscuro: Ideas y Taller', async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    const theme = sql(`select coalesce(theme_preference, 'null') from profiles where id = '${userId}'`)
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    try {
      await signIn(page)
      await openIdeas(page)
      await showInDeck(page, 'Ver el gasto del mes por semana')
      const tone = (id: string) => page.getByTestId(id).first().evaluate((el) => getComputedStyle(el).backgroundColor)
      const canvas = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
      expect(new Set([canvas, await tone('idea-card'), await tone('idea-stub')]).size).toBe(3)
      await evidence(page, testInfo, 'ideas-oscuro')
      await page.getByTestId('idea-flip').click()
      // The slips are paper: same colour whatever the theme.
      const slip = page.getByTestId('idea-notes').locator('[data-testid="idea-note"][data-role="admin"]').first()
      await expect(slip).toBeVisible()
      expect(await slip.evaluate((el) => getComputedStyle(el).getPropertyValue('--slip').trim())).toBe('#ffe27a')
      await evidence(page, testInfo, 'ideas-dorso-oscuro')
      await openWorkshop(page)
      await evidence(page, testInfo, 'taller-oscuro')
    } finally {
      sql(`update profiles set theme_preference = ${theme === 'null' ? 'null' : `'${theme}'`} where id = '${userId}'`)
    }
  })
})
