import { test, expect, type Page } from '@playwright/test'
import { auditUser, moveRowById, signIn, snap, sql, watch } from './helpers'

// Salidas y navegación (auditoría UI/UX, grupo 2; escenarios aprobados el 2026-12-16):
//
//   A2  El número de "por revisar" está en Inicio, donde se abre el Buzón, no en Movimientos.
//   A7  Quitar un chip quita solo ese filtro: la búsqueda y el tipo que puse se quedan.
//   M9  La lente de la libreta de Cuentas no se lleva a Movimientos; un filtro es de su pantalla.
//
// UI found by data-testid only. Requires 01 (audit user).

const ACCOUNT = 'Salidas QA'
const TAG = 'Viaje salidas QA'
let userId = ''
let accountId = ''
let tagId = ''
let tagged = ''
let untagged = ''
let income = ''

const main = (page: Page) => page.locator('main')

function clear() {
  if (!userId) return
  const owned = `(select id from accounts where user_id = '${userId}' and name = '${ACCOUNT}')`
  sql(`delete from transaction_tags where tag_id in (select id from tags where user_id = '${userId}' and name = '${TAG}')`)
  sql(`delete from transactions where account_id in ${owned}`)
  sql(`delete from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)
  sql(`delete from tags where user_id = '${userId}' and name = '${TAG}'`)
  sql(`delete from inbound_emails where user_id = '${userId}' and dedupe_key like 'e2e-salidas-%'`)
}

test.describe.serial('Salidas y navegación', () => {
  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    sql(`update profiles set language = 'es' where id = '${userId}'`)
    clear()
    accountId = sql(`insert into accounts (user_id, name, type, currency, initial_balance, current_balance)
      values ('${userId}', '${ACCOUNT}', 'checking', 'DOP', 50000, 50000) returning id`).split('\n')[0]
    const move = (type: string, amount: number, description: string) =>
      sql(`insert into transactions (user_id, account_id, date, type, amount, description)
        values ('${userId}', '${accountId}', public.today_rd(), '${type}', ${amount}, '${description}') returning id`).split('\n')[0]
    tagged = move('expense', 1800, 'Gasolina viaje salidas QA')
    untagged = move('expense', 900, 'Gasolina diaria salidas QA')
    income = move('income', 30000, 'Sueldo salidas QA')
    tagId = sql(`insert into tags (user_id, name) values ('${userId}', '${TAG}') returning id`).split('\n')[0]
    sql(`insert into transaction_tags (transaction_id, tag_id) values ('${tagged}', '${tagId}')`)
    const dedupe = `e2e-salidas-${Date.now()}`
    sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, subject, event, received_at)
      values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', 'needs_review', 'Aviso salidas',
              '${JSON.stringify({ bankId: 'popular', templateId: 'consumo', eventType: 'purchase', amount: '250.00', currency: 'DOP', occurredOn: '2026-12-03', merchant: 'COMERCIO SALIDAS' })}'::jsonb,
              now())`)
  })
  test.afterAll(clear)

  test('A2: en el teléfono el número de por revisar está en Inicio y no en Movimientos', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await page.goto('/transactions')
    const nav = page.getByTestId('bottom-nav')
    await expect(nav.getByTestId('bottom-nav-home').getByTestId('nav-count')).toBeVisible()
    await expect(nav.getByTestId('bottom-nav-movements').getByTestId('nav-count')).toHaveCount(0)

    // Inicio opens the Buzón that the count speaks of.
    await nav.getByTestId('bottom-nav-home').click()
    await expect(page.getByTestId('inbox-trigger')).toBeVisible()
    await expect(nav.getByTestId('bottom-nav-home').getByTestId('nav-count')).toBeVisible()
    await snap(page, '92-a2-phone-home-count', errors)
    expect(errors).toEqual([])
  })

  test('A2: en escritorio el número va junto a Inicio en la barra lateral', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await page.goto('/transactions')
    await expect(page.getByTestId('sidebar-home').getByTestId('nav-count')).toBeVisible()
    await expect(page.getByTestId('sidebar-movements').getByTestId('nav-count')).toHaveCount(0)
  })

  test('A7: quitar el chip de etiqueta deja la búsqueda y el tipo que puse', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await page.goto(`/transactions?tagId=${tagId}`)
    await expect(moveRowById(main(page), tagged).first()).toBeVisible()
    await expect(moveRowById(main(page), untagged)).toHaveCount(0)

    await page.getByTestId('filter-search').fill('Gasolina')
    await page.getByTestId('filter-advanced-toggle').click()
    await page.getByTestId('filter-type-expense').click()
    await expect(page.getByTestId('filter-chip-remove-type')).toBeVisible()

    await page.getByTestId('filter-chip-remove-tag').click()

    await expect(page).not.toHaveURL(/tagId=/)
    await expect(page.getByTestId('filter-chip-remove-tag')).toHaveCount(0)
    await expect(page.getByTestId('filter-search')).toHaveValue('Gasolina')
    await expect(page.getByTestId('filter-chip-remove-type')).toBeVisible()
    // Now every expense with "Gasolina", of any tag, and still no income.
    await expect(moveRowById(main(page), untagged).first()).toBeVisible()
    await expect(moveRowById(main(page), tagged).first()).toBeVisible()
    await expect(moveRowById(main(page), income)).toHaveCount(0)
    await snap(page, '92-a7-tag-chip-removed', errors)
    expect(errors).toEqual([])
  })

  test('A7: quitar el chip de cuenta deja el tipo puesto', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await page.goto(`/transactions?accountId=${accountId}`)
    await expect(page.getByTestId('filter-chip-remove-account')).toBeVisible()
    await page.getByTestId('filter-advanced-toggle').click()
    await page.getByTestId('filter-type-income').click()
    await expect(moveRowById(main(page), income).first()).toBeVisible()

    await page.getByTestId('filter-chip-remove-account').click()

    await expect(page).not.toHaveURL(/accountId=/)
    await expect(page.getByTestId('filter-chip-remove-account')).toHaveCount(0)
    await expect(page.getByTestId('filter-chip-remove-type')).toBeVisible()
    await expect(moveRowById(main(page), untagged)).toHaveCount(0)
  })

  test('A7: al irme a Inicio y volver, Movimientos vuelve sin filtros', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await page.goto(`/transactions?tagId=${tagId}`)
    await page.getByTestId('filter-search').fill('Gasolina')
    await expect(page.getByTestId('filter-chip-remove-tag')).toBeVisible()

    await page.getByTestId('bottom-nav-home').click()
    await expect(page.getByTestId('inbox-trigger')).toBeVisible()
    await page.getByTestId('bottom-nav-movements').click()

    await expect(page.getByTestId('filter-search')).toHaveValue('')
    await expect(page.getByTestId('filter-chip')).toHaveCount(0)
  })

  test('M9: la lente "Gastos" de Cuentas no se cuela en Movimientos', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await page.goto(`/accounts?accountId=${accountId}`)
    const panel = page.getByTestId('account-panel').filter({ visible: true }).first()
    const spend = panel.getByTestId('month-ledger-row-expense')
    await spend.click()
    await expect(spend).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('accounts-movements-title')).toHaveAttribute('data-lens', 'expense')

    await page.getByTestId('sidebar-movements').click()
    await expect(page.getByTestId('filter-search')).toBeVisible()
    await expect(page.getByTestId('filter-chip')).toHaveCount(0)
    await expect(moveRowById(main(page), income).first()).toBeVisible()

    // Back on Cuentas the ledger has no lens marked.
    await page.getByTestId('sidebar-accounts').click()
    await expect(page.getByTestId('account-panel').filter({ visible: true }).first()).toBeVisible()
    await expect(page.getByTestId('accounts-movements')).toBeVisible()
    await expect(page.getByTestId('accounts-movements').getByTestId('accounts-movements-title')).toHaveCount(0)
    await snap(page, '92-m9-accounts-no-lens', errors)
    expect(errors).toEqual([])
  })
})
