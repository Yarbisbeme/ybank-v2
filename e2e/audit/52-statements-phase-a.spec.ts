import { test, expect, type Page } from '@playwright/test'
import { auditUser, openImportChoices, signIn, snap, sql, watch } from './helpers'

// Statements Phase A (docs/propuestas/importar-estados-de-cuenta.md §5.2, §6, §7):
// - Entry from /accounts ("Importar", then the statement) -> dedicated /accounts/import page
// - Browser-only SheetJS reading (.csv / .xlsx) + honest Phase A rejection of .pdf
// - Bank header skip, column mapping + skipped bad rows + 5-row preview table
// - Honest review: never says "Cuadra" when closingBalance is null, shows matched (±2d),
//   matched_tax DGII (zero checkbox), extraInYbank (never deleted), zero load animation
// - Category assignment, network error retention on apply, atomic DB persistence (origin='statement',
//   statement_imports row, account_balance_check() = 0 mismatches)
// - Remembered column map skipping Step 2 on re-upload + alreadyImported notice + zero duplicates
// - Responsive 390px light & dark verification with zero horizontal overflow

const IMPORT_ACCOUNT = 'Nómina BHD QA'
let userId = ''
let originalTheme = ''
let accountId = ''
let foodCategoryId = ''
let d1Iso = ''
let d2Iso = ''
let taxCsv = ''
let totalDebitCsv = ''
let d1Csv = ''
let d2Csv = ''
let d3Csv = ''

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  originalTheme = sql(`select coalesce(theme_preference, '') from profiles where id = '${userId}'`)
  sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)

  foodCategoryId = sql(
    `select id from categories where name = 'Alimentación' and parent_id is null and user_id is null limit 1`,
  )

  const oldIds = `(select id from accounts where user_id = '${userId}' and name = '${IMPORT_ACCOUNT}')`
  sql(`delete from statement_imports where account_id in ${oldIds}`)
  sql(`delete from transactions where account_id in ${oldIds}`)
  sql(`delete from accounts where user_id = '${userId}' and name = '${IMPORT_ACCOUNT}'`)

  accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where name = 'Banco BHD' limit 1), '${IMPORT_ACCOUNT}', 'savings', 'DOP', 50000, 50000, '4821')
    returning id`).split('\n')[0]
  // Opened a month ago: statement lines up to the day an account was opened are inside its opening
  // balance (covered), so the statement's days must come after it.
  sql(`update accounts set created_at = now() - interval '30 days' where id = '${accountId}'`)

  // Seed dates relative to today_rd() so the test stays evergreen.
  d1Iso = sql(`select (public.today_rd() - interval '3 days')::date::text`)
  d2Iso = sql(`select (public.today_rd() - interval '2 days')::date::text`)
  d1Csv = sql(`select to_char((public.today_rd() - interval '3 days')::date, 'DD/MM/YYYY')`)
  d2Csv = sql(`select to_char((public.today_rd() - interval '2 days')::date, 'DD/MM/YYYY')`)
  d3Csv = sql(`select to_char((public.today_rd() - interval '1 day')::date, 'DD/MM/YYYY')`)

  // 1) Existing transfer of 5000.00: the balance trigger adds the DGII tax in force that day, as it does
  //    for a transfer saved in the app. The bank's CSV shows that same tax on its own line.
  taxCsv = sql(`select to_char(round(5000.00 * r.rate, 2), 'FM999990.00') from tax_rules r
    where r.code = 'DO_CHEQUES_TRANSFERS' and (public.today_rd() - 3) between r.effective_from and coalesce(r.effective_to, 'infinity')`)
  totalDebitCsv = (5000 + Number(taxCsv) + 650 + 2450).toFixed(2)
  sql(`insert into transactions (user_id, account_id, type, transfer_kind, amount, target_amount, description, date)
    values ('${userId}', '${accountId}', 'transfer', 'third_party', 5000.00, 5000.00, 'Traspaso a Popular QA', '${d1Iso}')`)

  // 2) Existing expense dated 1 day before bank posting date (tests +-2 day match)
  sql(`insert into transactions (user_id, account_id, type, amount, description, date, category_id)
    values ('${userId}', '${accountId}', 'expense', 650.00, 'Almuerzo QA', '${d1Iso}', '${foodCategoryId}')`)

  // 3) Extra movement in YBank inside period that does NOT exist in the CSV (extraInYbank)
  sql(`insert into transactions (user_id, account_id, type, amount, description, date, category_id)
    values ('${userId}', '${accountId}', 'expense', 150.00, 'Pago parqueo efectivo QA', '${d2Iso}', '${foodCategoryId}')`)
}

function teardown() {
  if (!userId) return
  if (accountId) {
    sql(`delete from statement_imports where account_id = '${accountId}'`)
    sql(`delete from transactions where account_id = '${accountId}'`)
    sql(`delete from accounts where id = '${accountId}'`)
  }
  sql(
    `update profiles set language = 'es', theme_preference = ${originalTheme ? `'${originalTheme}'` : 'null'} where id = '${userId}'`,
  )
}

function buildBankCsv(): Buffer {
  const rows = [
    'BANCO BHD',
    'Estado de Movimientos Cuenta 4821',
    '',
    'Fecha Posteo,Descripción,Débito,Crédito',
    `${d1Csv},TRASPASO A POPULAR,5000.00,`,
    `${d1Csv},IMP. DGII TRANSFERENCIA,${taxCsv},`,
    `${d2Csv},ALMUERZO QA,${'650.00'},`,
    `${d2Csv},SUPERMERCADO NACIONAL LOPEZ DE VEGA,2450.00,`,
    `${d3Csv},REEMBOLSO VIATICOS OFICINA,,3200.00`,
    `N/A,TOTAL DEL PERIODO,${totalDebitCsv},3200.00`,
  ]
  return Buffer.from(rows.join('\n'), 'utf8')
}

async function selectSearchOption(page: Page, triggerLabel: RegExp, optionText: string) {
  const combo = page.getByRole('combobox', { name: triggerLabel })
  await combo.click()
  await page.getByRole('option', { name: optionText, exact: false }).first().click()
}

test.describe.serial('Estados de cuenta Fase A (navegador Excel/CSV y revisión)', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => teardown())

  test('flujo completo: entrada, rechazo PDF, mapeo con fila mala, revisión DGII/extra, error de red, aplicación en BD y re-importación recordada', async ({
    page,
  }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)

    // S1: Entry from /accounts with target account selected
    await page.goto(`/accounts?accountId=${accountId}`)
    const importBtn = page.getByTestId('accounts-import-statement')
    await openImportChoices(page)
    await expect(importBtn).toBeVisible()
    await snap(page, '124-statements-entry-desktop-light', errors)

    // Damaged PDF picked directly from /accounts -> opens /accounts/import and refuses it without calling the database
    let previewCalled = false
    await page.route('**/rest/v1/rpc/statement_preview', async (route) => {
      previewCalled = true
      await route.continue()
    })
    const [fileChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      importBtn.click(),
    ])
    await fileChooser.setFiles({
      name: 'estado_tarjeta.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%fake\n', 'utf8'),
    })
    await page.waitForURL(new RegExp(`/accounts/import\\?accountId=${accountId}`))
    await expect(page.getByTestId('statement-header-title')).toHaveText(IMPORT_ACCOUNT)
    await expect(page.getByText(/Volver a Cuentas/i)).toHaveCount(0)
    await expect(page.getByTestId('statement-dropzone-note')).toBeVisible()
    await expect(page.getByTestId('statement-file-error')).toBeVisible()
    expect(previewCalled).toBe(false)
    await page.unroute('**/rest/v1/rpc/statement_preview')

    // S2: Upload bank CSV -> auto-detect row 4, 1 skipped invalid row, 5 valid rows
    await page.locator('input[type="file"]').setInputFiles({
      name: 'movimientos_bhd.csv',
      mimeType: 'text/csv',
      buffer: buildBankCsv(),
    })

    await expect(page.getByTestId('statement-mapping')).toBeVisible()
    await expect(page.getByTestId('mapping-column-rail')).toBeVisible()
    await expect(page.getByTestId('mapping-skipped-warning')).toHaveAttribute('data-count', '1')
    await page.getByTestId('mapping-skipped-toggle').click()
    // The skipped row is the CSV's own total line (test data).
    await expect(page.getByTestId('mapping-skipped-row')).toHaveCount(1)
    await expect(page.getByTestId('mapping-skipped-row')).toContainText('TOTAL DEL PERIODO')
    await expect(page.getByTestId('statement-mapping-row')).toHaveCount(5)
    await snap(page, '125-statements-mapping-desktop-light', errors)

    // S3: Compare -> never says "Cuadra", zero [data-changed] on load, matched_tax has 0 checkboxes
    await page.getByTestId('mapping-compare-btn').click()
    // A sheet with no closing balance: only movements are compared, so it never claims to reconcile.
    const headline = page.getByTestId('review-headline')
    await expect(headline).toHaveAttribute('data-kind', 'missing_no_balance')
    await expect(headline).toHaveAttribute('data-missing', '2')
    await expect(page.getByTestId('reconcile-balance-strip')).toHaveCount(0)
    expect(await page.locator('[data-changed]').count()).toBe(0)

    await expect(page.getByTestId('statement-extra-section')).toBeVisible()
    await page.getByTestId('statement-extra-section').getByRole('button').click()
    await expect(page.getByTestId('statement-extra-section')).toContainText('Pago parqueo efectivo QA')

    // Expand Ya en YBank -> verify DGII matched_tax has NO checkbox
    await page.getByTestId('statement-matched-section').getByRole('button').click()
    await expect(page.getByTestId('statement-matched-section').getByTestId('statement-matched-tax')).toHaveCount(1)
    await expect(page.locator('main input[type="checkbox"]')).toHaveCount(2)
    await snap(page, '126-statements-review-desktop-light', errors)

    // S4: Uncheck 2nd missing line ("REEMBOLSO"), categorize 1st ("SUPERMERCADO NACIONAL")
    const secondCheckbox = page.getByRole('checkbox', {
      name: /REEMBOLSO VIATICOS OFICINA/i,
    })
    await secondCheckbox.uncheck()
    await expect(page.getByTestId('statement-apply-btn')).toHaveAttribute('data-count', '1')

    await page
      .getByRole('button', { name: /Editar SUPERMERCADO NACIONAL LOPEZ DE VEGA/i })
      .click()
    await selectSearchOption(page, /^Categoría$/i, 'Alimentación')

    // Simulate network failure on statement_apply -> preserves selection & shows alert
    let failedOnce = false
    await page.route('**/rest/v1/rpc/statement_apply', async (route) => {
      if (!failedOnce) {
        failedOnce = true
        await route.abort('failed')
        return
      }
      await route.continue()
    })

    await page.getByTestId('statement-apply-btn').click()
    await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
    // The request aborted above logs one "Failed to load resource" in the console: that one is expected.
    const aborted = errors.findIndex((e) => e.includes('net::ERR_FAILED'))
    if (aborted >= 0) errors.splice(aborted, 1)
    expect(await secondCheckbox.isChecked()).toBe(false)
    await expect(
      page.getByRole('button', { name: /Editar SUPERMERCADO NACIONAL LOPEZ DE VEGA/i }),
    ).toContainText('Alimentación')

    // Retry succeeds cleanly and verifies Postgres state
    await page.getByTestId('statement-apply-btn').click()
    const confirmTitle = page.getByTestId('statement-confirm-title')
    await expect(confirmTitle).toHaveAttribute('data-count', '1')
    await expect(confirmTitle).toContainText(IMPORT_ACCOUNT)
    await snap(page, '129-statements-confirm-desktop-light', errors)

    const addedCount = Number(
      sql(
        `select count(*) from transactions where account_id = '${accountId}' and origin = 'statement' and category_id = '${foodCategoryId}'`,
      ),
    )
    expect(addedCount).toBe(1)

    const extraStillExists = Number(
      sql(
        `select count(*) from transactions where account_id = '${accountId}' and description = 'Pago parqueo efectivo QA'`,
      ),
    )
    expect(extraStillExists).toBe(1)

    const importRows = Number(
      sql(
        `select count(*) from statement_imports where account_id = '${accountId}' and status = 'applied' and lines_added = 1`,
      ),
    )
    expect(importRows).toBe(1)

    const balanceMismatchCount = Number(
      sql(`select count(*) from public.account_balance_check('${accountId}') where difference <> 0`),
    )
    expect(balanceMismatchCount).toBe(0)

    // S5: Re-upload same CSV -> remembered map skips Step 2, warns alreadyImported, zero duplicates
    await page.getByRole('button', { name: 'Importar otro archivo' }).click()
    await page.locator('input[type="file"]').setInputFiles({
      name: 'movimientos_bhd.csv',
      mimeType: 'text/csv',
      buffer: buildBankCsv(),
    })

    await expect(page.getByTestId('review-headline')).toHaveAttribute('data-missing', '1')
    await expect(page.getByTestId('statement-auto-mapped')).toBeVisible()
    await expect(page.getByTestId('statement-already-imported-notice')).toBeVisible()

    // Check mobile 390px light & dark with zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 })
    const overflowLight = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflowLight).toBeLessThanOrEqual(0)
    await snap(page, '127-statements-review-mobile-light', errors)

    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.locator('input[type="file"]').setInputFiles({
      name: 'movimientos_bhd.csv',
      mimeType: 'text/csv',
      buffer: buildBankCsv(),
    })
    await expect(page.getByTestId('review-headline')).toHaveAttribute('data-missing', '1')
    const overflowDark = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflowDark).toBeLessThanOrEqual(0)
    await snap(page, '128-statements-review-mobile-dark', errors)

    expect(errors).toEqual([])
  })
})

