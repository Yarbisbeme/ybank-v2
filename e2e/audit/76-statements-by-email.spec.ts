import { expect, test, type Page } from '@playwright/test'
import { BHD_SAVINGS } from '../../src/features/statements/core/pdf/__fixtures__/statements'
import { auditUser, signIn, snap, sql, watch } from './helpers'
import { withStatementDigits } from './statement-digits'

// Phase F (owner 2026-12-10, maqueta estados-fase-f): «Revisar estado» en el Buzón.
//
//   Escenario: el estado por correo va en su grupo, con «Revisar estado»; un banco sin lector (Banreservas) solo se descarta
//   Escenario: «Revisar estado» abre Importar con ese correo: el PDF decide la cuenta, se revisa, se importa,
//              y el aviso sale del Buzón en la misma transacción
//   Escenario: si ya estaba todo en YBank, «Listo, quitar del Buzón» resuelve el aviso sin mover saldos
//   Escenario: el PDF pide clave: el formulario de siempre, sin «Cambiar archivo» ni cortes de otra cuenta
//   Escenario: el correo no trae el PDF: lo dice y lo quita del Buzón
//
// statement-attachment (an Edge Function, not served in the e2e stack) is answered by the test; the
// PDF reader hook gives the BHD fixture: opens at DOP 1,000.00, +500 -200, closes at DOP 1,300.00.
// UI by data-testid; money and the notices checked in the DB. Requires 01.

const ACCOUNT = 'Ahorro BHD Correo QA'
const DIGITS = '4410'

let userId = ''
let accountId = ''

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from inbound_emails where user_id = '${userId}'`)
  const mine = `(select id from accounts where user_id = '${userId}' and name = '${ACCOUNT}')`
  sql(`delete from statement_imports where account_id in ${mine}`)
  sql(`delete from transactions where account_id in ${mine}`)
  sql(`delete from accounts where id in ${mine}`)
  accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where bank_code = 'bhd' limit 1), '${ACCOUNT}', 'savings', 'DOP', 1000, 1000, '${DIGITS}')
    returning id`).split('\n')[0]
  sql(`update accounts set created_at = '2026-09-01T00:00:00Z' where id = '${accountId}'`)
}

function seedStatement(key: string, bank: string): string {
  return sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, reason_code, subject, bank_id, received_at)
    values ('${userId}', 'e2e-f-${key}-${Date.now()}', 'e2e/f-${key}.eml', 'needs_review', 'statement_received', 'statement_received',
            'Estado de cuenta', '${bank}', '2026-12-10T13:00:00Z')
    returning id`).split('\n')[0]
}

const statusOf = (id: string) => sql(`select status from inbound_emails where id = '${id}'`)
const inbox = (page: Page) => page.getByRole('dialog', { name: 'Buzón' })
const row = (page: Page, id: string) => inbox(page).locator(`[data-review-id="${id}"]`)

/** statement-attachment answers per email: a PDF, or its JSON error. */
async function answerAttachments(page: Page, errors: Record<string, { status: number; error: string }> = {}) {
  await page.route('**/functions/v1/statement-attachment', async (route) => {
    const { emailId } = route.request().postDataJSON() as { emailId: string }
    const failure = errors[emailId]
    if (failure) {
      await route.fulfill({ status: failure.status, contentType: 'application/json', body: JSON.stringify({ error: failure.error }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4 e2e' })
  })
}

async function installReader(page: Page, { password }: { password?: string } = {}) {
  await page.addInitScript(
    ({ items, password }) => {
      ;(window as unknown as { __ybankTestPdfReader?: unknown }).__ybankTestPdfReader = async (_file: File, options?: { password?: string }) => {
        if (password && options?.password !== password) throw { code: options?.password ? 'wrong_password' : 'password_required' }
        return items
      }
    },
    { items: withStatementDigits(BHD_SAVINGS, 'bhd', DIGITS), password },
  )
}

async function openInbox(page: Page) {
  await page.goto('/transactions')
  await page.getByRole('button', { name: /Abrir buzón/ }).first().click()
  await expect(inbox(page)).toBeVisible()
}

test.describe.serial('Estados de cuenta por correo (fase F)', () => {
  test.beforeAll(() => setup())

  test('van en su grupo con «Revisar estado»; un banco sin lector solo se descarta', async ({ page }) => {
    const errors = watch(page)
    const bhd = seedStatement('group-bhd', 'bhd')
    const noReader = seedStatement('group-noreader', 'banreservas')
    await installReader(page)
    await signIn(page)
    await openInbox(page)
    const group = inbox(page).getByTestId('inbox-statements')
    await expect(group).toContainText('Estados de cuenta')
    await expect(row(page, bhd)).toHaveAttribute('data-readable', 'true')
    await expect(row(page, bhd)).toContainText('Banco BHD')
    await expect(row(page, bhd)).toContainText('Llegó el 10 dic')
    await expect(row(page, bhd).getByTestId('inbox-review-statement')).toBeVisible()
    await expect(row(page, noReader)).toHaveAttribute('data-readable', 'false')
    await expect(row(page, noReader)).toContainText('Todavía no sabemos leer estados de este banco.')
    await expect(row(page, noReader).getByTestId('inbox-review-statement')).toHaveCount(0)
    await snap(page, '200-f-inbox', errors)

    await row(page, noReader).getByTestId('inbox-dismiss-statement').click()
    await expect(page.getByText('Estado quitado del Buzón. Tus saldos no cambiaron.')).toBeVisible()
    await expect.poll(() => statusOf(noReader), { timeout: 10_000 }).toBe('dismissed')
    sql(`delete from inbound_emails where id = '${bhd}'`)
    expect(errors).toEqual([])
  })

  test('«Revisar estado»: el PDF decide la cuenta, se importa y el aviso sale del Buzón', async ({ page }) => {
    const errors = watch(page)
    const id = seedStatement('import', 'bhd')
    await answerAttachments(page)
    await installReader(page)
    await signIn(page)
    await openInbox(page)
    await row(page, id).getByTestId('inbox-review-statement').click()
    await expect(page).toHaveURL(new RegExp(`/accounts/import\\?email=${id}`))
    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('statement-header-title')).toHaveText(ACCOUNT)
    await expect(page.getByTestId('statement-change-file-btn')).toHaveCount(0)
    await snap(page, '201-f-review', errors)
    await page.getByTestId('statement-apply-btn').click()
    await expect(page.getByTestId('statement-confirm')).toBeVisible({ timeout: 20_000 })
    // In the DB: the two lines, the closing balance, the notice resolved in the same transaction.
    expect(sql(`select current_balance from accounts where id = '${accountId}'`)).toBe('1300.00')
    expect(sql(`select count(*) from transactions where account_id = '${accountId}'`)).toBe('2')
    expect(statusOf(id)).toBe('dismissed')
    expect(sql(`select count(*) from public.account_balance_check() where account_id = '${accountId}' and abs(difference) > 0.005`)).toBe('0')
    expect(errors).toEqual([])
  })

  test('ya estaba todo en YBank: «Listo, quitar del Buzón» resuelve el aviso sin mover saldos', async ({ page }) => {
    const id = seedStatement('covered', 'bhd')
    await answerAttachments(page)
    await installReader(page)
    await signIn(page)
    await page.goto(`/accounts/import?email=${id}`)
    await expect(page.getByTestId('statement-mail-done')).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('statement-mail-done').click()
    await expect(page.getByTestId('statement-confirm')).toBeVisible({ timeout: 20_000 })
    expect(statusOf(id)).toBe('dismissed')
    expect(sql(`select current_balance from accounts where id = '${accountId}'`)).toBe('1300.00')
    expect(sql(`select count(*) from transactions where account_id = '${accountId}'`)).toBe('2')
  })

  test('el PDF pide clave: el formulario de siempre, sin «Cambiar archivo» ni cortes de otra cuenta', async ({ page }) => {
    const errors = watch(page)
    const id = seedStatement('locked', 'bhd')
    await answerAttachments(page)
    await installReader(page, { password: 'clave-demo-1' })
    await signIn(page)
    await page.goto(`/accounts/import?email=${id}`)
    await expect(page.locator('input[type="password"]')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('statement-compact-header')).toHaveAttribute('data-subject', 'mail')
    await expect(page.getByTestId('statement-header-title')).toHaveText('Banco BHD')
    await expect(page.getByTestId('statement-password-change-file')).toHaveCount(0)
    await expect(page.getByTestId('statement-change-account')).toHaveCount(0)
    await snap(page, '202-f-password', errors)
    await page.locator('input[type="password"]').fill('clave-demo-1')
    await page.locator('input[type="password"]').press('Enter')
    await expect(page.getByTestId('statement-mail-done')).toBeVisible({ timeout: 20_000 })
    sql(`delete from inbound_emails where id = '${id}'`)
    expect(errors).toEqual([])
  })

  test('el correo no trae el PDF: lo dice y lo quita del Buzón', async ({ page }) => {
    // The browser logs the 422 itself: not an app error, so only the screen is checked here.
    const errors: string[] = []
    const id = seedStatement('nopdf', 'bhd')
    await answerAttachments(page, { [id]: { status: 422, error: 'statement_pdf_missing' } })
    await installReader(page)
    await signIn(page)
    await page.goto(`/accounts/import?email=${id}`)
    await expect(page.getByTestId('statement-card')).toHaveAttribute('data-state', 'failed', { timeout: 20_000 })
    await expect(page.getByTestId('statement-card-status')).toHaveText('Ese correo no trae el estado')
    await snap(page, '203-f-nopdf', errors)
    await page.getByTestId('statement-mail-dismiss').click()
    await expect.poll(() => statusOf(id), { timeout: 10_000 }).toBe('dismissed')
    await expect(page).toHaveURL(/\/accounts\/import\?accountId=/)
  })
})
