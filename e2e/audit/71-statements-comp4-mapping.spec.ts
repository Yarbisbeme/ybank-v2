import { expect, test, type Page } from '@playwright/test'
import * as XLSX from 'xlsx'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Component 4 — Live tactile column mapping over flat canvas ledger:
// - Auto-detected spreadsheet -> editorial count hero, 3-column rail aligned above 5 flat rows,
//   inline tray closed, 0 [data-changed], 0 native <select>, CTA above the fold on 1280px & 390px.
// - "Control con juego" -> touching a column slot highlights that live column across sample rows,
//   opens SearchSelect controls right above rows, switches workbook sheets live, preserves "Ajustar columnas"
//   entry from Cotejo, and toggles skipped invalid row details.
// - 0 valid rows -> hides rail, opens full tray automatically, shows honest EmptyState, disables CTA,
//   hides "Recordaremos estas columnas".
// - Mobile 390px + persisted dark mode verified with zero horizontal overflow.

const PREFIX = 'Comp4QA'
const POPULAR_ACC = `${PREFIX} Popular DOP`

let userId = ''
let prevTheme = 'light'
let accountId = ''
let d1Csv = ''
let d2Csv = ''
let d3Csv = ''

function cleanup() {
  if (!userId) return
  const ids = `(select id from accounts where user_id = '${userId}' and name like '${PREFIX}%')`
  sql(`delete from statement_imports where account_id in ${ids}`)
  sql(`delete from transactions where account_id in ${ids}`)
  sql(`delete from accounts where id in ${ids}`)
}

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  prevTheme = sql(`select coalesce(theme_preference, 'light') from profiles where id = '${userId}'`) || 'light'
  sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)

  cleanup()

  accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where name = 'Banco Popular' limit 1), '${POPULAR_ACC}', 'checking', 'DOP', 45000.00, 45000.00, '6120')
    returning id`).split('\n')[0]
  sql(`update accounts set created_at = '2026-09-01T00:00:00Z' where id = '${accountId}'`)

  d1Csv = sql(`select to_char((public.today_rd() - interval '3 days')::date, 'DD/MM/YYYY')`)
  d2Csv = sql(`select to_char((public.today_rd() - interval '2 days')::date, 'DD/MM/YYYY')`)
  d3Csv = sql(`select to_char((public.today_rd() - interval '1 day')::date, 'DD/MM/YYYY')`)
}

function buildPopularWorkbook(): Buffer {
  const wb = XLSX.utils.book_new()

  const movimientosRows = [
    ['Banco Popular Dominicano', '', '', ''],
    ['Cuenta Corriente •••• 6120', '', '', ''],
    ['Fecha Posteo', 'Descripción', 'Débito', 'Crédito'],
    [d3Csv, 'SUPERMERCADO NACIONAL LOPEZ DE VEGA', '2450.00', ''],
    [d2Csv, 'REEMBOLSO VIATICOS OFICINA', '', '3200.00'],
    [d1Csv, 'TRASPASO A BHD', '5000.00', ''],
    [d1Csv, 'IMP. DGII TRANSFERENCIA', '7.50', ''],
    [d1Csv, 'ALMUERZO EL CONUCO', '650.00', ''],
    [d1Csv, 'FARMACIA CAROL CHURCHILL', '980.00', ''],
    ['SIN-FECHA', 'TOTAL DEL PERIODO', '9087.50', '3200.00'],
  ]
  const resumenRows = [
    ['Fecha', 'Descripción', 'Monto'],
    [d3Csv, 'DEPOSITO NOMINA QUINCENAL', '42500.00'],
    [d2Csv, 'EDESUR ENERGIA ELECTRICA', '-3140.00'],
    [d1Csv, 'ESTACION SHELL TIRADENTES', '-2000.00'],
  ]

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(movimientosRows), 'Movimientos')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(resumenRows), 'Resumen')

  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
}

async function selectSearchOption(page: Page, triggerLabel: RegExp, optionText: string) {
  const combo = page.getByRole('combobox', { name: triggerLabel })
  await combo.click()
  await page.getByRole('option', { name: optionText, exact: false }).first().click()
}

test.describe.serial('Componente 4 — Mapeo táctil de Excel/CSV sobre libreta plana', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => {
    cleanup()
    if (userId) {
      sql(`update profiles set theme_preference = '${prevTheme}' where id = '${userId}'`)
    }
  })

  test('S1–S4: detección limpia, riel interactivo con spotlight, vacío honesto, móvil 390 px y tema oscuro', async ({
    page,
  }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await signIn(page)

    await page.goto(`/accounts/import?accountId=${accountId}`)
    await page.evaluate(() => localStorage.clear())

    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'Estado_Popular_Nov2026.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: buildPopularWorkbook(),
    })

    // S1: Auto-detected view -> editorial hero, tactile rail, 5 flat rows, tray closed, 0 [data-changed], CTA visible
    await expect(page.getByTestId('statement-mapping')).toBeVisible()
    await expect(page.getByTestId('mapping-hero-title')).toHaveText('6 movimientos listos')
    await expect(page.getByTestId('mapping-column-rail')).toBeVisible()
    await expect(page.getByTestId('mapping-editor-tray')).toHaveCount(0)
    await expect(page.getByTestId('statement-mapping-row')).toHaveCount(5)
    expect(await page.locator('[data-changed]').count()).toBe(0)
    expect(await page.locator('main select').count()).toBe(0)

    // The header's mark is the account's card in miniature (owner, 2026-12-09), and no bank logo is
    // repeated anywhere on the page.
    await expect(page.getByTestId('statement-compact-header').getByTestId('statement-card-mark')).toHaveCount(1)
    expect(await page.locator('main img').count()).toBe(0)

    const compareBtn = page.getByTestId('mapping-compare-btn')
    await expect(compareBtn).toBeEnabled()
    const desktopCtaBox = await compareBtn.boundingBox()
    expect(desktopCtaBox).not.toBeNull()
    expect(desktopCtaBox!.y + desktopCtaBox!.height).toBeLessThanOrEqual(900)

    await snap(page, '148-comp4-detected-desktop-light', errors)

    // S2: Touching Montos illuminates amount column across all 5 rows and opens tray right above them
    await page.getByTestId('mapping-col-amount').click()
    const tray = page.getByTestId('mapping-editor-tray')
    await expect(tray).toBeVisible()
    await expect(page.getByTestId('mapping-spotlight-hint')).toBeVisible()
    await expect(
      page.locator('[data-testid="statement-mapping-row"] [data-col="amount"][data-spotlight="true"]'),
    ).toHaveCount(5)

    const trayBox = await tray.boundingBox()
    const firstRowBox = await page.getByTestId('statement-mapping-row').first().boundingBox()
    expect(trayBox).not.toBeNull()
    expect(firstRowBox).not.toBeNull()
    expect(trayBox!.y + trayBox!.height).toBeLessThanOrEqual(firstRowBox!.y)

    await page.getByTestId('mapping-skipped-toggle').click()
    await expect(page.getByTestId('mapping-skipped-list')).toContainText('TOTAL DEL PERIODO')
    await snap(page, '149-comp4-editing-desktop-light', errors)

    // Switch workbook sheet to Resumen -> count & rows update live, then switch back to Movimientos
    await page.getByRole('radio', { name: 'Resumen', exact: true }).click()
    await expect(page.getByTestId('mapping-hero-title')).toHaveText('3 movimientos listos')
    await expect(page.getByTestId('statement-mapping-row')).toHaveCount(3)
    await page.getByRole('radio', { name: 'Movimientos', exact: true }).click()
    await expect(page.getByTestId('mapping-hero-title')).toHaveText('6 movimientos listos')

    // Go to Cotejo (saves column map), reload /accounts/import & re-upload -> auto-maps -> click "Ajustar columnas" -> tray opens automatically
    await compareBtn.click()
    await expect(page.getByTestId('statement-review-step')).toBeVisible()
    await page.goto(`/accounts/import?accountId=${accountId}`)
    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'Estado_Popular_Nov2026.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: buildPopularWorkbook(),
    })
    await expect(page.getByTestId('statement-review-step')).toBeVisible()
    await page.getByRole('button', { name: 'Ajustar columnas' }).click()
    await expect(page.getByTestId('statement-mapping')).toBeVisible()
    await expect(page.getByTestId('mapping-editor-tray')).toBeVisible()

    // S3: Pick invalid date column ("Descripción") -> 0 valid rows, hides rail, disables CTA, omits memory note
    await page.getByTestId('mapping-col-date').click()
    await selectSearchOption(page, /^Columna de fecha$/i, 'Descripción')
    await expect(page.getByTestId('mapping-hero-title')).toHaveText('Sin movimientos legibles')
    await expect(page.getByTestId('mapping-column-rail')).toHaveCount(0)
    await expect(page.getByTestId('mapping-editor-tray')).toBeVisible()
    await expect(page.getByTestId('statement-mapping-empty')).toBeVisible()
    await expect(compareBtn).toBeDisabled()
    await expect(page.getByText(/Recordaremos estas columnas/i)).toHaveCount(0)
    await snap(page, '150-comp4-empty-desktop-light', errors)

    // Restore valid date column -> sample & CTA come back cleanly
    await selectSearchOption(page, /^Columna de fecha$/i, 'Fecha Posteo')
    await expect(page.getByTestId('mapping-hero-title')).toHaveText('6 movimientos listos')
    await expect(page.getByTestId('statement-mapping-row')).toHaveCount(5)
    await expect(compareBtn).toBeEnabled()

    // S4a: Close tray and inspect mobile 390px light (zero overflow, CTA above mobile bottom bar)
    await page.getByTestId('mapping-tray-done').click()
    await expect(page.getByTestId('mapping-editor-tray')).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    const overflowMobileLight = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflowMobileLight).toBeLessThanOrEqual(0)
    const mobileCtaBox = await compareBtn.boundingBox()
    expect(mobileCtaBox).not.toBeNull()
    expect(mobileCtaBox!.y + mobileCtaBox!.height).toBeLessThan(788)
    await snap(page, '151-comp4-detected-mobile-light', errors)

    // S4b: Persist dark mode in Postgres, reload desktop 1280px & test Fecha editing
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.evaluate(() => localStorage.clear())
    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'Estado_Popular_Nov2026.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: buildPopularWorkbook(),
    })
    await expect(page.getByTestId('statement-mapping')).toBeVisible()
    await page.getByTestId('mapping-col-date').click()
    await expect(
      page.locator('[data-testid="statement-mapping-row"] [data-col="date"][data-spotlight="true"]'),
    ).toHaveCount(5)
    await snap(page, '152-comp4-editing-desktop-dark', errors)

    // S4c: Mobile 390px dark editing -> editor tray stays above rows, 0 horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByTestId('mapping-col-amount').click()
    const mobileTrayBox = await page.getByTestId('mapping-editor-tray').boundingBox()
    const mobileRowBox = await page.getByTestId('statement-mapping-row').first().boundingBox()
    expect(mobileTrayBox).not.toBeNull()
    expect(mobileRowBox).not.toBeNull()
    expect(mobileTrayBox!.y + mobileTrayBox!.height).toBeLessThanOrEqual(mobileRowBox!.y)
    const overflowMobileDark = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflowMobileDark).toBeLessThanOrEqual(0)
    await snap(page, '153-comp4-editing-mobile-dark', errors)

    expect(errors).toEqual([])
  })
})
