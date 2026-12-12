import { test, expect } from '@playwright/test'
import { auditUser, moveRow, signIn, snap, sql, watch } from './helpers'

// Track 2A (2026-12-02):
// - CommandPalette: quiet card color swatch (no mini-card bloat), short localized date, zero blue "Filtrar", ARIA combobox/listbox/option
// - ExpenseSplitSection & SplitRow: flat layout on Sheet, neutral X remove, --pending missing vs --debit excess vs --credit balanced
// - TransactionDetailView: receipt layout with date, tags, AccountMiniCard, itemized expenses + DGII third-party transfer subtransactions
// Requires 01.

const SPLIT_DESC = 'Supermercado Track2A QA'
const TRANSFER_DESC = 'Pago Tercero Track2A QA'
const TAG_NAME = 'QuincenaQA'

let userId = ''
let checkingAccountId = ''
let tagId = ''

test.describe.serial('Track 2A: Buscador, Comprobante y Desglose', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)
    sql(`delete from transactions where user_id = '${userId}' and description in ('${SPLIT_DESC}', '${TRANSFER_DESC}')`)
    sql(`delete from tags where user_id = '${userId}' and name = '${TAG_NAME}'`)

    checkingAccountId = sql(
      `select id from accounts where user_id = '${userId}' and type in ('savings', 'checking') and is_active = true order by created_at asc limit 1`,
    )
    tagId = sql(
      `insert into tags (user_id, name) values ('${userId}', '${TAG_NAME}') returning id`,
    ).split('\n')[0]

    // Insert a third-party transfer; Postgres trigger computes 0.15% DGII and creates subtransactions automatically.
    const transferCatId = sql(
      `select id from categories where name ilike '%traspaso%' or type = 'transfer' limit 1`,
    )
    sql(
      `insert into transactions (user_id, account_id, type, description, date, amount, payment_method, category_id)
       values ('${userId}', '${checkingAccountId}', 'transfer', '${TRANSFER_DESC}', current_date, 20000, 'transfer', ${transferCatId ? `'${transferCatId}'` : 'null'})`,
    )
  })

  test.afterAll(() => {
    sql(`delete from transactions where user_id = '${userId}' and description in ('${SPLIT_DESC}', '${TRANSFER_DESC}')`)
    if (tagId) {
      sql(`delete from tags where id = '${tagId}'`)
    }
    sql(`update profiles set theme_preference = 'system', language = 'es' where id = '${userId}'`)
  })

  test('ExpenseSplitSection: plano sobre Sheet, X neutro y colores honestos (--pending / --debit / --credit)', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto('/transactions')

    await page.getByRole('button', { name: /registrar movimiento/i }).first().click()
    const form = page.locator('#tx-form')
    await page.getByRole('radio', { name: 'Salida', exact: true }).click()
    await form.getByPlaceholder('0.00').first().fill('1000')

    const account = form.getByRole('combobox', { name: 'Seleccionar cuenta...' })
    await account.click()
    await account.fill('Nómina')
    await page.getByRole('option').first().click()

    await form.getByPlaceholder('Nota u observación...').fill(SPLIT_DESC)

    // Add tag so it displays in TransactionDetailView too.
    const tagInput = form.locator('#tx-tags')
    await tagInput.click()
    await tagInput.fill(TAG_NAME)
    await page.getByRole('option').filter({ hasText: TAG_NAME }).first().click()

    await form.getByRole('button', { name: 'Desglosar recibo' }).click()

    // No triple nested box with bg-surface-sunk inside the Sheet.
    await expect(form.locator('.bg-surface-sunk.rounded-panel')).toHaveCount(0)

    // 1) Missing state -> text-pending (NOT text-debit red while filling!)
    await form.getByLabel('Concepto del ítem').first().fill('Frutas y vegetales')
    const catCombo = form.getByRole('combobox', { name: 'Categoría del ítem' }).first()
    await catCombo.click()
    await catCombo.fill('Alim')
    await page.getByRole('option').first().click()
    await form.getByLabel('Importe del ítem').first().fill('600')

    const missingLabel = form.getByTestId('split-status')
    await expect(missingLabel).toHaveAttribute('data-state', 'missing')
    await expect(missingLabel).toHaveAttribute('data-remaining', '400')
    await expect(missingLabel).toHaveClass(/text-pending/)
    await expect(missingLabel).not.toHaveClass(/text-debit/)

    // Remove button uses neutral ghost icon (not danger/red).
    const removeBtn = form.getByRole('button', { name: 'Eliminar ítem' }).first()
    await expect(removeBtn).not.toHaveClass(/text-debit/)

    // 2) Over state -> text-debit (only when exceeding total)
    await form.getByRole('button', { name: 'Añadir ítem' }).click()
    await form.getByLabel('Concepto del ítem').nth(1).fill('Detergente')
    const catCombo2 = form.getByRole('combobox', { name: 'Categoría del ítem' }).nth(1)
    await catCombo2.click()
    await catCombo2.fill('Hogar')
    await page.getByRole('option').first().click()
    await form.getByLabel('Importe del ítem').nth(1).fill('500')

    const overLabel = form.getByTestId('split-status')
    await expect(overLabel).toHaveAttribute('data-state', 'over')
    await expect(overLabel).toHaveAttribute('data-remaining', '-100')
    await expect(overLabel).toHaveClass(/text-debit/)

    // 3) Balanced state -> text-credit ("Cuadra")
    await form.getByLabel('Importe del ítem').nth(1).fill('400')
    const balancedLabel = form.getByTestId('split-status')
    await expect(balancedLabel).toHaveAttribute('data-state', 'balanced')
    await expect(balancedLabel).toHaveClass(/text-credit/)

    await snap(page, '44-track2a-split-form', errors)
    await page.locator('button[type="submit"][form="tx-form"]').click()

    await expect(moveRow(page.locator('main'), SPLIT_DESC).first()).toBeVisible()
    expect(errors).toEqual([])
  })

  test('CommandPalette: seña plana de color en cuentas, fechas cortas, cero "Filtrar" azul y ARIA combobox', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)

    await page.getByRole('button', { name: /Buscar/i }).first().click()
    const combobox = page.getByRole('combobox', { name: 'Buscar en YBank' })
    await expect(combobox).toBeVisible()
    await expect(combobox).toHaveAttribute('aria-autocomplete', 'list')

    // Query to get accounts, movements, categories, tags together ("a" matches almost everything).
    await combobox.fill('a')
    const listbox = page.getByRole('listbox', { name: 'Buscar en YBank' })
    await expect(listbox).toBeVisible()
    await expect(combobox).toHaveAttribute('aria-expanded', 'true')

    const options = listbox.getByRole('option')
    expect(await options.count()).toBeGreaterThan(0)
    await expect(options.first()).toHaveAttribute('aria-selected', 'true')

    // Zero repeated blue "Filtrar" labels on category rows.
    await expect(listbox.getByText('Filtrar', { exact: true })).toHaveCount(0)

    // No raw ISO dates like 2026-12-02 inside movements section.
    const listboxText = await listbox.innerText()
    expect(listboxText).not.toMatch(/\b20\d{2}-\d{2}-\d{2}\b/)

    // ArrowDown moves aria-selected + aria-activedescendant without presence animations.
    const firstId = await combobox.getAttribute('aria-activedescendant')
    await combobox.press('ArrowDown')
    const secondId = await combobox.getAttribute('aria-activedescendant')
    if ((await options.count()) > 1) {
      expect(secondId).not.toBe(firstId)
    }

    await snap(page, '44-track2a-search-light', errors)

    // Switch to dark theme and snap CommandPalette again.
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.getByRole('button', { name: /Buscar/i }).first().click()
    const darkCombo = page.getByRole('combobox', { name: 'Buscar en YBank' })
    await darkCombo.fill('a')
    await expect(page.getByRole('listbox', { name: 'Buscar en YBank' })).toBeVisible()
    await snap(page, '44-track2a-search-dark', errors)

    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
    expect(errors).toEqual([])
  })

  test('TransactionDetailView: comprobante plano con fecha, etiquetas, mini-tarjeta y subtransacciones DGII', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto('/transactions')

    // 1) Itemized expense with tags
    await moveRow(page.locator('main'), SPLIT_DESC).first().getByTestId('move-row-title').click()
    const sheet = page.getByRole('dialog')
    await expect(sheet).toBeVisible()
    const detail = sheet.getByTestId('transaction-detail')
    await expect(detail).toHaveAttribute('data-kind', 'expense')
    await expect(detail).toHaveAttribute('data-breakdown', 'true')
    await expect(sheet.getByTestId('detail-tags')).toContainText(TAG_NAME)
    await expect(sheet.getByTestId('detail-items')).toHaveAttribute('data-count', '2')
    const fruit = sheet.getByTestId('detail-item-name').filter({ hasText: 'Frutas y vegetales' })
    await expect(fruit).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Editar movimiento' })).toBeVisible()
    // No nested card wrapper inside the detail sheet and no presence animation on rows.
    await expect(sheet.locator('.bg-surface.rounded-panel')).toHaveCount(0)
    const rowAnim = await fruit.evaluate((el) => getComputedStyle(el).animationName)
    expect(rowAnim).toBe('none')

    await snap(page, '44-track2a-detail-desktop-light', errors)

    await page.setViewportSize({ width: 390, height: 844 })
    await snap(page, '44-track2a-detail-mobile-light', errors)

    // 2) Dark mode captures on detail receipt
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await moveRow(page.locator('main'), SPLIT_DESC).first().getByTestId('move-row-title').click()
    await expect(page.getByRole('dialog').getByTestId('detail-item-name').filter({ hasText: 'Frutas y vegetales' })).toBeVisible()
    await snap(page, '44-track2a-detail-desktop-dark', errors)

    await page.setViewportSize({ width: 390, height: 844 })
    await snap(page, '44-track2a-detail-mobile-dark', errors)

    // 3) Third-party transfer with DGII automatic subtransactions
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.keyboard.press('Escape')
    await moveRow(page.locator('main'), TRANSFER_DESC).first().getByTestId('move-row-title').click()
    const transferSheet = page.getByRole('dialog')
    await expect(transferSheet.getByTestId('transaction-detail')).toHaveAttribute('data-kind', 'transferThirdParty')
    // The automatic DGII tax is a subtransaction of the transfer: the sheet lists every item the DB has.
    const items = (where: string) =>
      sql(`select count(*) from transaction_items i join transactions t on t.id = i.transaction_id
           where t.user_id = '${userId}' and t.description = '${TRANSFER_DESC}' ${where}`)
    expect(Number(items('and i.tax_rule_id is not null'))).toBeGreaterThan(0)
    await expect(transferSheet.getByTestId('detail-items')).toHaveAttribute('data-count', items(''))
    await expect(transferSheet.getByRole('button', { name: 'Editar traspaso' })).toBeVisible()
    await snap(page, '44-track2a-transfer-dgii', errors)

    expect(errors).toEqual([])
  })
})
