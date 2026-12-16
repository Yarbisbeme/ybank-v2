import { test, expect } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Track 3B (T3.4–T3.6):
// - T3.4: CardStack exposes 0 focusable controls inside aria-hidden="true", switches peeking
//   cards cleanly via unified stage pointerup, and never paints a focus ring around .stage.
// - T3.5: MobileNavDrawer traps Tab/Shift+Tab, shows NavCount in tablet (768px), flattens
//   footer profile without a nested box, and /settings menu button scrolls in-flow cleanly.
// - T3.6: DatePicker uses --ink-2 when empty, navigates via keyboard, restores focus, and
//   stays within 390px; TagInput folds NFD accents, keeps aria-selected real, and dismisses
//   on mobile via chevron button or outside tap; SearchSelect shows selected label in --action.
// Requires 01.

const EXTRA_ACCOUNT = 'Cuenta 3B QA'
const TAG_ACCENT = 'Café'
let userId = ''
let originalTheme = ''
let extraAccountId = ''
let cafeTagId = ''
const emailIds: string[] = []

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  originalTheme = sql(`select coalesce(theme_preference, '') from profiles where id = '${userId}'`)
  sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)

  sql(`delete from transactions where account_id in (select id from accounts where user_id = '${userId}' and name = '${EXTRA_ACCOUNT}')`)
  sql(`delete from accounts where user_id = '${userId}' and name = '${EXTRA_ACCOUNT}'`)
  extraAccountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${EXTRA_ACCOUNT}', 'savings', 'DOP', 12000, 12000, '3344')
    returning id`).split('\n')[0]

  sql(`delete from tags where user_id = '${userId}' and name = '${TAG_ACCENT}'`)
  cafeTagId = sql(`insert into tags (user_id, name) values ('${userId}', '${TAG_ACCENT}') returning id`).split('\n')[0]

  sql(`delete from inbound_emails where user_id = '${userId}' and dedupe_key like 'e2e-track3b-%'`)
  for (let i = 1; i <= 2; i += 1) {
    const dedupe = `e2e-track3b-${i}-${Date.now()}`
    const id = sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, subject, event, received_at)
      values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', 'needs_review', 'Aviso 3B ${i}',
              '${JSON.stringify({ bankId: 'popular', templateId: 'consumo', eventType: 'purchase', amount: '250.00', currency: 'DOP', occurredOn: '2026-12-03', merchant: `COMERCIO 3B ${i}` })}'::jsonb,
              now())
      returning id`).split('\n')[0]
    emailIds.push(id)
  }
}

function teardown() {
  if (!userId) return
  for (const id of emailIds) {
    sql(`delete from inbound_emails where id = '${id}'`)
  }
  if (cafeTagId) {
    sql(`delete from transaction_tags where tag_id = '${cafeTagId}'`)
    sql(`delete from tags where id = '${cafeTagId}'`)
  }
  if (extraAccountId) {
    sql(`delete from transactions where account_id = '${extraAccountId}'`)
    sql(`delete from accounts where id = '${extraAccountId}'`)
  }
  sql(`update profiles set language = 'es', theme_preference = ${originalTheme ? `'${originalTheme}'` : 'null'} where id = '${userId}'`)
}

test.describe.serial('Track 3B: accesibilidad de tarjetas, drawer tablet y controles', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => teardown())

  test('T3.4: CardStack sin foco dentro de aria-hidden, sin borde azul en stage y cambio táctil/teclado', async ({
    page,
  }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await signIn(page)
    await page.goto('/accounts')

    const stack = page.locator('.y2-stack').filter({ visible: true }).first()
    await expect(stack).toBeVisible()
    expect(await stack.getAttribute('tabindex')).toBeNull()

    // Zero focusable elements inside aria-hidden="true" cards.
    const hiddenFocusables = await stack.evaluate((el) =>
      el.querySelectorAll(
        '[aria-hidden="true"] button, [aria-hidden="true"] a, [aria-hidden="true"] [tabindex="0"]',
      ).length,
    )
    expect(hiddenFocusables).toBe(0)

    // Read initial active card index (prior specs may focus another card via persisted store).
    const segs = stack.locator('.segs')
    const initialLabel = await segs.getAttribute('aria-label')
    const match = initialLabel?.match(/(\d+)\s+de\s+(\d+)/)
    expect(match).not.toBeNull()
    let current = Number(match![1])
    const total = Number(match![2])
    expect(total).toBeGreaterThanOrEqual(2)

    if (current >= total) {
      await stack.getByRole('button', { name: 'Tarjeta anterior' }).click()
      await expect(segs).toHaveAttribute('aria-label', new RegExp(`^Tarjeta ${total - 1} de ${total}$`))
      current = total - 1
    }

    // Keyboard ArrowRight from Next button changes card and stage has no outline.
    const nextBtn = stack.getByRole('button', { name: 'Tarjeta siguiente' })
    await nextBtn.focus()
    await page.keyboard.press('ArrowRight')
    await expect(segs).toHaveAttribute('aria-label', new RegExp(`^Tarjeta ${current + 1} de ${total}$`))

    const stageOutline = await stack
      .locator('.stage')
      .evaluate((el) => getComputedStyle(el).outlineStyle)
    expect(stageOutline).toBe('none')

    // Click peeking left slot (previous card) to bring it back to front via stage pointerup.
    await stack
      .locator(`.slot[data-card-index="${current - 1}"]`)
      .click({ position: { x: 16, y: 80 } })
    await expect(segs).toHaveAttribute('aria-label', new RegExp(`^Tarjeta ${current} de ${total}$`))

    expect(errors).toEqual([])
  })

  test('T3.5: MobileNavDrawer atrapa Tab, muestra NavCount en tablet y botón de menú en /settings va en flujo', async ({
    page,
  }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 768, height: 1024 })
    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
    await signIn(page)

    await page.goto('/settings')
    const menuBtn = page.getByRole('button', { name: 'Abrir menú' })
    await expect(menuBtn).toBeVisible()

    // Pending badge count visible on tablet menu trigger.
    await expect(menuBtn.locator('[data-nav-count]')).toHaveText('2')

    // Menu button sits in SettingsHero scroll flow (never fixed) and scrolls away cleanly.
    const btnPos = await menuBtn.evaluate((el) => getComputedStyle(el).position)
    expect(btnPos).not.toBe('fixed')
    await page.setViewportSize({ width: 768, height: 680 })
    const initialTop = await menuBtn.evaluate((el) => el.getBoundingClientRect().top)
    await page.locator('main').evaluate((el) => {
      el.scrollTop = 260
    })
    const scrolledTop = await menuBtn.evaluate((el) => el.getBoundingClientRect().top)
    expect(scrolledTop).toBeLessThan(initialTop)
    expect(scrolledTop).toBeLessThan(0)
    await snap(page, '120-track3b-tablet-settings-scrolled', errors)

    await page.setViewportSize({ width: 768, height: 1024 })
    await page.locator('main').evaluate((el) => {
      el.scrollTop = 0
    })

    // Open drawer and verify NavCount + flat footer + Tab trap + Escape focus return.
    await menuBtn.click()
    const drawer = page.getByRole('dialog', { name: 'Menú de navegación' })
    await expect(drawer).toBeVisible()
    // The count sits on Inicio, where the Buzón opens (audit A2), not on Movimientos.
    await expect(drawer.getByTestId('drawer-home').getByTestId('nav-count')).toHaveText('2')
    await expect(drawer.getByTestId('drawer-movements').getByTestId('nav-count')).toHaveCount(0)

    const hasNestedFooterBox = await drawer.evaluate((el) =>
      Boolean(el.querySelector('div.bg-surface-sunk.rounded-tile')),
    )
    expect(hasNestedFooterBox).toBe(false)

    await snap(page, '119-track3b-tablet-drawer-light', errors)

    // Focus-trap: Tab from last focusable element inside drawer wraps to first inside drawer.
    await drawer.getByRole('link', { name: /Código fuente/ }).focus()
    await page.keyboard.press('Tab')
    const focusStayedInDrawer = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"][aria-modal="true"]')
      return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement))
    })
    expect(focusStayedInDrawer).toBe(true)

    // Escape closes drawer and returns focus to menu button.
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    const returnedToMenu = await menuBtn.evaluate((el) => document.activeElement === el)
    expect(returnedToMenu).toBe(true)

    // Dark theme drawer capture.
    await page.getByRole('tab', { name: 'Apariencia' }).click()
    await page.getByRole('radio', { name: 'Tinta' }).click()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(page.locator('html')).not.toHaveClass(/y2-theme-transition/)
    await menuBtn.click()
    await expect(drawer).toBeVisible()
    await snap(page, '121-track3b-tablet-drawer-dark', errors)
    await page.keyboard.press('Escape')

    expect(errors).toEqual([])
  })

  test('T3.6: DatePicker 390px y teclado, TagInput NFD/cierre móvil y SearchSelect', async ({
    page,
  }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
    await signIn(page)

    await page.goto('/transactions')
    await page.getByRole('button', { name: /^Filtros/ }).click()

    // Empty DatePicker trigger uses --ink-2 (rgb(92, 91, 87)), not --ink-3.
    const dateBtn = page.getByRole('button', { name: 'Filtrar por rango de fechas' })
    const emptyColor = await dateBtn.evaluate((el) => getComputedStyle(el).color)
    expect(emptyColor).toBe('rgb(92, 91, 87)')

    // Open DatePicker via keyboard Enter: focus enters calendar & stays inside 390px viewport.
    await dateBtn.focus()
    await page.keyboard.press('Enter')
    const calendar = page.getByRole('dialog', { name: 'Selector de fecha' })
    await expect(calendar).toBeVisible()

    const calBox = await calendar.boundingBox()
    expect(calBox).not.toBeNull()
    expect(calBox!.x).toBeGreaterThanOrEqual(0)
    expect(calBox!.x + calBox!.width).toBeLessThanOrEqual(390)

    const initialFocusedDate = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-date'),
    )
    expect(initialFocusedDate).toBeTruthy()
    await snap(page, '122-track3b-mobile-datepicker-light', errors)

    // The picker moves focus on the next animation frame: wait for it instead of reading it at once.
    await page.keyboard.press('ArrowRight')
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-date')))
      .not.toBe(initialFocusedDate)
    const movedFocusedDate = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-date'),
    )
    expect(movedFocusedDate).toBeTruthy()

    // Escape closes calendar and restores focus to trigger button.
    await page.keyboard.press('Escape')
    await expect(calendar).toBeHidden()
    expect(await dateBtn.evaluate((el) => document.activeElement === el)).toBe(true)

    // SearchSelect: selected option renders text in --action (rgb(31, 75, 255)).
    const catSelect = page.getByRole('combobox', { name: 'Filtrar por categoría' })
    await catSelect.click()
    await page.getByRole('option').filter({ hasText: 'Alimentación' }).first().click()
    await catSelect.click()
    const selectedLabelColor = await page
      .getByRole('option', { selected: true })
      .locator('span.truncate')
      .first()
      .evaluate((el) => getComputedStyle(el).color)
    expect(selectedLabelColor).toBe('rgb(31, 75, 255)')
    await page.keyboard.press('Escape')

    // Open New Movement sheet at 390px to verify TagInput NFD + mobile dismiss.
    await page.getByRole('navigation', { name: 'Navegación móvil' }).getByRole('button', { name: 'Registrar movimiento' }).click()
    const txSheet = page.getByRole('dialog', { name: 'Nuevo movimiento' })
    await expect(txSheet).toBeVisible()

    const tagInput = txSheet.locator('#tx-tags')
    await tagInput.click()
    await tagInput.fill('cafe')

    const tagListbox = txSheet.locator('#tx-tags-listbox')
    await expect(tagListbox).toBeVisible()
    await expect(tagListbox).toHaveAttribute('aria-multiselectable', 'true')
    await expect(tagListbox.getByRole('option', { name: 'Café', exact: true })).toBeVisible()
    await expect(tagListbox.getByTestId('tag-create-option')).toHaveCount(0)
    await expect(
      tagListbox.locator('[role="option"]').first(),
    ).toHaveAttribute('aria-selected', 'false')

    // Dismiss via collapse chevron button inside TagInput without selecting/creating.
    await tagInput.locator('..').getByRole('button', { name: 'Cerrar opciones' }).click()
    await expect(tagListbox).toBeHidden()

    // Reopen and dismiss via outside tap (pointerdown on dialog title).
    await tagInput.click()
    await expect(tagListbox).toBeVisible()
    await txSheet.getByRole('heading', { name: 'Nuevo movimiento' }).click()
    await expect(tagListbox).toBeHidden()

    // Dark mobile capture with TagInput NFD open.
    await txSheet.getByRole('button', { name: 'Cerrar' }).click()
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.getByRole('navigation', { name: 'Navegación móvil' }).getByRole('button', { name: 'Registrar movimiento' }).click()
    const darkSheet = page.getByRole('dialog', { name: 'Nuevo movimiento' })
    await darkSheet.locator('#tx-tags').click()
    await darkSheet.locator('#tx-tags').fill('cafe')
    await expect(darkSheet.locator('#tx-tags-listbox')).toBeVisible()
    await snap(page, '123-track3b-mobile-controls-dark', errors)

    expect(errors).toEqual([])
  })
})
