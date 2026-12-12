import { expect, test, type Page } from '@playwright/test'
import { BHD_SAVINGS } from '../../src/features/statements/core/pdf/__fixtures__/statements'
import type { PdfTextItem } from '../../src/features/statements/core/pdf/text-rows'
import { auditUser, signIn, snap, sql, watch } from './helpers'
import { withStatementDigits } from './statement-digits'

// Phase D, component 2 (owner 2026-12-09, maqueta estados-fase-d/comp2): «Crear esta cuenta».
//
//   Escenario: la tarjeta toma el nombre que escribo; creo la cuenta → su saldo es el del cierre, con
//              toda su historia, sin descuadres; la confirmación dice «Creamos …», sin «Ya en YBank», y «Hazla tuya»
//   Escenario: escribo cuánto tengo hoy → queda como un ajuste de hoy
//   Escenario: no cuadra → no se crea nada y lo dice junto al botón
//   Escenario: es de una cuenta que archivé → «Reactivar e importar», nunca un duplicado
//   Escenario: el estado no trae su saldo final → «Crear a mano» abre el formulario
//
// The BHD fixture: opens with DOP 1,000.00, +500 -200, closes at DOP 1,300.00 (two lines).
// UI by data-testid; approved copy asserted on its own; money checked in the DB. Requires 01.

const FOCUS = 'Crear Scotia QA'
const ARCHIVED = 'Crear Archivada QA'
const DIGITS = ['7771', '7772', '7773', '7774', '7775']

let ids: { userId: string; focus: string; archived: string }

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const mine = `(select id from accounts where user_id = '${userId}' and (name in ('${FOCUS}', '${ARCHIVED}') or last_4_digits in (${DIGITS.map((d) => `'${d}'`).join(', ')})))`
  sql(`delete from statement_imports where account_id in ${mine}`)
  sql(`delete from transactions where account_id in ${mine}`)
  sql(`delete from account_digit_aliases where account_id in ${mine}`)
  sql(`delete from accounts where id in ${mine}`)
  const insert = (institution: string, name: string, last4: string) =>
    sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
         values ('${userId}', (select id from institutions where name = '${institution}' limit 1), '${name}', 'savings', 'DOP', 500, 500, '${last4}')
         returning id`).split('\n')[0]
  const focus = insert('Scotiabank', FOCUS, '5679')
  const archived = insert('Banco BHD', ARCHIVED, '7774')
  sql(`update accounts set is_active = false where id = '${archived}'`)
  sql(`update accounts set created_at = '2026-09-01T00:00:00Z' where id in ('${focus}', '${archived}')`)
  return { userId, focus, archived }
}

/** Closing balance changed (it no longer follows from the lines) or removed (none printed). */
const withClosing = (items: PdfTextItem[], text: string | null) =>
  items.flatMap((item) => (item.y === 531 && item.text === '1,300.00' ? (text === null ? [] : [{ ...item, text }]) : [item]))

async function installReader(page: Page) {
  await page.addInitScript(
    (byFile) => {
      ;(window as unknown as { __ybankTestPdfReader?: unknown }).__ybankTestPdfReader = async (file: File) =>
        (byFile as Record<string, unknown>)[file.name.replace('.pdf', '')]
    },
    {
      create: withStatementDigits(BHD_SAVINGS, 'bhd', '7771'),
      today: withStatementDigits(BHD_SAVINGS, 'bhd', '7772'),
      mismatch: withClosing(withStatementDigits(BHD_SAVINGS, 'bhd', '7773'), '1,999.00'),
      archived: withStatementDigits(BHD_SAVINGS, 'bhd', '7774'),
      nobalance: withStatementDigits(BHD_SAVINGS, 'bhd', '7775'),
    },
  )
}

async function upload(page: Page, name: string) {
  await page.goto(`/accounts/import?accountId=${ids.focus}`)
  await page.getByTestId('statement-file-input').setInputFiles({ name: `${name}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 c2', 'utf8') })
}
const card = (page: Page) => page.getByTestId('statement-card')
const accountByDigits = (last4: string) => sql(`select id from accounts where user_id = '${ids.userId}' and last_4_digits = '${last4}' and is_active`)

test.describe.serial('Crear esta cuenta desde un estado', () => {
  test.beforeAll(() => {
    ids = setup()
  })

  test('la tarjeta toma el nombre; al crear su saldo es el del cierre, con su historia; «Creamos …» y «Hazla tuya»', async ({ page }) => {
    const errors = watch(page)
    await installReader(page)
    await signIn(page)
    await upload(page, 'create')
    await expect(card(page)).toHaveAttribute('data-state', 'unborn', { timeout: 15_000 })
    const figure = page.getByTestId('statement-new-figure')
    await expect(figure).toContainText('DOP 1,300.00')
    const history = page.getByTestId('statement-new-history')
    await expect(history).toHaveAttribute('data-count', '2')
    await expect(history).toContainText('DOP 1,000.00')
    await page.locator('#new-account-name').fill('Ahorro de la casa')
    await expect(page.getByTestId('statement-unborn-name')).toHaveText('Ahorro de la casa')
    await snap(page, '190-create-proposal', errors)
    await page.getByTestId('statement-create-account').click()
    await expect(page.getByTestId('statement-confirm')).toBeVisible({ timeout: 20_000 })
    const confirmTitle = page.getByTestId('statement-confirm-title')
    await expect(confirmTitle).toHaveAttribute('data-created', 'true')
    await expect(confirmTitle).toHaveAttribute('data-count', '2')
    await expect(confirmTitle).toContainText('Ahorro de la casa')
    await expect(page.getByTestId('statement-confirm-already')).toHaveCount(0)
    await expect(page.getByTestId('statement-make-it-yours')).toBeVisible()
    await snap(page, '191-create-confirm', errors)
    // In the DB: the account, its balance = the statement's closing, its two lines, no gap.
    const id = accountByDigits('7771')
    expect(sql(`select name || ' ' || current_balance from accounts where id = '${id}'`)).toBe('Ahorro de la casa 1300.00')
    expect(sql(`select count(*) from transactions where account_id = '${id}' and not is_balance_adjustment`)).toBe('2')
    expect(sql(`select count(*) from public.account_balance_check() where account_id = '${id}' and abs(difference) > 0.005`)).toBe('0')
    expect(errors).toEqual([])
  })

  test('escribo cuánto tengo hoy: queda como un ajuste de hoy', async ({ page }) => {
    await installReader(page)
    await signIn(page)
    await upload(page, 'today')
    await expect(card(page)).toHaveAttribute('data-state', 'unborn', { timeout: 15_000 })
    await page.getByTestId('statement-new-today-toggle').click()
    await page.locator('#new-account-today').fill('1500')
    await page.getByTestId('statement-create-account').click()
    await expect(page.getByTestId('statement-confirm')).toBeVisible({ timeout: 20_000 })
    const id = accountByDigits('7772')
    expect(sql(`select current_balance from accounts where id = '${id}'`)).toBe('1500.00')
    expect(sql(`select count(*) from transactions where account_id = '${id}' and is_balance_adjustment`)).toBe('1')
    // The person's own adjustment is not read as a gap with the bank.
    await expect(page.getByTestId('statement-confirm-panel')).toHaveAttribute('data-outcome', 'reconciled')
  })

  test('no cuadra: no se crea nada y lo dice junto al botón; lo escrito se queda', async ({ page }) => {
    await installReader(page)
    await signIn(page)
    await upload(page, 'mismatch')
    await expect(card(page)).toHaveAttribute('data-state', 'unborn', { timeout: 15_000 })
    await page.locator('#new-account-name').fill('No cuadra QA')
    await page.getByTestId('statement-create-account').click()
    await expect(page.getByTestId('statement-create-error')).toBeVisible({ timeout: 15_000 })
    await expect(card(page)).toHaveAttribute('data-state', 'unborn')
    await expect(page.locator('#new-account-name')).toHaveValue('No cuadra QA')
    expect(sql(`select count(*) from accounts where user_id = '${ids.userId}' and last_4_digits = '7773'`)).toBe('0')
  })

  test('es de una cuenta que archivé: «Reactivar e importar», nunca un duplicado', async ({ page }) => {
    const errors = watch(page)
    await installReader(page)
    await signIn(page)
    await upload(page, 'archived')
    await expect(card(page)).toHaveAttribute('data-state', 'archived', { timeout: 15_000 })
    await expect(page.getByTestId('statement-compact-header')).toHaveAttribute('data-subject', 'archived')
    await expect(page.getByTestId('statement-card-status')).toBeVisible()
    await expect(page.getByTestId('statement-create-account')).toHaveCount(0)
    await snap(page, '192-create-archived', errors)
    await page.getByTestId('statement-reactivate').click()
    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 20_000 })
    expect(sql(`select is_active from accounts where id = '${ids.archived}'`)).toBe('t')
    expect(sql(`select count(*) from accounts where user_id = '${ids.userId}' and last_4_digits = '7774'`)).toBe('1')
    expect(errors).toEqual([])
  })

  test('el estado no trae su saldo final: «Crear a mano» abre el formulario de cuenta', async ({ page }) => {
    await installReader(page)
    // The BHD reader needs the closing balance to read a statement at all, so the server's answer
    // for one without it (canCreate false) is given here on top of the real preview.
    await page.route('**/rest/v1/rpc/statement_preview', async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      if (json?.newAccount) json.newAccount.canCreate = false
      await route.fulfill({ response, json })
    })
    await signIn(page)
    await upload(page, 'nobalance')
    await expect(card(page)).toHaveAttribute('data-state', 'unborn', { timeout: 15_000 })
    await expect(page.getByTestId('statement-cannot-create')).toHaveAttribute('data-kind', 'noBalance')
    await expect(page.getByTestId('statement-create-account')).toHaveCount(0)
    await page.getByTestId('statement-create-by-hand').click()
    await expect(page.getByRole('dialog', { name: 'Nueva cuenta' })).toBeVisible()
  })
})
