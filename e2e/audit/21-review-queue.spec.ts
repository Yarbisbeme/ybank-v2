import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Movimientos → "Por revisar" (doc 06 §3.3): bank emails the app could not record by itself.
// Confirming records the movement through confirm_inbound_email (checked in the DB);
// dismissing records nothing. Requires 01 (audit user).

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

const queue = (page: Page) => page.getByRole('region', { name: /Por revisar/ })
const row = (page: Page, key: string) => page.locator(`[data-review-id="${ids[key]}"]`)
const statusOf = (key: string) => sql(`select status from inbound_emails where id = '${ids[key]}'`)

test.describe.serial('Movimientos → Por revisar', () => {
  test.beforeAll(() => setup())

  test('sin pendientes no aparece el bloque ni el contador', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    await expect(page.getByRole('heading', { name: 'Movimientos', level: 1 })).toBeVisible()
    await expect(queue(page)).toHaveCount(0)
    await expect(page.locator('[data-nav-count]')).toHaveCount(0)
  })

  test('con pendientes: el bloque, el contador y cada motivo en español', async ({ page }) => {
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
    await expect(queue(page).getByRole('heading')).toHaveText('Por revisar · 3')
    await expect(page.getByLabel('3 por revisar').filter({ visible: true }).first()).toBeVisible()
    await expect(row(page, 'purchase')).toContainText('FARMACIA QA')
    await expect(row(page, 'purchase')).toContainText('DOP 850.00')
    await expect(row(page, 'declined')).toContainText('El banco rechazó esta operación.')
    await expect(row(page, 'broken')).toContainText('Correo raro QA')
    await expect(row(page, 'broken')).toContainText('No pudimos leer este correo.')
    await expect(queue(page)).not.toContainText('declined')
    // Nothing animates on load.
    await expect(page.locator('.y2-row-collapse')).toHaveCount(0)
    await snap(page, '98-review-queue', errors)
  })

  test('revisar y registrar: formulario prellenado; al guardar se registra y sale de la lista', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto('/transactions')
    await row(page, 'purchase').getByRole('button', { name: 'Revisar y registrar' }).click()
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
    await expect(row(page, 'purchase')).toHaveCount(0)
    await expect(queue(page).getByRole('heading')).toHaveText('Por revisar · 2')
  })

  test('descartar: pide confirmación y no registra nada', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    const before = sql(`select count(*) from transactions where user_id = '${userId}'`)
    await row(page, 'declined').getByRole('button', { name: 'Descartar' }).click()
    await page.getByRole('dialog', { name: 'Descartar este correo' }).getByRole('button', { name: 'Descartar' }).click()
    await expect.poll(() => statusOf('declined')).toBe('dismissed')
    await expect(row(page, 'declined')).toHaveCount(0)
    expect(sql(`select count(*) from transactions where user_id = '${userId}'`)).toBe(before)
    await expect(queue(page).getByRole('heading')).toHaveText('Por revisar · 1')
  })

  test('ya resuelto en otro dispositivo: lo dice y la lista se actualiza', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    await expect(row(page, 'broken')).toBeVisible()
    sql(`update inbound_emails set status = 'dismissed' where id = '${ids.broken}'`)
    await row(page, 'broken').getByRole('button', { name: 'Descartar' }).click()
    await page.getByRole('dialog', { name: 'Descartar este correo' }).getByRole('button', { name: 'Descartar' }).click()
    await expect(page.getByText(/ya fue resuelto/i).first()).toBeVisible()
    await expect(queue(page)).toHaveCount(0)
  })
})
