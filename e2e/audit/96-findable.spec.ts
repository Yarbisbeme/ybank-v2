import { test, expect, type Page } from '@playwright/test'
import { openImportChoices, signIn } from './helpers'

// Hallar las cosas (auditoría UI/UX, grupo 5; escenarios aprobados por el dueño el 2026-12-17):
//
//   M10  Importar en Cuentas es un botón con nombre que ofrece sus dos caminos: el estado de cuenta
//        de la tarjeta activa o varias cuentas desde una hoja de cálculo. En el teléfono, la entrada
//        a los correos del banco cabe junto al título de Movimientos. Ajustes dice dónde quedaron
//        las opciones que se mudaron.
//   M14  Un solo verbo para crear: «Anotar». El formulario de movimiento dice Gasto, Ingreso y
//        Traspaso. En una pantalla táctil la tarjeta no pide pasar el cursor.
//
// UI found by data-testid only; text is checked only where the words are the requirement.
// Requires 01 (audit user, with at least one account).

const panel = (page: Page) => page.getByTestId('sheet-panel')

test.describe('Hallar las cosas: importar en Cuentas', () => {
  test.beforeEach(({ page }) => signIn(page))

  test('Importar ofrece dos caminos, cada uno con su nombre', async ({ page }) => {
    await page.goto('/accounts')
    await openImportChoices(page)
    const choices = page.getByTestId('accounts-import-choices')
    await expect(choices.getByRole('button')).toHaveCount(2)
    await expect(page.getByTestId('accounts-import-statement')).toBeVisible()
    await expect(page.getByTestId('accounts-import-sheet')).toBeVisible()
  })

  test('el estado de cuenta abre el selector de archivos y la hoja se va', async ({ page }) => {
    await page.goto('/accounts')
    await openImportChoices(page)
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByTestId('accounts-import-statement').click(),
    ])
    await chooser.setFiles([])
    await expect(panel(page)).toHaveCount(0)
    await expect(page).toHaveURL(/\/accounts(\?.*)?$/)
  })

  test('la hoja de cálculo lleva a Importar cuentas', async ({ page }) => {
    await page.goto('/accounts')
    await openImportChoices(page)
    await page.getByTestId('accounts-import-sheet').click()
    await expect(page).toHaveURL(/\/accounts\/import-accounts$/)
  })
})

test.describe('Hallar las cosas: correos del banco en el teléfono', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test.beforeEach(({ page }) => signIn(page))

  test('la entrada cabe en la pantalla, dice su nombre completo y lleva a sus correos', async ({ page }) => {
    await page.goto('/transactions')
    const entry = page.getByTestId('bank-emails-entry')
    await expect(entry).toBeVisible()
    const box = (await entry.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    // A touch target, not a sliver.
    expect(box.height).toBeGreaterThanOrEqual(40)
    await expect(entry).toHaveAccessibleName(/correos/i)
    await entry.click()
    await expect(page).toHaveURL(/\/transactions\/emails$/)
  })
})

test.describe('Hallar las cosas: Ajustes dice dónde quedó cada cosa', () => {
  test.beforeEach(({ page }) => signIn(page))

  test('Correos del banco lleva a Movimientos', async ({ page }) => {
    await page.goto('/settings?tab=profile')
    await expect(page.getByTestId('settings-elsewhere')).toBeVisible()
    await page.getByTestId('settings-elsewhere-emails').click()
    await expect(page).toHaveURL(/\/transactions\/emails$/)
  })

  test('Importar cuentas lleva a Cuentas', async ({ page }) => {
    await page.goto('/settings?tab=profile')
    await page.getByTestId('settings-elsewhere-import').click()
    await expect(page).toHaveURL(/\/accounts\/import-accounts$/)
  })
})

test.describe('Hallar las cosas: un solo vocabulario', () => {
  test.beforeEach(({ page }) => signIn(page))

  test('el formulario dice Gasto, Ingreso y Traspaso', async ({ page }) => {
    await page.goto('/dashboard')
    await page.getByTestId('new-transaction').click()
    await expect(panel(page)).toHaveAttribute('data-motion', 'open')
    await expect(page.getByTestId('tx-type-expense')).toHaveAccessibleName('Gasto')
    await expect(page.getByTestId('tx-type-income')).toHaveAccessibleName('Ingreso')
    await expect(page.getByTestId('tx-type-transfer')).toHaveAccessibleName('Traspaso')
  })
})

test.describe('Hallar las cosas: la tarjeta en una pantalla táctil', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test.beforeEach(({ page }) => signIn(page))

  test('la pista de la tarjeta no pide pasar el cursor', async ({ page }) => {
    await page.goto('/accounts')
    await page.getByTestId('accounts-new').click()
    await expect(panel(page)).toHaveAttribute('data-motion', 'open')
    const hint = page.getByTestId('card-stage-hint')
    await expect(hint).toBeVisible()
    await expect(hint).not.toContainText(/cursor/i)
  })
})
