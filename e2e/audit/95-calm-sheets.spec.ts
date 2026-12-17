import { test, expect, type Page } from '@playwright/test'
import { signIn } from './helpers'

// Calma (auditoría UI/UX, grupo 4; escenarios aprobados por el dueño el 2026-12-17):
//
//   M2   Las hojas suben al abrirse y bajan al cerrarse. En el teléfono siguen al dedo desde el
//        asa o el título: soltada abajo se cierra, soltada antes vuelve a su sitio.
//        En la computadora el título no se arrastra.
//
// UI found by data-testid only. Requires 01 (audit user).

const panel = (page: Page) => page.getByTestId('sheet-panel')

/** Presses the sheet's grip and moves the pointer down by `dy` px in small steps, then lets go. */
async function dragGrip(page: Page, dy: number) {
  const box = (await page.getByTestId('sheet-grip').boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + 8
  await page.mouse.move(x, y)
  await page.mouse.down()
  const steps = 12
  for (let i = 1; i <= steps; i++) await page.mouse.move(x, y + (dy * i) / steps)
  await page.mouse.up()
}

async function openNewMovement(page: Page, button: string) {
  await page.goto('/dashboard')
  await page.getByTestId(button).click()
  // Settled: it rose to its place.
  await expect(panel(page)).toHaveAttribute('data-motion', 'open')
}

test.describe('Calma: hojas en el teléfono', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test.beforeEach(({ page }) => signIn(page))

  test('soltada antes de tiempo, la hoja vuelve a su sitio y sigue abierta', async ({ page }) => {
    await openNewMovement(page, 'new-transaction-mobile')
    await dragGrip(page, 40)
    await expect(panel(page)).toHaveAttribute('data-motion', 'open')
    await expect.poll(() => panel(page).evaluate((el) => el.style.transform)).toBe('')
  })

  test('arrastrada hacia abajo y soltada abajo, la hoja se cierra', async ({ page }) => {
    await openNewMovement(page, 'new-transaction-mobile')
    const height = (await panel(page).boundingBox())!.height
    await dragGrip(page, Math.round(height * 0.6))
    await expect(panel(page)).toHaveCount(0)
  })

  test('cerrada con Escape, la hoja se va y la página vuelve a responder', async ({ page }) => {
    await openNewMovement(page, 'new-transaction-mobile')
    await page.keyboard.press('Escape')
    await expect(panel(page)).toHaveCount(0)
    await page.getByTestId('new-transaction-mobile').click()
    await expect(panel(page)).toHaveAttribute('data-motion', 'open')
  })
})

test.describe('Calma: hojas en la computadora', () => {
  test.beforeEach(({ page }) => signIn(page))

  test('el título no se arrastra: la hoja sigue en su sitio', async ({ page }) => {
    await openNewMovement(page, 'new-transaction')
    await dragGrip(page, 300)
    await expect(panel(page)).toHaveAttribute('data-motion', 'open')
    expect(await panel(page).evaluate((el) => el.style.transform)).toBe('')
  })
})
