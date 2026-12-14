import { expect, test, type Page } from '@playwright/test'
import { QIK_SAVINGS } from '../../src/features/statements/core/pdf/__fixtures__/statements'
import type { PdfTextItem } from '../../src/features/statements/core/pdf/text-rows'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// The balance the bank shows today (owner 2026-12-11).
//
//   Escenario: el estado de QIK dice «Saldo del banco al 5 dic 2026: DOP 1,400.00» y el corte del
//              período (30 nov) es DOP 1,300.25 → veo las dos cifras y la de hoy manda
//   Escenario: creo la cuenta → queda con DOP 1,400.00, con su historia y un ajuste de hoy
//   Escenario: la cuenta ya existe → me lo dice y puedo ajustar mi saldo a lo que dice el banco
//   Escenario: no acepto el ajuste → el saldo sigue siendo el que tenía
//
// The QIK fixture: opens at DOP 800.00, four movements in November, closes at DOP 1,300.25, and its
// summary prints DOP 1,400.00 at 05-12-2026. Money is checked in the DB.

const NEW = 'Qik QA'
const EXISTING = 'Qik QA vieja'
const NEW_DIGITS = '7789'
const EXISTING_DIGITS = '7790'

let ids: { userId: string; existing: string }

/** The QIK fixture prints its account number; it has to end with the digits of the test account. */
function withQikDigits(items: PdfTextItem[], last4: string): PdfTextItem[] {
  return items.map((item) => (item.text.includes('1234567890') ? { ...item, text: item.text.replace('1234567890', `123456${last4}`) } : item))
}

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const mine = `(select id from accounts where user_id = '${userId}' and (name in ('${NEW}', '${EXISTING}') or last_4_digits in ('${NEW_DIGITS}', '${EXISTING_DIGITS}')))`
  sql(`delete from statement_imports where account_id in ${mine}`)
  sql(`delete from transactions where account_id in ${mine}`)
  sql(`delete from account_digit_aliases where account_id in ${mine}`)
  sql(`delete from accounts where id in ${mine}`)
  const existing = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
       values ('${userId}', (select id from institutions where bank_code = 'qik' limit 1), '${EXISTING}', 'savings', 'DOP', 1300, 1300, '${EXISTING_DIGITS}')
       returning id`).split('\n')[0]
  sql(`update accounts set created_at = '2026-09-01T00:00:00Z' where id = '${existing}'`)
  return { userId, existing }
}

async function installReader(page: Page) {
  await page.addInitScript(
    (byFile) => {
      ;(window as unknown as { __ybankTestPdfReader?: unknown }).__ybankTestPdfReader = async (file: File) =>
        (byFile as Record<string, unknown>)[file.name.replace('.pdf', '')]
    },
    {
      nuevo: withQikDigits(QIK_SAVINGS, NEW_DIGITS),
      vieja: withQikDigits(QIK_SAVINGS, EXISTING_DIGITS),
    },
  )
}

async function upload(page: Page, name: string) {
  await page.goto(`/accounts/import?accountId=${ids.existing}`)
  await page.getByTestId('statement-file-input').setInputFiles({ name: `${name}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 qik', 'utf8') })
}

const card = (page: Page) => page.getByTestId('statement-card')

test.describe.serial('El saldo que el banco muestra hoy', () => {
  test.beforeAll(() => {
    ids = setup()
  })

  test('veo las dos cifras: la del banco hoy y la del corte del período', async ({ page }) => {
    const errors = watch(page)
    await installReader(page)
    await signIn(page)
    await upload(page, 'nuevo')
    await expect(card(page)).toHaveAttribute('data-state', 'unborn', { timeout: 15_000 })
    const figure = page.getByTestId('statement-new-figure')
    await expect(figure.getByTestId('statement-new-bank-today-label')).toHaveAttribute('data-date', '2026-12-05')
    await expect(page.getByTestId('statement-new-bank-today')).toHaveText('DOP 1,400.00')
    const periodClosing = figure.getByTestId('statement-new-period-closing')
    await expect(periodClosing).toHaveAttribute('data-date', '2026-11-30')
    await expect(periodClosing).toContainText('DOP 1,300.25')
    // The balance the bank shows comes filled in; the person may change it.
    await expect(page.locator('#new-account-today')).toHaveValue('1400')
    await snap(page, '193-bank-today-both', errors)
    expect(errors).toEqual([])
  })

  test('creo la cuenta: queda con lo que dice el banco, con su historia y un ajuste de hoy', async ({ page }) => {
    const errors = watch(page)
    await installReader(page)
    await signIn(page)
    await upload(page, 'nuevo')
    await expect(card(page)).toHaveAttribute('data-state', 'unborn', { timeout: 15_000 })
    await page.locator('#new-account-name').fill(NEW)
    await page.getByTestId('statement-create-account').click()
    await expect(page.getByTestId('statement-confirm')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('statement-confirm-balance')).toContainText('DOP 1,400.00')
    await snap(page, '194-bank-today-created', errors)
    // In the DB: the account holds what the bank shows, its four movements are there, and the
    // difference with the history is today's adjustment.
    const id = sql(`select id from accounts where user_id = '${ids.userId}' and last_4_digits = '${NEW_DIGITS}'`).split('\n')[0]
    expect(sql(`select current_balance from accounts where id = '${id}'`)).toBe('1400.00')
    expect(sql(`select count(*) from transactions where account_id = '${id}' and not is_balance_adjustment`)).toBe('5')
    expect(sql(`select count(*) from transactions where account_id = '${id}' and is_balance_adjustment`)).toBe('1')
    expect(sql(`select date from transactions where account_id = '${id}' and is_balance_adjustment`)).toBe(
      new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date()),
    )
    expect(sql(`select count(*) from public.account_balance_check() where account_id = '${id}' and abs(difference) > 0.005`)).toBe('0')
    expect(errors).toEqual([])
  })

  test('la cuenta ya existe: me lo dice y puedo ajustar mi saldo a lo que dice el banco', async ({ page }) => {
    const errors = watch(page)
    await installReader(page)
    await signIn(page)
    await upload(page, 'vieja')
    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 20_000 })
    // Found by id and checked by its data, not by its wording: a savings account says what it
    // holds ("tienes", not "debes"), with the amount and the day the bank reported.
    const note = page.getByTestId('statement-bank-current-note')
    await expect(note).toHaveAttribute('data-kind', 'balance')
    await expect(note).toHaveAttribute('data-amount', '1400.00')
    await expect(note).toHaveAttribute('data-date', '2026-12-05')
    const adjust = page.getByTestId('statement-bank-current-adjust')
    await snap(page, '195-bank-today-existing', errors)
    // The checkbox is off: nothing is adjusted until the person says so.
    await expect(adjust).not.toBeChecked()
    expect(sql(`select current_balance from accounts where id = '${ids.existing}'`)).toBe('1300')
    await adjust.check()
    await page.getByTestId('statement-apply-btn').click()
    await expect(page.getByTestId('statement-confirm')).toBeVisible({ timeout: 20_000 })
    expect(sql(`select current_balance from accounts where id = '${ids.existing}'`)).toBe('1400.00')
    expect(sql(`select count(*) from transactions where account_id = '${ids.existing}' and is_balance_adjustment`)).toBe('1')
    expect(sql(`select count(*) from public.account_balance_check() where account_id = '${ids.existing}' and abs(difference) > 0.005`)).toBe('0')
    expect(errors).toEqual([])
  })
})
