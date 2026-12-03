import { test, expect } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Track 3A (2026-12-03):
// - T3.1: Single-layer inline delete confirmation inside TransactionForm & ArchivedAccounts (zero Sheet over Sheet)
// - T3.2: Zero red/destructive styling on "Cerrar sesión" (Sidebar, MobileNavDrawer, PreferencesSection)
// - T3.3: Secondary links ("Ver todo", "Anotar", "Desglosar recibo", "Editar", passive split notice) demoted
//         to ink-2; "Editar" in split rows opens #tx-form directly; mobile empty CTA stays visible.
// Requires 01.

const SPLIT_DESC = 'Supermercado Track3A QA'
const ARCHIVED_EMPTY = 'Ahorro Archivo T3A QA'
const ACTIVE_EMPTY = 'Billetera Vacía T3A QA'

let userId = ''
let checkingAccountId = ''
let archivedAccountId = ''
let emptyActiveAccountId = ''

test.describe.serial('Track 3A: Una sola capa, Cero rojo benigno y Jerarquía', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)
    sql(`delete from transactions where user_id = '${userId}' and description = '${SPLIT_DESC}'`)
    sql(`delete from accounts where user_id = '${userId}' and name = '${ARCHIVED_EMPTY}'`)

    checkingAccountId = sql(
      `select id from accounts where user_id = '${userId}' and type in ('savings', 'checking') and is_active = true order by created_at asc limit 1`,
    )

    const splitTxId = sql(
      `insert into transactions (user_id, account_id, type, description, date, amount, payment_method)
       values ('${userId}', '${checkingAccountId}', 'expense', '${SPLIT_DESC}', current_date, 2400, 'card')
       returning id`,
    ).split('\n')[0]

    const catId = sql(`select id from categories where type = 'expense' order by name asc limit 1`)
    sql(
      `insert into transaction_items (transaction_id, name, unit_price, quantity, category_id)
       values
         ('${splitTxId}', 'Frutas T3A', 1400, 1, ${catId ? `'${catId}'` : 'null'}),
         ('${splitTxId}', 'Hogar T3A', 1000, 1, ${catId ? `'${catId}'` : 'null'})`,
    )

    archivedAccountId = sql(
      `insert into accounts (user_id, name, type, currency, current_balance, initial_balance, is_active)
       values ('${userId}', '${ARCHIVED_EMPTY}', 'savings', 'DOP', 0, 0, false)
       returning id`,
    ).split('\n')[0]

    emptyActiveAccountId = sql(
      `insert into accounts (user_id, name, type, currency, current_balance, initial_balance, is_active)
       values ('${userId}', '${ACTIVE_EMPTY}', 'cash', 'DOP', 0, 0, true)
       returning id`,
    ).split('\n')[0]
  })

  test.afterAll(() => {
    sql(`delete from transactions where user_id = '${userId}' and description = '${SPLIT_DESC}'`)
    if (archivedAccountId) {
      sql(`delete from accounts where id = '${archivedAccountId}'`)
    }
    if (emptyActiveAccountId) {
      sql(`delete from accounts where id = '${emptyActiveAccountId}'`)
    }
    sql(`update profiles set theme_preference = 'light', language = 'es' where id = '${userId}'`)
  })

  test('T3.1 + T3.3: confirmación inline en movimiento sin doble Sheet, Editar directo y desglose editable', async ({
    page,
  }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto('/transactions')

    // T3.3: Expand split row, "Editar" is ink-2 (not text-action) and opens #tx-form directly.
    await expect(page.getByText(SPLIT_DESC).first()).toBeVisible()
    const splitRowContainer = page.locator('div').filter({ has: page.getByText(SPLIT_DESC, { exact: true }) }).filter({ has: page.locator('button[aria-expanded]') }).last()
    await splitRowContainer.locator('button[aria-expanded]').click()
    const editBtn = page.getByRole('button', { name: /^Editar$/i }).first()
    await expect(editBtn).toBeVisible()
    await expect(editBtn).not.toHaveClass(/text-action/)
    await editBtn.click()

    // Direct entry into #tx-form with editable ExpenseSplitSection intact.
    await expect(page.getByRole('dialog')).toHaveCount(1)
    const form = page.locator('#tx-form')
    await expect(form).toBeVisible()
    await expect(form.getByText('Las categorías se asignan por ítem abajo')).toBeVisible()
    const passiveNotice = form.getByText('Las categorías se asignan por ítem abajo')
    await expect(passiveNotice).not.toHaveClass(/text-action/)
    await expect(passiveNotice).not.toHaveClass(/bg-action-wash/)
    await expect(form.getByRole('button', { name: /Añadir ítem/i })).toBeVisible()
    const splitToggle = form.getByRole('button', { name: /Cerrar desglose/i })
    await expect(splitToggle).not.toHaveClass(/text-action/)

    // T3.1: Inline delete confirmation keeps dialog count at 1 and lets Cancel restore the Save footer.
    await form.getByRole('button', { name: /Eliminar movimiento/i }).click()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    const confirmGroup = page.getByRole('group', { name: /Eliminar movimiento/i })
    await expect(confirmGroup).toBeVisible()
    await expect(confirmGroup.getByRole('button', { name: 'Cancelar' })).toBeVisible()
    await expect(confirmGroup.getByRole('button', { name: /^Eliminar$/ })).toBeVisible()
    await snap(page, '113-tx-inline-confirm-desktop', errors)

    await confirmGroup.getByRole('button', { name: 'Cancelar' }).click()
    await expect(confirmGroup).toHaveCount(0)
    await expect(form.getByRole('button', { name: 'Guardar cambios' })).toBeVisible()

    // Mobile 390 px capture of inline delete confirmation.
    await page.setViewportSize({ width: 390, height: 844 })
    await form.getByRole('button', { name: /Eliminar movimiento/i }).click()
    await expect(confirmGroup).toBeVisible()
    await snap(page, '114-tx-inline-confirm-mobile', errors)
    await confirmGroup.getByRole('button', { name: 'Cancelar' }).click()

    // Dark theme capture on desktop.
    await page.setViewportSize({ width: 1280, height: 800 })
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    const darkSplitRow = page
      .locator('div')
      .filter({ has: page.getByText(SPLIT_DESC, { exact: true }) })
      .filter({ has: page.locator('button[aria-expanded]') })
      .last()
    await darkSplitRow.locator('button[aria-expanded]').click()
    await page.getByRole('button', { name: /^Editar$/i }).first().click()
    await page.locator('#tx-form').getByRole('button', { name: /Eliminar movimiento/i }).click()
    await expect(page.getByRole('group', { name: /Eliminar movimiento/i })).toBeVisible()
    await snap(page, '115-tx-inline-confirm-dark', errors)

    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
    expect(errors).toEqual([])
  })

  test('T3.1 + T3.2 + T3.3: confirmación inline en Cuentas archivadas, Cerrar sesión sin rojo, Ver todo neutro y vacío móvil', async ({
    page,
  }) => {
    const errors = watch(page)
    await signIn(page)

    // T3.2 Desktop Sidebar & T3.3 Inicio "Ver todo"
    const seeAll = page.getByRole('link', { name: 'Ver todo' })
    await expect(seeAll).toBeVisible()
    await expect(seeAll).not.toHaveClass(/text-action/)

    const sidebarSignOut = page.locator('aside').getByRole('button', { name: /Cerrar sesión/i })
    await expect(sidebarSignOut).toBeVisible()
    await expect(sidebarSignOut).not.toHaveClass(/text-debit/)

    // T3.1 Cuentas archivadas: inline confirmation (still 1 dialog)
    await page.goto('/accounts')
    await page.getByRole('button', { name: /cuentas? archivadas?/i }).click()
    const archSheet = page.getByRole('dialog', { name: 'Cuentas archivadas' })
    await expect(archSheet).toBeVisible()
    await archSheet.locator(`[data-archived-account="${archivedAccountId}"]`).click()
    await archSheet.getByRole('button', { name: 'Eliminar' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    const archConfirm = archSheet.getByRole('group', { name: `¿Eliminar ${ARCHIVED_EMPTY}?` })
    await expect(archConfirm).toBeVisible()
    await snap(page, '116-archived-inline-confirm', errors)
    await archConfirm.getByRole('button', { name: 'Cancelar' }).click()
    await expect(archConfirm).toHaveCount(0)
    await archSheet.getByRole('button', { name: 'Cerrar' }).click()

    // T3.2 Ajustes -> Perfil: "Cerrar sesión" not red
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Perfil' }).click()
    const profileSignOut = page.getByRole('tabpanel').getByRole('button', { name: /Cerrar sesión/i })
    await expect(profileSignOut).toBeVisible()
    await expect(profileSignOut).not.toHaveClass(/text-debit/)
    await expect(profileSignOut).not.toHaveClass(/bg-debit/)

    // T3.2 Tablet/Mobile drawer sign-out control is not red (ghost / ink-2)
    await page.setViewportSize({ width: 768, height: 900 })
    await page.goto('/transactions')
    const menuBtn = page.getByRole('button', { name: /menú/i }).first()
    if (await menuBtn.isVisible().catch(() => false)) {
      await menuBtn.click()
      const drawerSignOut = page.getByRole('dialog').getByRole('button', { name: /Cerrar sesión/i })
      await expect(drawerSignOut).not.toHaveClass(/bg-debit/)
      await expect(drawerSignOut).not.toHaveClass(/text-debit/)
      await page.keyboard.press('Escape')
    }

    // T3.3 Mobile 390 px: empty-state CTA stays visible on mobile (no hidden md:inline-flex)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/transactions?accountId=${emptyActiveAccountId}`)
    const addMovementEmpty = page.getByRole('button', { name: 'Registrar movimiento' }).last()
    await expect(addMovementEmpty).toBeVisible()

    expect(errors).toEqual([])
  })
})
