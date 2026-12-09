import { test, expect, type Locator } from '@playwright/test'
import { signIn } from './helpers'

// Movement form on desktop (escenarios formulario-por-tipo, "Cuenta y Categoría alineadas"):
// «Desglosar recibo» sits in the label row of «Categoría» and made it 8 px taller, so the category
// field started lower than «Cuenta». Both fields must start at the same height. Requires 01.
// UI found by data-testid / id only.

test.use({ viewport: { width: 1440, height: 1000 } })

const top = async (field: Locator) => Math.round((await field.boundingBox())!.y)

test('en escritorio, «Cuenta» y «Categoría» empiezan a la misma altura (Salida y Entrada)', async ({ page }) => {
  await signIn(page)
  await page.getByTestId('new-transaction').click()
  const account = page.locator('#tx-account')
  const category = page.locator('#tx-category')
  const split = page.getByTestId('tx-split-toggle')
  await expect(category).toBeVisible()
  await expect(split).toBeVisible()
  expect(await top(category)).toBe(await top(account))

  await page.getByTestId('tx-type').locator('[data-value="income"]').click()
  await expect(split).toHaveCount(0)
  expect(await top(category)).toBe(await top(account))
})
