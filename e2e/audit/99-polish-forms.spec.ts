import { test, expect, type Page } from '@playwright/test'
import { signIn } from './helpers'

// Pulido, formularios (auditoría UI/UX, grupo 6; escenarios aprobados por el dueño el 2026-12-17):
//
//   - Lo que falta al tocar Guardar se dice bajo su campo, con el foco ahí, nunca en un aviso.
//   - Sin asterisco rojo: los pocos campos opcionales dicen «Opcional».
//   - Guardar se ve en un teléfono de 390 px sin bajar.
//   - La fecha de la cabecera lleva mayúscula solo al inicio.
//
// UI found by data-testid / id. The date's words are the requirement, so they are checked as such.
// Requires 01 (audit user).

const panel = (page: Page) => page.getByTestId('sheet-panel')

async function openNewMovement(page: Page, button: string) {
  await page.goto('/dashboard')
  await page.getByTestId(button).click()
  await expect(panel(page)).toHaveAttribute('data-motion', 'open')
}

test.describe('Pulido: formularios en el teléfono', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test.beforeEach(({ page }) => signIn(page))

  test('Guardar se ve sin bajar, también al final del formulario', async ({ page }) => {
    await openNewMovement(page, 'new-transaction-mobile')
    await expect(page.getByTestId('tx-submit')).toBeInViewport({ ratio: 1 })
    // Taller with the parts open: Guardar stays at the foot while the form scrolls under it.
    await page.getByTestId('tx-split-toggle').click()
    await expect(page.getByTestId('form-split')).toBeVisible()
    await expect(page.getByTestId('tx-submit')).toBeInViewport({ ratio: 1 })
    await page.locator('#tx-note').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('tx-submit')).toBeInViewport({ ratio: 1 })
  })

  test('al desglosar sin montos, el mensaje sale bajo las partes y no en un aviso', async ({ page }) => {
    await openNewMovement(page, 'new-transaction-mobile')
    await page.getByTestId('tx-split-toggle').click()
    await expect(page.getByTestId('form-split')).toBeVisible()
    await page.getByTestId('tx-submit').click()

    await expect(page.getByTestId('form-split-error')).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    // Nothing was sent: the sheet is still open with the form.
    await expect(panel(page)).toHaveAttribute('data-motion', 'open')
  })

  test('sin asterisco: los obligatorios lo dicen al lector y los opcionales dicen «Opcional»', async ({ page }) => {
    await openNewMovement(page, 'new-transaction-mobile')
    await expect(page.locator('#tx-account')).toHaveAttribute('aria-required', 'true')
    await expect(page.locator('label[for="tx-account"] [aria-hidden="true"]')).toHaveCount(0)
    await expect(page.getByTestId('tx-tags-optional')).toBeVisible()
    await expect(page.getByTestId('tx-note-optional')).toBeVisible()
    await expect(page.getByTestId('tx-account-optional')).toHaveCount(0)
  })
})

test.describe('Pulido: cabecera en la computadora', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('la fecha lleva mayúscula solo al inicio', async ({ page }) => {
    await signIn(page)
    await page.goto('/dashboard')
    const date = page.getByTestId('header-date')
    await expect(date).toBeVisible()
    // «Jueves, 17 de diciembre»: the first letter up, «de» and the month down.
    await expect(date).toHaveText(/^\p{Lu}\p{Ll}+, \d{1,2} de \p{Ll}+$/u)
  })
})
