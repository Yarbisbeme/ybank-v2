import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// A busy button used to show a wave fixed at 65 %: progress nobody had measured. Now the liquid sways
// at the same height while it works (owner-approved 2026-12-02; its shape: src/lib/card-liquid.test.ts).
// And the tabs, tapped many times a day, lost their wave.
//
//   Escenario: guardo y tarda → "Guardando...", el líquido se mece y nada aparenta avance; luego se guarda una vez
//   Escenario: con "reducir movimiento" → solo las palabras
//   Escenario: cambio de pestaña → ninguna ola
// Requires 01.

const NAME = 'Boton ocupado QA'
let userId = ''
const saved = () => Number(sql(`select count(*) from transactions where user_id = '${userId}' and description = '${NAME}'`))

/** Holds every server action until released, like a slow connection. */
async function slowActions(page: Page) {
  let release = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/*', async (route) => {
    if (route.request().method() === 'POST' && route.request().headers()['next-action']) await gate
    await route.fallback()
  })
  return release
}

async function fillMovement(page: Page) {
  await page.goto('/transactions')
  await page.getByRole('button', { name: /registrar movimiento/i }).first().click()
  const form = page.locator('#tx-form')
  await page.getByRole('radio', { name: 'Entrada', exact: true }).click()
  await form.locator('#tx-amount').first().fill('10')
  const account = form.getByRole('combobox', { name: 'Seleccionar cuenta...' })
  await account.click()
  await account.fill('Efectivo')
  await page.getByRole('option').filter({ hasText: 'Efectivo' }).first().click()
  await form.locator('#tx-note').fill(NAME)
  return page.locator('button[type="submit"][form="tx-form"]')
}

test.describe.serial('El botón que guarda no inventa progreso', () => {
  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    sql(`delete from transactions where user_id = '${userId}' and description = '${NAME}'`)
  })
  test.afterAll(() => {
    sql(`delete from transactions where user_id = '${userId}' and description = '${NAME}'`)
  })

  test('mientras guarda se mece, sin aparentar avance, y guarda una sola vez', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const submit = await fillMovement(page)
    const release = await slowActions(page)
    await submit.click()

    await expect(submit).toHaveAttribute('data-state', 'saving')
    await expect(submit).toHaveAttribute('aria-busy', 'true')
    await expect(submit).toBeDisabled()
    const liquid = submit.locator('.y2-busy-liquid')
    const shape = () => liquid.evaluate((el) => el.style.clipPath)
    await expect.poll(shape).toMatch(/^path\(/)
    const before = await shape()
    await expect.poll(shape).not.toBe(before)
    await expect(submit.getByRole('progressbar')).toHaveCount(0)
    await snap(page, '42-busy', errors)

    release()
    await expect(page.locator('#tx-form')).toHaveCount(0)
    await expect.poll(saved).toBe(1)
    expect(errors).toEqual([])
  })

  test('con "reducir movimiento" solo lo dicen las palabras', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await signIn(page)
    const submit = await fillMovement(page)
    const release = await slowActions(page)
    await submit.click()
    await expect(submit).toHaveAttribute('data-state', 'saving')
    await expect(submit.locator('.y2-busy-liquid')).toHaveCount(0)
    release()
    await expect.poll(saved).toBe(2)
  })

  test('cambiar de pestaña no hace ninguna ola', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    await page.getByRole('button', { name: /^Filtros/ }).click()
    const tabs = page.getByRole('radiogroup').first()
    await tabs.getByRole('radio', { name: 'Gastos' }).click()
    const moving = await tabs.evaluate((el) =>
      el.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition)).length,
    )
    expect(moving).toBe(0)
    await expect(tabs.getByRole('radio', { name: 'Gastos' })).toBeChecked()
  })
})
