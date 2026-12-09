import { test, expect, type Page } from '@playwright/test'
import { newAuditEmail, sql, watch } from './helpers'

// "Primeros pasos" ticks itself while the person is looking (owner QA 2026-12-09: doing the step
// in the app did not light its check; only a reload or a hand mark did).
//
//   Escenario: registro un movimiento desde Inicio → «Registra un movimiento» queda hecho, sin recargar
//   Escenario: me llega un correo del banco con Inicio abierto → «Reenvía tus correos» queda hecho

async function signUp(page: Page, email: string) {
  await page.goto('/sign-up')
  await page.locator('#signup-name').fill('Ana Viva')
  await page.locator('#signup-email').fill(email)
  await page.locator('#signup-password').fill('audit-pass-123')
  await page.getByTestId('signup-submit').click()
  await page.waitForURL(/onboarding|dashboard/, { timeout: 20_000 })
  await page.locator('#institution').selectOption({ label: 'Banco Popular' })
  await page.locator('#accountName').fill('Nómina')
  await page.getByTestId('onboarding-account-save').click()
  await page.getByTestId('onboarding-enter').click()
  await page.waitForURL(/dashboard/, { timeout: 30_000 })
}

const step = (page: Page, id: string) => page.locator(`[data-testid="getting-started-step"][data-step="${id}"]`)

test('primeros pasos se marcan solos sin recargar: un movimiento desde Inicio y un correo que llega',async ({ page }) => {
  test.setTimeout(120_000)
  const errors = watch(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  const email = newAuditEmail()
  await signUp(page, email)

  // The short tour opens for a new person; close it through its own button.
  const tourCard = page.getByTestId('tour-card')
  await expect(tourCard).toBeVisible({ timeout: 15_000 })
  while (await tourCard.count()) await tourCard.getByTestId('tour-next').click()

  await expect(step(page, 'move')).toHaveAttribute('data-done', 'false')

  await page.getByTestId('new-transaction').click()
  await page.locator('#tx-amount').fill('150')
  await page.getByTestId('tx-submit').click()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  await expect
    .poll(() => sql(`select count(*) from transactions where user_id = '${userId}' and not is_balance_adjustment`))
    .toBe('1')

  // No reload, no navigation: the list follows what the person just did.
  await expect(step(page, 'move')).toHaveAttribute('data-done', 'true')
  await expect(step(page, 'move')).toHaveAttribute('data-how', 'real')

  // A bank email arrives while Inicio is open: the data-version check (on focus, or each minute)
  // sees it and «Reenvía tus correos» ticks too.
  await expect(step(page, 'emails')).toHaveAttribute('data-done', 'false')
  const dedupe = `e2e-live-${Date.now()}`
  sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, subject, received_at)
    values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', 'needs_review', 'Revisar', 'Consumo', now())`)
  // The person comes back to the tab (TanStack listens for this on window).
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect(step(page, 'emails')).toHaveAttribute('data-done', 'true')
  expect(errors).toEqual([])
})
