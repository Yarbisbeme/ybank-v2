import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { auditUser, moveRow, signIn, sql, watch } from './helpers'

// Block 4B: Flat continuous ledger directly on --canvas, no redundant ReviewQueue text or
// desktop global footer, full-width mobile Segmented filter + attached clear X, neutral global
// transfers, visible URL filter chips (?tagId/?accountId), and compact mobile InboxSheet.
// Requires 01.

const SRC_ACCOUNT = 'Nómina BHD 4B'
const DST_ACCOUNT = 'Ahorro USD Popular 4B'
const THIRD_ACCOUNT = 'Popular DOP 4B'
const TAG_NAME = 'Hogar 4B'
const TRANSFER_DESC = 'Paso entre cuentas 4B'
const EXPENSE_DESC = 'Supermercado Nacional 4B'
const INCOME_DESC = 'Quincena nómina 4B'
const RECEIPT_MERCHANT = 'FARMACIA CAROL 4B'
const PAGED_ACCOUNT = 'Paginado 4B'
const PAGED_PREFIX = 'Movimiento paginado 4B'
const CAPTURE_DIR = process.env.MOVEMENTS_4B_CAPTURE_DIR

let userId = ''
let srcAccountId = ''
let dstAccountId = ''
let thirdAccountId = ''
let pagedAccountId = ''
let tagId = ''
let transferEmailId = ''
let receiptEmailId = ''
let prevTheme = 'light'
const createdTxIds: string[] = []

function todayIso(): string {
  return sql(`select public.today_rd()::text`)
}

function daysAgoIso(days: number): string {
  return sql(`select (public.today_rd() - ${days})::text`)
}

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  prevTheme = sql(`select coalesce(theme_preference, 'light') from profiles where id = '${userId}'`) || 'light'

  sql(`delete from inbound_emails where user_id = '${userId}' and dedupe_key like 'e2e-4b-%'`)
  sql(`delete from transactions where user_id = '${userId}' and description in ('${TRANSFER_DESC}', '${EXPENSE_DESC}', '${INCOME_DESC}')`)
  sql(`delete from tags where user_id = '${userId}' and name = '${TAG_NAME}'`)
  sql(`delete from transactions where user_id = '${userId}' and description like '${PAGED_PREFIX}%'`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${SRC_ACCOUNT}', '${DST_ACCOUNT}', '${THIRD_ACCOUNT}', '${PAGED_ACCOUNT}')`)

  const bank = `(select id from institutions limit 1)`
  srcAccountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active)
    values ('${userId}', ${bank}, '${SRC_ACCOUNT}', 'savings', 'DOP', 50000, 50000, true)
    returning id`).split('\n')[0]
  dstAccountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active)
    values ('${userId}', ${bank}, '${DST_ACCOUNT}', 'savings', 'USD', 500, 500, true)
    returning id`).split('\n')[0]
  thirdAccountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active)
    values ('${userId}', ${bank}, '${THIRD_ACCOUNT}', 'savings', 'DOP', 12000, 12000, true)
    returning id`).split('\n')[0]
  pagedAccountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active)
    values ('${userId}', ${bank}, '${PAGED_ACCOUNT}', 'savings', 'DOP', 20000, 20000, true)
    returning id`).split('\n')[0]

  // Seed default primary account as SRC_ACCOUNT to prove global ledger ignores it for transfer signs.
  sql(`update profiles set primary_account_id = '${srcAccountId}', theme_preference = 'light' where id = '${userId}'`)

  tagId = sql(`insert into tags (user_id, name) values ('${userId}', '${TAG_NAME}') returning id`).split('\n')[0]
  const expenseCatId = sql(`select id from categories where (user_id is null or user_id = '${userId}') and type = 'expense' limit 1`)
  const incomeCatId = sql(`select id from categories where (user_id is null or user_id = '${userId}') and type = 'income' limit 1`)

  for (let i = 1; i <= 22; i++) {
    const pid = sql(`insert into transactions (user_id, account_id, category_id, type, amount, description, date)
      values ('${userId}', '${pagedAccountId}', ${expenseCatId ? `'${expenseCatId}'` : 'null'}, 'expense', ${100 + i}, '${PAGED_PREFIX} ${i}', '${daysAgoIso(3 + (i % 3))}')
      returning id`).split('\n')[0]
    createdTxIds.push(pid)
  }

  const incId = sql(`insert into transactions (user_id, account_id, category_id, type, amount, description, date)
    values ('${userId}', '${srcAccountId}', ${incomeCatId ? `'${incomeCatId}'` : 'null'}, 'income', 65000, '${INCOME_DESC}', '${daysAgoIso(1)}')
    returning id`).split('\n')[0]
  createdTxIds.push(incId)

  const claims = JSON.stringify({ sub: userId, role: 'authenticated' })
  const transferPayload = JSON.stringify({
    type: 'transfer',
    account_id: srcAccountId,
    transfer_to_account_id: dstAccountId,
    amount: 12000,
    target_amount: 200,
    exchange_rate: 60,
    date: todayIso(),
    description: TRANSFER_DESC,
  })
  const transferId = sql(
    `select set_config('request.jwt.claims', '${claims}', true), public.save_transaction('${transferPayload}'::jsonb) as id`,
  ).split('|')[1]
  createdTxIds.push(transferId)

  const expId = sql(`insert into transactions (user_id, account_id, category_id, type, amount, description, date)
    values ('${userId}', '${srcAccountId}', ${expenseCatId ? `'${expenseCatId}'` : 'null'}, 'expense', 3450, '${EXPENSE_DESC}', '${todayIso()}')
    returning id`).split('\n')[0]
  sql(`insert into transaction_tags (transaction_id, tag_id) values ('${expId}', '${tagId}')`)
  createdTxIds.push(expId)

  receiptEmailId = sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason_code, subject, event, received_at)
    values ('${userId}', 'e2e-4b-receipt', 'e2e/e2e-4b-receipt.eml', 'needs_review', 'needs_review', 'Consumo',
      '${JSON.stringify({
        bankId: 'bhd',
        templateId: 'consumo',
        eventType: 'purchase',
        amount: '1240.00',
        currency: 'DOP',
        occurredOn: todayIso(),
        merchant: RECEIPT_MERCHANT,
      })}'::jsonb,
      now()) returning id`).split('\n')[0]

  transferEmailId = sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason_code, reason_params, subject, event, received_at)
    values ('${userId}', 'e2e-4b-transfer', 'e2e/e2e-4b-transfer.eml', 'needs_review', 'transfer_destination_unknown',
      '${JSON.stringify({
        sourceAccountId: srcAccountId,
        sourceAccountName: SRC_ACCOUNT,
        suggestedAccountId: thirdAccountId,
        suggestedAccountName: THIRD_ACCOUNT,
      })}'::jsonb,
      'Transferencia a terceros',
      '${JSON.stringify({
        bankId: 'bhd',
        eventType: 'transfer_out',
        amount: '8500.00',
        currency: 'DOP',
        occurredOn: todayIso(),
      })}'::jsonb,
      now() - interval '1 minute')
    returning id`).split('\n')[0]
}

function cleanup() {
  if (!userId) return
  sql(`update profiles set theme_preference = '${prevTheme}', primary_account_id = null where id = '${userId}'`)
  sql(`delete from inbound_emails where user_id = '${userId}' and dedupe_key like 'e2e-4b-%'`)
  for (const id of createdTxIds) {
    sql(`delete from transaction_items where transaction_id = '${id}'`)
    sql(`delete from transaction_tags where transaction_id = '${id}'`)
    sql(`delete from transactions where id = '${id}'`)
  }
  sql(`delete from tags where id = '${tagId}'`)
  sql(`delete from accounts where id in ('${srcAccountId}', '${dstAccountId}', '${thirdAccountId}', '${pagedAccountId}')`)
}

async function saveCapture(page: import('@playwright/test').Page, name: string) {
  if (!CAPTURE_DIR) return
  mkdirSync(CAPTURE_DIR, { recursive: true })
  await page.screenshot({ path: resolve(CAPTURE_DIR, name), fullPage: false })
}

test.describe.serial('Bloque 4B: Movimientos (/transactions) y Buzón', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => cleanup())

  test('desktop y móvil 390px cumplen libro plano, filtros, traspasos neutros, InboxSheet compacto y sin overflow ni errores', async ({ page }) => {
    const errors = watch(page)

    // 1. Desktop light (1440x900)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await page.goto('/transactions')
    await expect(page.getByRole('heading', { name: 'Movimientos', level: 1 })).toBeVisible()
    await expect(moveRow(page.locator('main'), EXPENSE_DESC).first()).toBeVisible()

    // No redundant ReviewQueue text nudge, no desktop global footer, no partial summary strip.
    await expect(page.getByRole('region', { name: 'Por revisar' })).toHaveCount(0)
    await expect(page.locator('footer')).toHaveCount(0)
    await expect(page.getByText(/En esta página/i)).toHaveCount(0)

    // Continuous flat ledger without rounded-panel day boxes.
    await expect(page.getByRole('region', { name: 'Listado de movimientos' }).locator('.rounded-panel')).toHaveCount(0)

    // Neutral global transfer despite preferred_account_id = srcAccountId.
    const transferRow = moveRow(page.locator('main'), TRANSFER_DESC).first()
    await expect(transferRow).toHaveAttribute('data-subtitle', 'between')
    await expect(transferRow.getByTestId('move-row-subtitle')).toContainText(SRC_ACCOUNT)
    await expect(transferRow.getByTestId('move-row-subtitle')).toContainText(DST_ACCOUNT)
    await expect(transferRow).toHaveAttribute('data-sign', 'none')

    await saveCapture(page, 'desktop-light-movements.png')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

    // 2. Scoped transfer by ?accountId shows directional direction ("Hacia ...") + visible chip.
    await page.goto(`/transactions?accountId=${srcAccountId}`)
    const scopedTransferRow = moveRow(page.locator('main'), TRANSFER_DESC).first()
    await expect(scopedTransferRow).toHaveAttribute('data-subtitle', 'to')
    await expect(scopedTransferRow.getByTestId('move-row-subtitle')).toContainText(DST_ACCOUNT)
    const filters = page.getByRole('region', { name: 'Filtros aplicados' })
    await expect(filters.locator('[data-testid="filter-chip"][data-filter="account"]')).toContainText(SRC_ACCOUNT)

    // 3. Mobile 390px light with ?tagId + open advanced filters -> full-width Segmented + attached clear X.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/transactions?tagId=${tagId}`)
    await expect(moveRow(page.locator('main'), EXPENSE_DESC).first()).toBeVisible()
    await expect(
      page.getByRole('region', { name: 'Filtros aplicados' }).locator('[data-testid="filter-chip"][data-filter="tag"]'),
    ).toContainText(TAG_NAME)

    await page.getByRole('button', { name: /^Filtros \(1\)/ }).click()
    const radiogroup = page.getByRole('radiogroup', { name: 'Filtrar por tipo de movimiento' })
    await expect(radiogroup).toBeVisible()
    // Full-width segmented filter on mobile (spans nearly full content width: 390 - 40px padding = 350px).
    const rgWidth = await radiogroup.evaluate((el) => el.getBoundingClientRect().width)
    expect(rgWidth).toBeGreaterThan(330)

    await saveCapture(page, 'mobile-390-light-movements-filtered.png')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

    // Toggle active filter clear X next to Filtros (1) cleanly resets filters.
    await page.getByRole('button', { name: 'Limpiar', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Filtros aplicados' })).toHaveCount(0)

    // Pagination arrows stay anchored at the bottom even on short page 2 (2 rows on 844px height).
    await page.goto(`/transactions?accountId=${pagedAccountId}`)
    await page.getByRole('button', { name: 'Página siguiente' }).click()
    await expect(page.getByTestId('pagination-status')).toHaveAttribute('data-page', '2')
    await expect(page.getByTestId('pagination-status')).toHaveAttribute('data-pages', '2')
    const prevPageBox = await page.getByRole('button', { name: 'Página anterior' }).boundingBox()
    expect(prevPageBox?.y).toBeGreaterThan(600)

    // The Buzón lives on Inicio only (owner 2026-12-14): open it from there.
    await page.goto('/dashboard')

    // 4. Mobile 390px light InboxSheet: compact height (no 55% dead void), --ink amount, 36x36 pager.
    await page.getByRole('button', { name: /Abrir buzón/ }).first().click()
    const sheet = page.getByRole('dialog', { name: 'Buzón' })
    await expect(sheet).toBeVisible()
    const receiptCard = sheet.locator(`[data-review-id="${receiptEmailId}"]`)
    await expect(receiptCard).toContainText(RECEIPT_MERCHANT)

    const sheetHeight = await sheet.evaluate((el) => el.getBoundingClientRect().height)
    expect(sheetHeight).toBeLessThan(720)

    const nextPager = sheet.getByRole('button', { name: 'Siguiente recibo' })
    const pagerBox = await nextPager.boundingBox()
    expect(pagerBox?.width).toBeGreaterThanOrEqual(36)
    expect(pagerBox?.height).toBeGreaterThanOrEqual(36)

    await saveCapture(page, 'mobile-390-light-inbox.png')

    // 5. Switch to dark mode in DB/DOM and check TransferDestinationCard sync + mobile 390 dark ledger.
    await nextPager.click()
    const transferCard = sheet.locator(`[data-review-id="${transferEmailId}"]`)
    await expect(transferCard.getByTestId('destination-heading')).toHaveText(`${THIRD_ACCOUNT}?`)
    await expect(transferCard.getByTestId('destination-question')).toHaveAttribute('data-mode', 'suggested')
    await expect(transferCard.getByTestId('destination-question')).toHaveAttribute('data-account', THIRD_ACCOUNT)

    // Dismissing receipt keeps Deshacer window alive across interactions.
    await sheet.getByRole('button', { name: 'Recibo anterior' }).click()
    await sheet.getByTestId('inbox-dismiss').click()
    await expect(page.getByRole('button', { name: 'Deshacer' })).toBeVisible()
    await page.getByRole('button', { name: 'Deshacer' }).click()
    await expect(receiptCard).toContainText(RECEIPT_MERCHANT)

    // Switch theme to dark and capture Inbox transfer + Mobile Movements.
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.goto('/transactions')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(page.getByRole('heading', { name: 'Movimientos', level: 1 })).toBeVisible()
    // Movimientos has no Buzón button of its own any more.
    await expect(page.getByRole('button', { name: /Abrir buzón/ })).toHaveCount(0)
    await saveCapture(page, 'mobile-390-dark-movements.png')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

    await page.goto('/dashboard')
    await page.getByRole('button', { name: /Abrir buzón/ }).first().click()
    await expect(sheet).toBeVisible()
    await sheet.getByRole('button', { name: 'Siguiente recibo' }).click()
    await expect(sheet.locator(`[data-review-id="${transferEmailId}"]`)).toBeVisible()
    await saveCapture(page, 'mobile-390-dark-inbox-transfer.png')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

    expect(errors).toEqual([])
  })

  test('cada fila lleva la seña de su tarjeta y una sola cosa debajo, sin rayas ni puntos', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await page.goto('/transactions')
    const expense = moveRow(page.locator('main'), EXPENSE_DESC).first()
    await expect(expense).toBeVisible()
    // The mark is painted like the card the movement came from.
    await expect(expense.getByTestId('move-row-mark')).toHaveAttribute('data-painted', 'true')
    // One fact under the title: the category. The card mark already says which card.
    await expect(expense).toHaveAttribute('data-subtitle', 'category')
    const subtitle = expense.getByTestId('move-row-subtitle')
    await expect(subtitle).not.toContainText(SRC_ACCOUNT)
    await expect(subtitle).not.toContainText(/[—·]/)
    expect(errors).toEqual([])
  })
})
