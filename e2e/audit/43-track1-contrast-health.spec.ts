import { test, expect } from '@playwright/test'
import { auditUser, hideGettingStarted, signIn, snap, sql, watch } from './helpers'

// Track 1 (2026-12-02): AA contrast (dark toast, badges, buttons, switches), honest HealthMeter
// without invented "100 / 100", YCard sentence case without duplicated bank type, and no presence
// animation on .y2-tab-panel. Requires 01.

const CARD = 'Track1 Salud QA'
let userId = ''
let cardId = ''
let previouslyActiveCardIds: string[] = []
let initialTheme = 'auto'

test.describe.serial('Track 1: contraste AA, toast oscuro y HealthMeter honesto', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    initialTheme = sql(`select coalesce(theme_preference, 'auto') from profiles where id = '${userId}'`) || 'auto'
    sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)
    sql(`delete from accounts where user_id = '${userId}' and name = '${CARD}'`)
    const activeRows = sql(
      `select id from accounts where user_id = '${userId}' and type = 'credit_card' and is_active = true and linked_card_id is null`,
    )
    previouslyActiveCardIds = activeRows ? activeRows.split('\n').filter(Boolean) : []
    for (const id of previouslyActiveCardIds) {
      sql(`update accounts set is_active = false where id = '${id}'`)
    }
  })

  test.afterAll(() => {
    if (cardId) {
      sql(`delete from accounts where id = '${cardId}'`)
    }
    for (const id of previouslyActiveCardIds) {
      sql(`update accounts set is_active = true where id = '${id}'`)
    }
    sql(`update profiles set theme_preference = '${initialTheme}', language = 'es', currency_preference = 'DOP' where id = '${userId}'`)
  })

  test('sin tarjetas de crédito no inventa "100 / 100" ni barra llena', async ({ page }) => {
    const errors = watch(page)
    // With "Primeros pasos" guiding, the add-card button waits (103 checks that); here it is hidden.
    await hideGettingStarted(page, userId)
    await signIn(page)

    // Desktop: the credit column of Inicio (phones keep the quiet row).
    const section = page.getByRole('region', { name: 'Crédito', exact: true })
    await expect(section).toBeVisible()
    await expect(section.getByTestId('credit-no-cards')).toBeVisible()
    await expect(section.getByText('/ 100')).toHaveCount(0)
    await expect(section.getByRole('meter')).toHaveCount(0)
    await expect(section.getByTestId('credit-add-card')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('tarjeta sin límite configurado no inventa "100 / 100" ni "0% usado"', async ({ page }) => {
    const errors = watch(page)
    cardId = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
      values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${CARD}', 'credit_card', 'DOP', null, -500, -500)
      returning id`).split('\n')[0]

    await signIn(page)
    const section = page.getByRole('region', { name: 'Crédito', exact: true })
    await expect(section.getByTestId('credit-no-limit')).toBeVisible()
    await expect(section.getByText('/ 100')).toHaveCount(0)
    await expect(section.getByTestId('credit-usage')).toHaveCount(0)
    await expect(section.getByRole('meter')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('tarjeta activa muestra uso real, YCard sin banco no duplica etiqueta y captura claro/móvil', async ({ page }) => {
    const errors = watch(page)
    sql(`update accounts set credit_limit = 10000, initial_balance = -2500, current_balance = -2500 where id = '${cardId}'`)

    await signIn(page)
    const section = page.getByRole('region', { name: 'Crédito', exact: true })
    await expect(section.getByTestId('credit-usage')).toHaveAttribute('data-percent', '25')
    await expect(section.getByTestId('credit-badge')).toHaveAttribute('data-badge', 'optimal')
    await expect(section.getByRole('meter')).toHaveAttribute('aria-valuenow', '25')

    // Efectivo card has no institution: type label appears once in sentence case (not uppercase duplicated).
    const cashCard = page.locator('article').filter({ hasText: 'Efectivo' }).first()
    await expect(cashCard).toBeVisible()
    const cardHeaderTexts = await cashCard.locator('span').evaluateAll((els) =>
      els
        .map((el) => ({
          text: el.textContent?.trim() ?? '',
          transform: getComputedStyle(el).textTransform,
        }))
        .filter((item) => item.text === 'Efectivo'),
    )
    expect(cardHeaderTexts.length).toBe(1)
    expect(cardHeaderTexts[0]?.transform).not.toBe('uppercase')

    await snap(page, '43-track1-desktop-light', errors)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('region', { name: 'Salud financiera' }).getByTestId('credit-usage')).toHaveAttribute('data-percent', '25')
    await snap(page, '43-track1-mobile-light', errors)
    expect(errors).toEqual([])
  })

  test('tema oscuro: toast sin flash blanco ni barra lima, sin animación por presencia en pestañas', async ({ page }) => {
    const errors = watch(page)
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)

    await signIn(page)
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await snap(page, '43-track1-desktop-dark', errors)

    await page.setViewportSize({ width: 390, height: 844 })
    await snap(page, '43-track1-mobile-dark', errors)

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/settings')
    await page.waitForLoadState('networkidle').catch(() => {})

    // Cuándo NO debe animarse: initial tab panel does not run a presence animation.
    const tabAnim = await page.locator('.y2-tab-panel').first().evaluate((el) => getComputedStyle(el).animationName)
    expect(tabAnim).toBe('none')

    // Trigger a routine toast.success in dark mode by changing preferred currency.
    await page.getByRole('button', { name: /USD/ }).first().click()
    const toast = page.locator('.toast-ybank').first()
    await expect(toast).toBeVisible({ timeout: 10_000 })

    const toastStyle = await toast.evaluate((el) => {
      const cs = getComputedStyle(el)
      const before = getComputedStyle(el, '::before')
      return {
        bg: cs.backgroundColor,
        color: cs.color,
        beforeContent: before.content,
      }
    })
    // #202024 = rgb(32, 32, 36); never #f4f3ef white glare = rgb(244, 243, 239)
    expect(toastStyle.bg).toBe('rgb(32, 32, 36)')
    expect(toastStyle.beforeContent).toBe('none')

    await snap(page, '43-track1-toast-dark', errors)

    // Restore currency to DOP.
    await page.getByRole('button', { name: /DOP/ }).first().click()
    await expect.poll(() => sql(`select currency_preference from profiles where id = '${userId}'`)).toBe('DOP')
    expect(errors).toEqual([])
  })
})
