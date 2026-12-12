import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Global Buzón ("InboxSheet", doc 06 §3.3): bank emails the app could not record by itself.
// Confirming records the movement through confirm_inbound_email (checked in the DB);
// dismissing offers a short Deshacer window and records nothing. Requires 01 (audit user).

const ACCOUNT = 'Debito revision QA'
let userId = ''
let accountId = ''
const ids: Record<string, string> = {}

function seedEmail(key: string, status: string, reason: string | null, subject: string, event: object | null) {
  const dedupe = `e2e-review-${key}-${Date.now()}`
  ids[key] = sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, subject, event, received_at)
    values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', '${status}', ${reason ? `'${reason}'` : 'null'}, '${subject}',
            ${event ? `'${JSON.stringify(event)}'::jsonb` : 'null'}, now())
    returning id`).split('\n')[0]
}

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from inbound_emails where user_id = '${userId}'`)
  sql(`delete from transactions where account_id in (select id from accounts where user_id = '${userId}' and name = '${ACCOUNT}')`)
  sql(`delete from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)
  accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${ACCOUNT}', 'savings', 'DOP', 10000, 10000, '7788')
    returning id`).split('\n')[0]
}

const inboxTrigger = (page: Page) => page.getByRole('button', { name: /Abrir buzón/ }).first()
const inboxSheet = (page: Page) => page.getByRole('dialog', { name: 'Buzón' })
const item = (page: Page, key: string) => inboxSheet(page).locator(`[data-review-id="${ids[key]}"]`)
const statusOf = (key: string) => sql(`select status from inbound_emails where id = '${ids[key]}'`)

test.describe.serial('Movimientos → Buzón global', () => {
  test.beforeAll(() => setup())

  test('sin pendientes no aparece el contador y el buzón está al día', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    await expect(page.getByRole('heading', { name: 'Movimientos', level: 1 })).toBeVisible()
    await expect(page.locator('[data-nav-count]')).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Por revisar' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Abrir buzón' }).click()
    await expect(inboxSheet(page)).toBeVisible()
    await expect(inboxSheet(page).getByTestId('inbox-clear')).toBeVisible()
    await expect(inboxSheet(page).locator('.animate-ymark-logro')).toHaveCount(0)
    await inboxSheet(page).getByRole('button', { name: 'Cerrar' }).click()
  })

  test('con pendientes: contador en botón de cabecera y pila + notas dentro del buzón', async ({ page }) => {
    const errors = watch(page)
    seedEmail('purchase', 'needs_review', null, 'Consumo', {
      bankId: 'popular', templateId: 'consumo', eventType: 'purchase', amount: '850.00', currency: 'DOP',
      occurredOn: '2026-11-29', accountLast4: '7788', merchant: 'FARMACIA QA',
    })
    seedEmail('declined', 'needs_review', 'declined', 'Rechazo', {
      bankId: 'popular', templateId: 'rechazo', eventType: 'purchase', amount: '20.00', currency: 'USD',
      occurredOn: '2026-11-29', merchant: 'TIENDA RECHAZO QA',
    })
    seedEmail('broken', 'failed', null, 'Correo raro QA', null)

    await signIn(page)
    await page.goto('/transactions')
    await expect(page.getByRole('button', { name: 'Abrir buzón, 3 pendientes' })).toBeVisible()
    await expect(page.getByLabel('3 por revisar').filter({ visible: true }).first()).toBeVisible()
    await expect(page.locator('.y2-row-collapse')).toHaveCount(0)

    await inboxTrigger(page).click()
    await expect(inboxSheet(page)).toBeVisible()
    await expect(item(page, 'purchase')).toContainText('FARMACIA QA')
    await expect(item(page, 'purchase')).toContainText('DOP 850.00')
    await expect(item(page, 'declined').getByTestId('review-reason')).toHaveAttribute('data-reason', 'declined')
    await expect(item(page, 'broken')).toContainText('Correo raro QA')
    await expect(item(page, 'broken').getByTestId('review-reason')).toHaveAttribute('data-reason', /^(failed|unexpected_error)$/)
    await expect(inboxSheet(page)).not.toContainText('declined')
    await snap(page, '98-review-queue', errors)
    await inboxSheet(page).getByRole('button', { name: 'Cerrar' }).click()
  })

  test('revisar y anotar: formulario prellenado; al guardar se registra y sale del buzón', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto('/transactions')
    await page.getByRole('button', { name: /Abrir buzón/ }).first().click()
    await item(page, 'purchase').getByRole('button', { name: 'Revisar y anotar' }).click()

    const dialog = page.getByRole('dialog', { name: 'Registrar desde el correo' })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('#tx-amount')).toHaveValue(/^850/)
    await expect(dialog.getByRole('combobox', { name: 'Seleccionar cuenta...' })).toHaveValue(ACCOUNT)
    await expect(dialog.getByPlaceholder('Nota u observación...')).toHaveValue('FARMACIA QA')
    await snap(page, '99-review-prefilled', errors)
    await dialog.locator('button[type="submit"][form="tx-form"]').click()

    await expect.poll(() => statusOf('purchase')).toBe('recorded')
    expect(sql(`select current_balance from accounts where id = '${accountId}'`)).toBe('9150')
    expect(sql(`select t.amount || ' ' || t.type from inbound_emails e join transactions t on t.id = e.transaction_id where e.id = '${ids.purchase}'`))
      .toBe('850 expense')
    await expect(page.getByRole('button', { name: 'Abrir buzón, 2 pendientes' })).toBeVisible()
  })

  test('quitar aviso con opción Deshacer y sin registrar movimientos', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    const before = sql(`select count(*) from transactions where user_id = '${userId}'`)

    await page.getByRole('button', { name: /Abrir buzón/ }).first().click()
    await item(page, 'declined').getByRole('button', { name: 'Listo' }).click()
    await expect(item(page, 'declined')).toHaveCount(0)

    await page.getByRole('button', { name: 'Deshacer' }).click()
    await expect(item(page, 'declined')).toBeVisible()
    expect(statusOf('declined')).toBe('needs_review')

    await item(page, 'declined').getByRole('button', { name: 'Listo' }).click()
    await expect.poll(() => statusOf('declined'), { timeout: 7000 }).toBe('dismissed')
    expect(sql(`select count(*) from transactions where user_id = '${userId}'`)).toBe(before)
  })

  test('ya resuelto en otro dispositivo: avisa y deja el buzón al día', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    await page.getByRole('button', { name: /Abrir buzón/ }).first().click()
    await expect(item(page, 'broken')).toBeVisible()

    sql(`update inbound_emails set status = 'dismissed' where id = '${ids.broken}'`)
    await item(page, 'broken').getByRole('button', { name: 'Quitar' }).click()
    await expect(page.getByTestId('error-db.email_already_resolved')).toBeVisible({ timeout: 7000 })
    await expect(inboxSheet(page).getByTestId('inbox-clear')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Abrir buzón' })).toBeVisible()
    await expect(page.locator('[data-nav-count]')).toHaveCount(0)
  })
})
