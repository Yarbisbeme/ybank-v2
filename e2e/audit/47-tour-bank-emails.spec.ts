import { test, expect, type Page } from '@playwright/test'
import { signIn, snap, watch } from './helpers'

// Quick start: a 6th step points at Ajustes → "Correos del banco", so people learn their movements
// can record themselves (owner-approved 2026-12-02). It points at the tab; it does not open it.
//
//   Escenario: hago el recorrido → tras "Hazlo tuyo", el paso 6 de 6 resalta la pestaña; "Empezar" cierra
//   Escenario: en el teléfono la pestaña se llama "Correos" y queda a la vista, resaltada
//   Escenario: "Anterior" desde el paso 6 vuelve a "Hazlo tuyo"
// Requires 01.

async function reachLastStep(page: Page) {
  await page.goto('/settings')
  await page.getByRole('tab', { name: 'Perfil' }).click()
  await page.getByRole('button', { name: 'Ver guía rápida' }).click()
  for (let step = 1; step < 6; step++) {
    const card = page.getByRole('dialog')
    await expect(card.getByText(`Paso ${step} de 6`)).toBeVisible()
    await card.getByRole('button', { name: 'Siguiente' }).click()
  }
  const card = page.getByRole('dialog', { name: 'Que tus movimientos se anoten solos' })
  await expect(card.getByText('Paso 6 de 6')).toBeVisible()
  return card
}

/** The spotlight drawn around the step's target covers the whole of it. */
async function expectSpotlightOn(page: Page, target: ReturnType<Page['locator']>) {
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

test.describe.serial('Inicio rápido: el paso de Correos del banco', () => {
  test('tras "Hazlo tuyo", el paso 6 de 6 señala la pestaña sin abrirla, y "Empezar" cierra', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const card = await reachLastStep(page)
    await expect(card.getByText(/Si tu banco te avisa por correo/)).toBeVisible()
    const tab = page.getByRole('tab', { name: 'Correos del banco' })
    await expectSpotlightOn(page, tab)
    // Pointing at it, not opening it.
    await expect(tab).toHaveAttribute('aria-selected', 'false')
    await snap(page, '104-tour-bank-emails', errors)

    await card.getByRole('button', { name: 'Empezar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('"Anterior" desde el paso 6 vuelve a "Hazlo tuyo"', async ({ page }) => {
    await signIn(page)
    const card = await reachLastStep(page)
    await card.getByRole('button', { name: 'Anterior' }).click()
    await expect(page.getByRole('dialog', { name: 'Hazlo tuyo' }).getByText('Paso 5 de 6')).toBeVisible()
  })

  test('en el teléfono la pestaña "Correos" queda a la vista y resaltada', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await reachLastStep(page)
    const tab = page.getByRole('tab', { name: 'Correos' })
    await expect(tab).toBeInViewport()
    await expectSpotlightOn(page, tab)
    await snap(page, '105-tour-bank-emails-mobile', errors)
  })
})
