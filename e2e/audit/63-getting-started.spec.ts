import { test, expect, type Locator, type Page } from '@playwright/test'
import { newAuditEmail, snap, sql, watch } from './helpers'

// "Primeros pasos" and the short tour (owner approved 2026-12-08, maqueta guia-primeros-pasos).
//
//   Escenario: soy nuevo → la guía tiene 3 paradas en Inicio y termina en mis primeros pasos
//   Escenario: "Muéstrame" me lleva al control exacto (Correos del banco: mi dirección)
//   Escenario: agregar cuentas ofrece importarlas con un Excel
//   Escenario: un paso se marca solo cuando lo hago (no al tocarlo)
//   Escenario: oculto la lista → "Deshacer" la trae; "Ver la guía" en Ajustes también
//
// Its own new user, so the five steps start undone whatever earlier specs did.

async function signUp(page: Page, email: string) {
  await page.goto('/sign-up')
  await page.getByLabel(/Nombre completo/).fill('Ana Primeros')
  await page.getByLabel(/Correo electrónico/).fill(email)
  await page.getByLabel(/Contraseña/).fill('audit-pass-123')
  await page.locator('form button[type="submit"]').first().click()
  await page.waitForURL(/onboarding|dashboard/, { timeout: 20_000 })
  await page.locator('select').first().selectOption({ label: 'Banco Popular' })
  await page.getByPlaceholder('Ej. Nómina').fill('Nómina')
  await page.getByRole('button', { name: /guardar cuenta/i }).click()
  await page.getByRole('button', { name: /entrar a ybank/i }).click()
  await page.waitForURL(/dashboard/, { timeout: 30_000 })
}

/** The spotlight drawn around the step's target covers the whole of it. */
async function expectSpotlightOn(page: Page, target: Locator) {
  const spotlight = page.locator('div[aria-hidden="true"].fixed.pointer-events-none.rounded-panel')
  await expect(spotlight).toHaveCSS('opacity', '1')
  await expect
    .poll(async () => {
      const [s, t] = [await spotlight.boundingBox(), await target.boundingBox()]
      if (!s || !t) return false
      return s.x <= t.x + 1 && s.y <= t.y + 1 && s.x + s.width >= t.x + t.width - 1 && s.y + s.height >= t.y + t.height - 1
    })
    .toBe(true)
}

const step = (page: Page, id: string) => page.locator(`[data-testid="getting-started-step"][data-step="${id}"]`)

test('primeros pasos: guía corta, Muéstrame, se marcan solos y se pueden ocultar', async ({ page }) => {
  test.setTimeout(120_000)
  const errors = watch(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  const email = newAuditEmail()
  await signUp(page, email)
  const list = page.getByTestId('getting-started')

  await test.step('la guía: 3 paradas en Inicio, la última en mis primeros pasos', async () => {
    await expect(page.getByRole('dialog', { name: 'Tu cifra' }).getByText('Paso 1 de 3')).toBeVisible({ timeout: 15_000 })
    await page.getByRole('dialog').getByRole('button', { name: 'Siguiente' }).click()
    await expect(page.getByRole('dialog', { name: 'Tus tarjetas' })).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Siguiente' }).click()
    const last = page.getByRole('dialog', { name: 'Tus primeros pasos' })
    await expect(last.getByText('Paso 3 de 3')).toBeVisible()
    await expectSpotlightOn(page, list)
    await expect(page).toHaveURL(/\/dashboard/)
    await snap(page, '130-tour-first-steps', errors)
    await last.getByRole('button', { name: 'Empezar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  await test.step('nada hecho: 0 de 5, el siguiente es agregar cuentas', async () => {
    await expect(page.getByTestId('getting-started-count')).toHaveText('0 de 5')
    await expect(step(page, 'accounts')).toContainText('Empezar')
    await expect(page.locator('[data-testid="getting-started-step"][data-done="true"]')).toHaveCount(0)
    await snap(page, '131-first-steps-desktop', errors)
  })

  await test.step('Muéstrame en correos: abre la pestaña y resalta mi dirección', async () => {
    await step(page, 'emails').click()
    await expect(page).toHaveURL(/\/settings\?tab=emails/)
    const card = page.getByRole('dialog', { name: 'Tu dirección de YBank' })
    await expect(card).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Correos del banco' })).toHaveAttribute('aria-selected', 'true')
    await expectSpotlightOn(page, page.locator('[data-tour="bank-email-address"]'))
    await snap(page, '132-focus-bank-email', errors)
    await card.getByRole('button', { name: 'Entendido' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  await test.step('agregar cuentas: foco en "Nueva tarjeta" y la otra vía, con un Excel', async () => {
    await page.goto('/dashboard')
    await step(page, 'accounts').click()
    await expect(page).toHaveURL(/\/accounts/)
    const card = page.getByRole('dialog', { name: 'Agrega tus cuentas y tarjetas' })
    await expect(card).toBeVisible()
    await expectSpotlightOn(page, page.getByTestId('accounts-new'))
    await card.getByTestId('tour-secondary').click()
    await expect(page).toHaveURL(/\/settings\?tab=import/)
    await expect(page.getByRole('dialog', { name: 'Importa varias cuentas a la vez' })).toBeVisible()
    await expectSpotlightOn(page, page.locator('[data-tour="import-accounts-template"]'))
    await page.keyboard.press('Escape')
  })

  await test.step('un paso se marca cuando lo hago, no al tocarlo', async () => {
    const userId = sql(`select id from auth.users where email = '${email}'`)
    const accountId = sql(`select primary_account_id from profiles where id = '${userId}'`)
    sql(
      `insert into transactions (user_id, account_id, type, amount, description, date) values ('${userId}', '${accountId}', 'expense', 150, 'Café', current_date)`,
    )
    await page.goto('/dashboard')
    await expect(step(page, 'move')).toHaveAttribute('data-done', 'true')
    await expect(step(page, 'move')).toContainText('Hecho')
    await expect(page.getByTestId('getting-started-count')).toHaveText('1 de 5')
    // Touching an undone step does not tick it.
    await expect(step(page, 'emails')).toHaveAttribute('data-done', 'false')
  })

  await test.step('ocultar → Deshacer la trae; oculta sigue así al volver; "Ver la guía" la trae', async () => {
    await list.getByRole('button', { name: 'Ocultar' }).click()
    await expect(list).toHaveCount(0)
    await page.getByRole('button', { name: 'Deshacer' }).click()
    await expect(list).toBeVisible()

    await list.getByRole('button', { name: 'Ocultar' }).click()
    await expect(list).toHaveCount(0)
    await page.reload()
    await expect(page.locator('[data-tour="hero-balance"]').first()).toBeVisible()
    await expect(list).toHaveCount(0)

    await page.goto('/settings?tab=profile')
    await page.getByRole('button', { name: 'Ver guía rápida' }).click()
    await expect(page).toHaveURL(/\/dashboard/)
    await expect(page.getByRole('dialog', { name: 'Tu cifra' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(list).toBeVisible()
  })

  await test.step('capturas: 390 px y oscuro', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await list.scrollIntoViewIfNeeded()
    await expect(page.locator('body')).not.toHaveCSS('overflow-x', 'scroll')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await snap(page, '133-first-steps-mobile', errors)
    await page.setViewportSize({ width: 1440, height: 900 })
    const userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await list.scrollIntoViewIfNeeded()
    await snap(page, '134-first-steps-dark', errors)
  })

  expect(errors).toEqual([])
})
