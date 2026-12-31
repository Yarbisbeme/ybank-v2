import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

const requireFromCwd = createRequire(resolve(process.cwd(), 'package.json'))
const ExcelJS = requireFromCwd('exceljs') as typeof import('exceljs')

// Cuentas → "Importar cuentas", Movimientos sheet (import_workbook, 20261228100000): movements of an
// account created by the same file stay inside its typed balance; movements of an account already in
// YBank move it only after the day its balance was set; equal ones are skipped; bad rows are reported
// at their row; and "Exportar a Excel" downloads accounts and movements. Requires 01.

const PREFIX = 'Mov QA'
const ACCOUNT = `${PREFIX} Nómina`

let userId = ''
let today = ''

const ACCOUNT_HEADERS = [
  'Nombre', 'Tipo', 'Banco', 'Moneda', 'Últimos 4 dígitos', 'Saldo actual', 'Límite de crédito',
  'Disponible', 'Día de corte', 'Día de pago', 'Tarjeta de débito',
]
const MOVEMENT_HEADERS = ['Cuenta', 'Fecha', 'Tipo', 'Monto', 'Descripción', 'Categoría']

function daysAgo(n: number): string {
  return sql(`select (public.today_rd() - ${n})::text`)
}

function cleanup() {
  if (!userId) return
  const mine = `select id from accounts where user_id = '${userId}' and name like '${PREFIX} %'`
  sql(`delete from transactions where user_id = '${userId}' and account_id in (${mine})`)
  sql(`delete from account_digit_aliases where account_id in (${mine})`)
  sql(`delete from accounts where user_id = '${userId}' and name like '${PREFIX} %'`)
}

async function makeWorkbook(accounts: (string | number)[][], movements: (string | number)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const cuentas = wb.addWorksheet('Cuentas')
  cuentas.addRow(ACCOUNT_HEADERS)
  for (const row of accounts) cuentas.addRow(row)
  const movimientos = wb.addWorksheet('Movimientos')
  movimientos.addRow(MOVEMENT_HEADERS)
  for (const row of movements) movimientos.addRow(row)
  const out = await wb.xlsx.writeBuffer()
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer)
}

async function upload(page: Page, name: string, buffer: Buffer) {
  await page.getByTestId('import-accounts-file-input').setInputFiles({
    name,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer,
  })
}

async function openImport(page: Page) {
  await page.goto('/accounts/import-accounts')
  await expect(page.getByTestId('import-template-button')).toBeVisible({ timeout: 15_000 })
}

function group(page: Page, account: string) {
  return page.locator(`[data-testid="import-movement-group"][data-account="${account}"]`)
}

test.describe.serial('Cuentas → Importar cuentas: hoja Movimientos y exportar', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    today = sql(`select public.today_rd()::text`)
    cleanup()
  })

  test.afterAll(() => {
    cleanup()
  })

  test('una cuenta nueva con su historial: el saldo queda el escrito y los movimientos se guardan', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openImport(page)

    const file = await makeWorkbook(
      [[ACCOUNT, 'Ahorro', 'Banco Popular', 'DOP', '7101', 10000, '', '', '', '', '']],
      [
        [ACCOUNT, daysAgo(10), 'Ingreso', 25000, 'Salario QA', ''],
        [ACCOUNT, daysAgo(5), 'Gasto', 350.5, 'Colmado QA', 'Supermercado'],
        [ACCOUNT, daysAgo(2), 'Gasto', 1200, 'Gasolina QA', ''],
      ],
    )
    await upload(page, 'historial.xlsx', file)

    await expect(page.getByTestId('import-ready-title')).toHaveAttribute('data-movements', '3', { timeout: 15_000 })
    await expect(group(page, ACCOUNT)).toHaveAttribute('data-history', '3')
    await expect(group(page, ACCOUNT)).toHaveAttribute('data-new', '0')
    expect(sql(`select count(*) from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)).toBe('0')

    const create = page.getByTestId('import-create-button')
    await expect(create).toHaveAttribute('data-accounts', '1')
    await create.click()
    await expect(page.getByTestId('import-done')).toHaveAttribute('data-movements', '3', { timeout: 15_000 })
    await expect(page.getByTestId('import-done')).toHaveAttribute('data-count', '1')

    expect(sql(`select current_balance::text from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)).toBe('10000.00')
    expect(
      sql(`select count(*) from transactions t join accounts a on a.id = t.account_id
           where a.user_id = '${userId}' and a.name = '${ACCOUNT}' and t.origin = 'import'`),
    ).toBe('3')
    expect(
      sql(`select count(*) from public.account_balance_check() c join accounts a on a.id = c.account_id
           where a.user_id = '${userId}' and a.name like '${PREFIX} %' and c.difference <> 0`),
    ).toBe('0')
    expect(errors).toEqual([])
  })

  test('una cuenta que ya está en YBank: solo lo posterior a su saldo lo mueve y lo igual no se repite', async ({ page }) => {
    const errors = watch(page)
    // The account's balance was set 30 days ago: older movements are inside it, newer ones are not.
    sql(`update accounts set created_at = now() - interval '30 days' where user_id = '${userId}' and name = '${ACCOUNT}'`)
    await signIn(page)
    await openImport(page)

    const file = await makeWorkbook(
      [],
      [
        [ACCOUNT, daysAgo(40), 'Ingreso', 500, 'Viejo QA', ''],
        [ACCOUNT, daysAgo(1), 'Gasto', 300, 'Nuevo QA', ''],
        [ACCOUNT, daysAgo(2), 'Gasto', 1200, 'Gasolina otra vez', ''],
      ],
    )
    await upload(page, 'solo-movimientos.xlsx', file)

    const row = group(page, ACCOUNT)
    await expect(row).toHaveAttribute('data-history', '1', { timeout: 15_000 })
    await expect(row).toHaveAttribute('data-new', '1')
    await expect(row).toHaveAttribute('data-exists', '1')
    await expect(row).toHaveAttribute('data-balance-before', '10000.00')
    await expect(row).toHaveAttribute('data-balance-after', '9700.00')
    await expect(page.getByTestId('import-create-button')).toHaveAttribute('data-movements', '2')

    await page.getByTestId('import-create-button').click()
    await expect(page.getByTestId('import-done')).toHaveAttribute('data-movements', '2', { timeout: 15_000 })
    expect(sql(`select current_balance::text from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)).toBe('9700.00')
    expect(
      sql(`select count(*) from public.account_balance_check() c join accounts a on a.id = c.account_id
           where a.user_id = '${userId}' and a.name like '${PREFIX} %' and c.difference <> 0`),
    ).toBe('0')

    // The same file again saves nothing.
    await page.getByTestId('import-another-button').click()
    await upload(page, 'solo-movimientos.xlsx', file)
    await expect(page.getByTestId('import-nothing-new')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('import-create-button')).toBeDisabled()
    expect(errors).toEqual([])
  })

  test('un movimiento con errores se señala en su fila y no se guarda nada', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openImport(page)
    const before = sql(`select count(*) from transactions where user_id = '${userId}'`)

    const file = await makeWorkbook(
      [],
      [
        [ACCOUNT, daysAgo(3), 'Gasto', 100, 'Bien QA', ''],
        [`${PREFIX} Inventada`, daysAgo(3), 'Gasto', 100, '', ''],
        [ACCOUNT, today, 'Transferencia', 0, '', ''],
      ],
    )
    await upload(page, 'con-errores.xlsx', file)

    await expect(page.getByTestId('import-errors-title')).toHaveAttribute('data-count', '2', { timeout: 15_000 })
    await expect(
      page.locator('[data-testid="import-movement-error"][data-row="3"][data-code="import_movement_account_unknown"]'),
    ).toBeVisible()
    await expect(
      page.locator('[data-testid="import-movement-error"][data-row="4"][data-field="type"][data-code="import_movement_type_invalid"]'),
    ).toBeVisible()
    await expect(
      page.locator('[data-testid="import-movement-error"][data-row="4"][data-field="amount"][data-code="import_amount_invalid"]'),
    ).toBeVisible()
    await expect(page.getByTestId('import-create-button')).toBeDisabled()
    expect(sql(`select count(*) from transactions where user_id = '${userId}'`)).toBe(before)
    expect(errors).toEqual([])
  })

  test('exportar a Excel descarga las cuentas y todos sus movimientos', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openImport(page)

    const downloadPromise = page.waitForEvent('download')
    await page.getByTestId('export-workbook-button').click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe(`ybank-datos-${today}.xlsx`)

    const chunks: Buffer[] = []
    for await (const chunk of await download.createReadStream()) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer)
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Cuentas', 'Movimientos'])

    const accountRows: string[] = []
    wb.getWorksheet('Cuentas')?.eachRow((r) => accountRows.push(String(r.getCell(1).value ?? '')))
    expect(accountRows).toContain(ACCOUNT)

    let mine = 0
    wb.getWorksheet('Movimientos')?.eachRow((r, idx) => {
      if (idx > 1 && String(r.getCell(2).value ?? '') === ACCOUNT) mine += 1
    })
    expect(String(mine)).toBe(
      sql(`select count(*) from transactions t join accounts a on a.id = t.account_id
           where a.user_id = '${userId}' and a.name = '${ACCOUNT}'`),
    )
    expect(errors).toEqual([])
  })
})
