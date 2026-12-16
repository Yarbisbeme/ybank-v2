import { test, expect, type Page } from '@playwright/test'
import { auditUser, moveRow, signIn, sql } from './helpers'

// Cuentas: la lista de movimientos está en su sitio desde que se ve. Antes bajaba dos veces mientras
// cargaba, y un toque en ese momento no abría nada (fallo de la 90 en CI, 2026-12-16).
//
//   Escenario: los movimientos llegan antes que el perfil y las archivadas → la lista no se mueve
//   Escenario: lo mismo en el teléfono
//   Escenario: sin cuentas archivadas → tampoco
//
// UI found by data-testid only.

const ACTIVE = 'Quieta QA'
const ARCHIVED = 'Quieta archivada QA'
let userId = ''
let accountId = ''

const rowTop = async (page: Page) => (await moveRow(page.locator('main'), 'Movimiento quieto QA').first().boundingBox())!.y

function clear() {
  sql(`delete from transactions where user_id = '${userId}' and description = 'Movimiento quieto QA'`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${ACTIVE}', '${ARCHIVED}')`)
}

test.describe.serial('Cuentas no mueve la lista al cargar', () => {
  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    clear()
    accountId = sql(`insert into accounts (user_id, name, type, currency, initial_balance, current_balance)
      values ('${userId}', '${ACTIVE}', 'savings', 'DOP', 1000, 1000) returning id`)
    sql(`insert into transactions (user_id, account_id, date, type, amount, description)
      values ('${userId}', '${accountId}', public.today_rd(), 'expense', 100, 'Movimiento quieto QA')`)
  })
  test.afterAll(clear)

  for (const { archived, width, name } of [
    { archived: true, width: 1440, name: 'con cuentas archivadas' },
    { archived: true, width: 390, name: 'con cuentas archivadas, en el teléfono' },
    { archived: false, width: 1440, name: 'cuando las archivadas responden vacío' },
  ]) {
    test(name, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      if (archived) {
        sql(`delete from accounts where user_id = '${userId}' and name = '${ARCHIVED}'`)
        sql(`insert into accounts (user_id, name, type, currency, initial_balance, current_balance, is_active)
          values ('${userId}', '${ARCHIVED}', 'savings', 'DOP', 0, 0, false)`)
      }
      // Both late answers wait until the list has been seen and measured.
      let release = () => {}
      const held = new Promise<void>((resolve) => { release = resolve })
      await signIn(page)
      await page.route('**/rest/v1/profiles?*', async (route) => { await held; await route.continue() })
      await page.route('**/rest/v1/accounts?*is_active=eq.false*', async (route) => {
        await held
        if (archived) await route.continue()
        else await route.fulfill({ json: [] })
      })
      // Nothing kept from an earlier visit: the page loads from zero.
      await page.evaluate(async () => {
        for (const db of await indexedDB.databases()) if (db.name) indexedDB.deleteDatabase(db.name)
      })
      await page.goto(`/accounts?accountId=${accountId}`)
      await expect(page.getByTestId('accounts-stage-loading')).toBeVisible()
      await expect(moveRow(page.locator('main'), 'Movimiento quieto QA').first()).toBeVisible()
      const before = await rowTop(page)

      const answered = page.waitForResponse((r) => r.url().includes('is_active=eq.false'))
      release()
      await answered
      await expect(page.getByTestId('accounts-stage-loading')).toHaveCount(0)
      if (archived) await expect(page.getByTestId('archived-accounts-open')).toBeVisible()
      expect(await rowTop(page)).toBeCloseTo(before, 0)

      await moveRow(page.locator('main'), 'Movimiento quieto QA').first().click()
      await expect(page.getByTestId('transaction-detail')).toBeVisible()
    })
  }
})
