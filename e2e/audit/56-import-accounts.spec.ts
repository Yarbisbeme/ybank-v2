import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

const requireFromCwd = createRequire(resolve(process.cwd(), 'package.json'))
const ExcelJS = requireFromCwd('exceljs') as typeof import('exceljs')

// Ajustes → "Importar cuentas": live-bank .xlsx template, Postgres dry-run preview with exact
// row/column validation, atomic account creation (credit card debt, debit digits without expiry,
// zero invented transactions, balanced account_balance_check), duplicate prevention, and network
// failure retry. Requires 01.

const PREFIX = 'Import QA'
const CAPTURE_DIR = process.env.IMPORT_ACCOUNTS_CAPTURE_DIR

let userId = ''
let prevTheme = 'light'

function cleanupAccounts() {
  if (!userId) return
  sql(`delete from account_digit_aliases where account_id in (select id from accounts where user_id = '${userId}' and name like '${PREFIX} %')`)
  sql(`delete from transactions where user_id = '${userId}' and account_id in (select id from accounts where user_id = '${userId}' and name like '${PREFIX} %')`)
  sql(`delete from accounts where user_id = '${userId}' and name like '${PREFIX} %'`)
}

// Import accounts moved from Ajustes to Cuentas (plan step 7): /accounts/import-accounts.
async function openImportTab(page: Page) {
  await page.goto('/accounts/import-accounts')
  await expect(page.getByRole('heading', { name: 'Importar cuentas' })).toBeVisible({ timeout: 15_000 })
}

async function makeWorkbookBuffer(rows: (string | number)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const sheet = wb.addWorksheet('Cuentas')
  sheet.addRow([
    'Nombre',
    'Tipo',
    'Banco',
    'Moneda',
    'Últimos 4 dígitos',
    'Saldo actual',
    'Límite de crédito',
    'Disponible',
    'Día de corte',
    'Día de pago',
    'Tarjeta de débito',
  ])
  for (const row of rows) {
    sheet.addRow(row)
  }
  const out = await wb.xlsx.writeBuffer()
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer)
}

async function setUploadedWorkbook(page: Page, name: string, buffer: Buffer) {
  await page.getByTestId('import-accounts-file-input').setInputFiles({
    name,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer,
  })
}

async function saveCapture(page: Page, filename: string) {
  if (!CAPTURE_DIR) return
  mkdirSync(CAPTURE_DIR, { recursive: true })
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.screenshot({ path: resolve(CAPTURE_DIR, filename), fullPage: false })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBe(0)
}

test.describe.serial('Ajustes → Importar cuentas', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    prevTheme = sql(`select coalesce(theme_preference, 'light') from profiles where id = '${userId}'`) || 'light'
    cleanupAccounts()
  })

  test.afterAll(() => {
    cleanupAccounts()
    if (userId) {
      sql(`update profiles set theme_preference = '${prevTheme}' where id = '${userId}'`)
    }
  })

  test('descarga plantilla .xlsx con bancos vivos sin Efectivo / Cartera y listas desplegables', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openImportTab(page)
    if (CAPTURE_DIR) {
      await page.setViewportSize({ width: 1280, height: 860 })
      await saveCapture(page, '01-desktop-light-idle.png')
      await page.setViewportSize({ width: 1440, height: 900 })
    }

    const downloadPromise = page.waitForEvent('download')
    await page.getByTestId('import-template-button').click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe('plantilla-cuentas-ybank.xlsx')

    const stream = await download.createReadStream()
    const chunks: Buffer[] = []
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const buffer = Buffer.concat(chunks)

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)

    expect(wb.worksheets.map((w) => w.name)).toEqual(['Cuentas', 'Movimientos', 'Cómo llenarla', 'Listas'])
    const listas = wb.getWorksheet('Listas')
    expect(listas?.state).toBe('hidden')

    const banks: string[] = []
    listas?.eachRow((r, idx) => {
      if (idx === 1) return
      const val = String(r.getCell(2).value ?? '').trim()
      if (val) banks.push(val)
    })
    expect(banks).toContain('Banco Popular')
    expect(banks).toContain('Banco BHD')
    expect(banks).not.toContain('Efectivo / Cartera')

    const cuentas = wb.getWorksheet('Cuentas')
    expect(cuentas?.getCell('B2').dataValidation?.type).toBe('list')
    expect(cuentas?.getCell('C2').dataValidation?.type).toBe('list')
    expect(cuentas?.getCell('D2').dataValidation?.type).toBe('list')
    expect(errors).toEqual([])
  })

  test('vista previa, creación atómica de 6 cuentas sin movimientos inventados y detección de duplicado al re-subir', async ({ page }) => {
    const errors = watch(page)
    cleanupAccounts()
    await signIn(page)
    await openImportTab(page)

    const workbook = await makeWorkbookBuffer([
      [`${PREFIX} Nómina`, 'Ahorro', 'Banco Popular', 'DOP', '8801', 48250, '', '', '', '', ''],
      [`${PREFIX} Ahorro USD`, 'Ahorro', 'Banco BHD', 'USD', '8802', 1240.5, '', '', '', '', '8812'],
      [`${PREFIX} Visa`, 'Tarjeta de crédito', 'Banco LAFISE', 'DOP', '8803', '', 120000, 101000, 15, 28, ''],
      [`${PREFIX} Corriente`, 'Corriente', 'Scotiabank', 'DOP', '8804', 15400, '', '', '', '', ''],
      [`${PREFIX} Inversión`, 'Inversión', 'Qik Banco Digital', 'DOP', '8805', 22000, '', '', '', '', ''],
      [`${PREFIX} Efectivo`, 'Efectivo', '', 'DOP', '', 3800, '', '', '', '', ''],
    ])

    await setUploadedWorkbook(page, 'mis-cuentas-qa.xlsx', workbook)
    await expect(page.getByTestId('import-ready-title')).toHaveAttribute('data-count', '6', { timeout: 15_000 })
    // Row 3 is the USD savings with a debit card; row 4 the credit card (the file's own values).
    await expect(page.getByTestId('import-preview-row-3').getByTestId('import-row-debit')).toContainText('8812')
    const credit = page.getByTestId('import-preview-row-4')
    await expect(credit.getByTestId('import-row-available')).toHaveAttribute('data-amount', /^101000(\.0+)?$/)
    await expect(credit.getByTestId('import-row-credit')).toHaveAttribute('data-limit', /^120000(\.0+)?$/)
    await expect(credit.getByTestId('import-row-credit')).toHaveAttribute('data-cutoff', '15')
    await expect(credit.getByTestId('import-row-credit')).toHaveAttribute('data-payoff', '28')

    // Dry run must write 0 rows in Postgres before user confirmation
    expect(sql(`select count(*) from accounts where user_id = '${userId}' and name like '${PREFIX} %'`)).toBe('0')

    if (CAPTURE_DIR) {
      await page.setViewportSize({ width: 1280, height: 860 })
      await saveCapture(page, '02-desktop-light-valid.png')
    }

    // Mobile 390px dark preview capture before confirming
    if (CAPTURE_DIR) {
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.setViewportSize({ width: 390, height: 844 })
      await page.getByTestId('import-accounts-back').scrollIntoViewIfNeeded()
      await saveCapture(page, '04-mobile-390-dark-valid.png')
    }

    await expect(page.getByTestId('import-create-button')).toHaveAttribute('data-accounts', '6')
    await page.getByTestId('import-create-button').click()
    await expect(page.getByTestId('import-done')).toHaveAttribute('data-count', '6', { timeout: 15_000 })

    if (CAPTURE_DIR) {
      await page.getByTestId('import-another-button').scrollIntoViewIfNeeded()
      await saveCapture(page, '05-mobile-390-dark-done.png')
      await page.evaluate(() => document.documentElement.classList.remove('dark'))
      await page.setViewportSize({ width: 1440, height: 900 })
    }

    // Verify atomic DB balances, debit alias without expiry, zero transactions, and balance invariant
    expect(sql(`select count(*) from accounts where user_id = '${userId}' and name like '${PREFIX} %'`)).toBe('6')
    expect(sql(`select current_balance::text from accounts where user_id = '${userId}' and name = '${PREFIX} Nómina'`)).toBe('48250.00')
    expect(sql(`select current_balance::text from accounts where user_id = '${userId}' and name = '${PREFIX} Ahorro USD'`)).toBe('1240.50')
    expect(sql(`select current_balance::text from accounts where user_id = '${userId}' and name = '${PREFIX} Visa'`)).toBe('-19000.00')
    expect(
      sql(`select d.last4 || '|' || coalesce(d.expiry_date, 'null') || '|' || d.is_current::text
           from account_digit_aliases d
           join accounts a on a.id = d.account_id
           where a.user_id = '${userId}' and a.name = '${PREFIX} Ahorro USD'`),
    ).toBe('8812|null|true')
    expect(
      sql(`select count(*) from transactions where user_id = '${userId}' and account_id in (select id from accounts where user_id = '${userId}' and name like '${PREFIX} %')`),
    ).toBe('0')
    expect(
      sql(`select count(*) from public.account_balance_check() where difference <> 0 and account_id in (select id from accounts where user_id = '${userId}' and name like '${PREFIX} %')`),
    ).toBe('0')

    // Re-uploading the exact same file flags every row as existing and creates nothing
    await page.getByTestId('import-another-button').click()
    await setUploadedWorkbook(page, 'mis-cuentas-qa.xlsx', workbook)
    await expect(page.getByTestId('import-errors-title')).toHaveAttribute('data-count', '6', { timeout: 15_000 })
    await expect(page.locator('[data-testid="import-row-error"][data-code="import_account_exists"]')).toHaveCount(6)
    await expect(page.getByTestId('import-create-button')).toBeDisabled()
    await expect(page.getByTestId('import-create-button')).toHaveAttribute('data-accounts', '6')
    expect(sql(`select count(*) from accounts where user_id = '${userId}' and name like '${PREFIX} %'`)).toBe('6')
    expect(errors).toEqual([])
  })

  test('muestra errores por fila y columna, filtra solo errores, rechaza hoja vacía y permite reintentar ante fallo de red', async ({ page }) => {
    const errors = watch(page)
    cleanupAccounts()
    await signIn(page)
    await openImportTab(page)

    // Empty rows workbook
    const emptyWb = await makeWorkbookBuffer([])
    await setUploadedWorkbook(page, 'vacio.xlsx', emptyWb)
    await expect(page.getByTestId('import-file-error')).toHaveAttribute('data-code', 'empty_rows', { timeout: 10_000 })

    // Invalid rows (row 3 unknown bank, row 4 missing credit_limit)
    const invalidWb = await makeWorkbookBuffer([
      [`${PREFIX} Válida`, 'Ahorro', 'Banco Popular', 'DOP', '8821', 5000, '', '', '', '', ''],
      [`${PREFIX} Banco Malo`, 'Corriente', 'Banco Inventado', 'DOP', '8822', 12000, '', '', '', '', ''],
      [`${PREFIX} Sin Límite`, 'Tarjeta de crédito', 'Banreservas', 'DOP', '8823', '', '', 40000, 10, 25, ''],
    ])
    await setUploadedWorkbook(page, 'con-errores.xlsx', invalidWb)
    await expect(page.getByTestId('import-errors-title')).toHaveAttribute('data-count', '2', { timeout: 15_000 })
    const bankError = page.getByTestId('import-preview-row-3').locator('[data-testid="import-row-error"][data-field="institution"]')
    await expect(bankError).toBeVisible()
    await expect(bankError).toContainText('Banco Inventado')
    const limitError = page.getByTestId('import-preview-row-4').locator('[data-testid="import-row-error"][data-field="credit_limit"]')
    await expect(limitError).toBeVisible()
    await expect(page.getByTestId('import-create-button')).toBeDisabled()
    await expect(page.getByTestId('import-create-button')).toHaveAttribute('data-accounts', '3')

    if (CAPTURE_DIR) {
      await page.setViewportSize({ width: 390, height: 844 })
      await limitError.scrollIntoViewIfNeeded()
      await saveCapture(page, '03-mobile-390-light-errors.png')
      await page.setViewportSize({ width: 1440, height: 900 })
    }

    await page.getByRole('radio', { name: 'Solo con error (2)' }).click()
    await expect(page.getByTestId('import-preview-row-2')).toHaveCount(0)
    await expect(page.getByTestId('import-preview-row-3')).toBeVisible()
    await expect(page.getByTestId('import-preview-row-4')).toBeVisible()

    // Fix file and verify network error preserves rows for retry
    const fixedWb = await makeWorkbookBuffer([
      [`${PREFIX} Recuperada`, 'Ahorro', 'Banco Popular', 'DOP', '8831', 9000, '', '', '', '', ''],
    ])
    await setUploadedWorkbook(page, 'corregido.xlsx', fixedWb)
    await expect(page.getByTestId('import-ready-title')).toHaveAttribute('data-count', '1', { timeout: 15_000 })

    let failOnce = true
    expect(errors).toEqual([])
    await page.route('**/rest/v1/rpc/import_workbook', (route) => {
      if (failOnce) {
        failOnce = false
        return route.abort('failed')
      }
      return route.fallback()
    })

    await page.getByTestId('import-create-button').click()
    await expect(page.getByTestId('import-network-error')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('import-preview-row-2')).toBeVisible()
    expect(sql(`select count(*) from accounts where user_id = '${userId}' and name = '${PREFIX} Recuperada'`)).toBe('0')

    await page.getByTestId('import-retry-button').click()
    await expect(page.getByTestId('import-done')).toHaveAttribute('data-count', '1', { timeout: 15_000 })
    expect(sql(`select count(*) from accounts where user_id = '${userId}' and name = '${PREFIX} Recuperada'`)).toBe('1')
    expect(errors.filter((e) => !e.includes('net::ERR_FAILED'))).toEqual([])
  })
})
