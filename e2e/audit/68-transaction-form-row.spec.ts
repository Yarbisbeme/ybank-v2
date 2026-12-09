import { test, expect, type Locator } from '@playwright/test'
import { signIn } from './helpers'

// Movement form on desktop (escenarios formulario-por-tipo, "Cuenta y Categoría alineadas"):
// «Desglosar recibo» sits in the label row of «Categoría» and made it 8 px taller, so the category
// field started lower than «Cuenta». Both fields must start at the same height. Requires 01.

test.use({ viewport: { width: 1440, height: 1000 } })

const top = async (field: Locator) => Math.round((await field.boundingBox())!.y)

test('en escritorio, «Cuenta» y «Categoría» empiezan a la misma altura (Salida y Entrada)', async ({ page }) => {
  await signIn(page)
  await page.getByRole('button', { name: 'Registrar movimiento' }).filter({ visible: true }).first().click()
  const form = page.getByRole('dialog')
  const account = form.locator('#tx-account')
  const category = form.locator('#tx-category')
  await expect(category).toBeVisible()
  await expect(form.getByRole('button', { name: 'Desglosar recibo' })).toBeVisible()
  expect(await top(category)).toBe(await top(account))

  await form.getByRole('radio', { name: 'Entrada' }).click()
  await expect(form.getByRole('button', { name: 'Desglosar recibo' })).toHaveCount(0)
  expect(await top(category)).toBe(await top(account))
})
