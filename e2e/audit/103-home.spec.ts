import { test, expect, type Locator, type Page } from '@playwright/test'
import { chooseOnboardingBank, newAuditEmail, sql, watch } from './helpers'

// Grupo «Inicio» (owner approved the scenarios and the mockup on 2026-12-17, order as it is).
//
//   I2.1 Soy nuevo y «Primeros pasos» se muestra → es la única invitación de Inicio: no hay
//        «Agregar tarjeta», «Fijar meta» ni «Anotar movimiento» en las secciones vacías
//   I2.2 Oculto «Primeros pasos» → esos botones aparecen
//   I3.1 En escritorio, a 1280 y 1440 px, el total cabe en una línea antes del divisor
//   I3.2 Un total que no cabe ni a 28 px pone «DOP» en su propia línea y nunca cruza el divisor
//
// UI found by data-testid only. Its own new user, so Primeros pasos starts undone and the totals
// are the ones this spec seeds.

const PASSWORD = 'audit-pass-123'
let email = ''
let userId = ''

async function signUp(page: Page) {
  await page.goto('/sign-up')
  await page.locator('#signup-name').fill('Ana Inicio')
  await page.locator('#signup-email').fill(email)
  await page.locator('#signup-password').fill(PASSWORD)
  await page.getByTestId('signup-submit').click()
  await page.waitForURL(/onboarding|dashboard/, { timeout: 20_000 })
  await chooseOnboardingBank(page, 'Banco Popular')
  await page.locator('#accountName').fill('Nómina')
  await page.getByTestId('onboarding-enter').click()
  await page.waitForURL(/dashboard/, { timeout: 30_000 })
}

/** The short tour opens for a new person on each new device; close it through its own button. */
async function closeTour(page: Page) {
  const tourCard = page.getByTestId('tour-card')
  await expect(tourCard).toBeVisible({ timeout: 15_000 })
  while (await tourCard.count()) await tourCard.getByTestId('tour-next').click()
}

const visible = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true })

async function expectInvitationsWait(page: Page) {
  await expect(visible(page, 'getting-started')).toHaveCount(1)
  await expect(visible(page, 'credit-add-card')).toHaveCount(0)
  await expect(visible(page, 'savings-goal-set')).toHaveCount(0)
  await expect(visible(page, 'movements-empty-add')).toHaveCount(0)
}

/** The right edge of the total, and the divider (the lead column's right border). */
async function edges(page: Page) {
  const amount = (await page.getByTestId('home-total-amount').filter({ visible: true }).boundingBox())!
  const lead = (await page.getByTestId('home-wallet-lead').boundingBox())!
  return { amount, divider: lead.x + lead.width }
}

async function lineCount(amount: Locator) {
  return amount.evaluate((el) => {
    const size = parseFloat(getComputedStyle(el).fontSize)
    // A figure wider than its box overflows without growing the box: scrollWidth shows it.
    return { lines: Math.round(el.getBoundingClientRect().height / size), size, overflows: el.scrollWidth > el.clientWidth + 1 }
  })
}

test.describe.serial('Inicio', () => {
  test.beforeAll(() => {
    email = newAuditEmail()
  })

  test('I2: Primeros pasos es la única invitación hasta que lo oculto', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signUp(page)
    userId = sql(`select id from auth.users where email = '${email}'`)
    await closeTour(page)

    // Phone: the sections are empty and say so, without a button of their own.
    await expect(visible(page, 'credit-no-cards-row')).toHaveCount(1)
    await expect(visible(page, 'savings-goal')).toHaveCount(1)
    await expect(visible(page, 'movements-empty')).toHaveCount(1)
    await expectInvitationsWait(page)

    // Desktop: the same rule in the credit column.
    await page.setViewportSize({ width: 1280, height: 900 })
    await expect(visible(page, 'credit-no-cards')).toHaveCount(1)
    await expectInvitationsWait(page)

    // Hiding the list brings each section's own button back.
    await page.getByTestId('getting-started-hide').click()
    await expect(visible(page, 'getting-started')).toHaveCount(0)
    await expect(visible(page, 'credit-add-card')).toHaveCount(1)
    await expect(visible(page, 'savings-goal-set')).toHaveCount(1)
    await expect(visible(page, 'movements-empty-add')).toHaveCount(1)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(visible(page, 'credit-add-card')).toHaveCount(1)
    await expect(visible(page, 'savings-goal-set')).toHaveCount(1)
    await expect(visible(page, 'movements-empty-add')).toHaveCount(1)
    expect(errors).toEqual([])
  })

  test('I3: el total de escritorio cabe antes del divisor', async ({ page }) => {
    test.setTimeout(120_000)
    expect(userId, 'I2 creates the user').not.toBe('')
    const errors = watch(page)
    // Seven digits: the total that ran past the divider at 40 px (audit, 2026-12-17).
    const accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
      values ('${userId}', (select id from institutions where name = 'Banco Popular'), 'Ahorro Inicio 103', 'savings', 'DOP', 1025449.83, 1025449.83)
      returning id`).split('\n')[0]

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/sign-in')
    await page.locator('#signin-email').fill(email)
    await page.locator('#signin-password').fill(PASSWORD)
    await page.getByTestId('signin-submit').click()
    await page.waitForURL(/dashboard/, { timeout: 20_000 })
    const tourCard = page.getByTestId('tour-card')
    if (await tourCard.isVisible().catch(() => false)) await closeTour(page)

    const amount = page.getByTestId('home-total-amount').filter({ visible: true })
    await expect(page.getByTestId('home-total-figure')).toHaveAttribute('data-total', '1025449.83')

    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(async () => {
        const { amount: box, divider } = await edges(page)
        return box.x + box.width + 16 <= divider
      }).toBe(true)
      const { lines, size, overflows } = await lineCount(amount)
      expect(lines, `one line at ${width}`).toBe(1)
      expect(overflows).toBe(false)
      expect(size).toBeGreaterThanOrEqual(28)
      expect(size).toBeLessThanOrEqual(40)
    }

    // At 1024 even 28 px is too wide for seven digits: DOP takes its own line, nothing crosses.
    await page.setViewportSize({ width: 1024, height: 800 })
    await expect.poll(async () => {
      const { amount: box, divider } = await edges(page)
      return box.x + box.width <= divider
    }).toBe(true)
    expect(await lineCount(amount)).toEqual({ lines: 2, size: 28, overflows: false })

    sql(`delete from accounts where id = '${accountId}'`)
    expect(errors).toEqual([])
  })
})
