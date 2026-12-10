import { expect, test, type Page } from '@playwright/test'
import { BHD_SAVINGS } from '../../src/features/statements/core/pdf/__fixtures__/statements'
import { withStatementDigits } from './statement-digits'
import { auditUser, balanceOf, signIn, snap, sql, watch } from './helpers'

// Component 3 — Honest closing confirmation paired with updated YCard:
// - Reconciled exact match -> .ink-band + --lime AchievementBadge + YMark in theme blue (text-action, NEVER white),
//   0 [data-changed], 1 single bank logo (inside YCard), no duplicate StatementAccountHeader.
// - No closing balance (CSV/Excel) -> calm --credit surface, 0 --lime, honest note.
// - Non-zero difference -> --pending surface + exact gap amount, 0 --lime, matches Postgres balance.
// - Verified in desktop light/dark (persisted theme_preference) and mobile 390px light/dark.

const PREFIX = 'Comp3QA'
const BHD_EXACT = `${PREFIX} BHD Exact`
const BHD_DIFF = `${PREFIX} BHD Diff`
const BHD_DARK = `${PREFIX} BHD Dark`
const POPULAR_CSV = `${PREFIX} Popular CSV`

let userId = ''
let prevTheme = 'light'
let bhdExactId = ''
let bhdDiffId = ''
let bhdDarkId = ''
let popularCsvId = ''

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

  const insertAcc = (institution: string, name: string, last4: string) => {
    const id = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
      values ('${userId}', (select id from institutions where name = '${institution}' limit 1), '${name}', 'savings', 'DOP', 1000.00, 1000.00, '${last4}')
      returning id`).split('\n')[0]
    sql(`update accounts set created_at = '2026-09-01T00:00:00Z' where id = '${id}'`)
    return id
  }

  bhdExactId = insertAcc('Banco BHD', BHD_EXACT, '4821')
  bhdDiffId = insertAcc('Banco BHD', BHD_DIFF, '4822')
  bhdDarkId = insertAcc('Banco BHD', BHD_DARK, '4823')
  popularCsvId = insertAcc('Banco Popular', POPULAR_CSV, '6120')
}

// The PDF decides its account by its digits: each file carries the digits of the account it is for.
async function installBhdPdfReader(page: Page) {
  await page.addInitScript(
    (byFile) => {
      ;(window as unknown as { __ybankTestPdfReader?: unknown }).__ybankTestPdfReader = async (file: File) =>
        /diff/.test(file.name) ? byFile.diff : /dark/.test(file.name) ? byFile.dark : byFile.exact
    },
    {
      exact: withStatementDigits(BHD_SAVINGS, 'bhd', '4821'),
      diff: withStatementDigits(BHD_SAVINGS, 'bhd', '4822'),
      dark: withStatementDigits(BHD_SAVINGS, 'bhd', '4823'),
    },
  )
}

function buildPopularCsv(): Buffer {
  return Buffer.from(
    [
      'Fecha,Descripción,Monto',
      '2026-11-10,SUPERMERCADO NACIONAL,-250.00',
    ].join('\n'),
    'utf8',
  )
}

test.describe.serial('Componente 3 — Confirmación honesta con logro --lime y YCard actualizada', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => {
    cleanup()
    if (userId) {
      sql(`update profiles set theme_preference = '${prevTheme}' where id = '${userId}'`)
    }
  })

  test('S1: cuadra exacto -> .ink-band + --lime + YMark azul (text-action) + YCard actualizada con 1 solo logo', async ({
    page,
  }) => {
    const errors = watch(page)
    await installBhdPdfReader(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)

    await page.goto(`/accounts/import?accountId=${bhdExactId}`)
    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'estado-bhd-nov-2026.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 bhd exact', 'utf8'),
    })

    await expect(page.getByTestId('statement-apply-btn')).toBeVisible()
    await page.getByTestId('statement-apply-btn').click()

    const panel = page.getByTestId('statement-confirm-panel')
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('data-outcome', 'reconciled')
    await expect(page.getByTestId('statement-confirm-badge')).toContainText('Corte conciliado')

    // YMark must keep the app's blue action tone (never white)
    const ymarkSvg = page.getByTestId('statement-confirm-ymark').locator('svg')
    await expect(ymarkSvg).toHaveClass(/\btext-action\b/)
    await expect(ymarkSvg).not.toHaveClass(/\btext-white\b/)

    // Single bank logo only (inside updated YCard) and no duplicate compact header above
    await expect(page.getByTestId('statement-compact-header')).toHaveCount(0)
    await expect(page.getByTestId('statement-confirm-card-stage')).toBeVisible()
    expect(await page.locator('main img').count()).toBeLessThanOrEqual(1)
    expect(await page.locator('[data-changed]').count()).toBe(0)

    expect(balanceOf(BHD_EXACT)).toBeCloseTo(1300, 2)
    await expect(page.getByTestId('statement-confirm-balance')).toContainText('1,300.00')
    await expect(page.getByTestId('statement-confirm-card-stage')).toContainText('1,300.00')

    await snap(page, '142-comp3-reconciled-desktop-light', errors)

    // Mobile 390px light check on the live confirm screen
    await page.setViewportSize({ width: 390, height: 844 })
    const overflowLight = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflowLight).toBeLessThanOrEqual(0)
    await snap(page, '145-comp3-reconciled-mobile-light', errors)

    await page.setViewportSize({ width: 1280, height: 860 })
    await page.getByTestId('statement-confirm-go-account').click()
    await expect(page).toHaveURL(new RegExp(`/accounts\\?accountId=${bhdExactId}`))
    expect(errors).toEqual([])
  })

  test('S2: hoja CSV sin saldo final -> superficie neutra sin --lime y nota honesta', async ({
    page,
  }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)

    await page.goto(`/accounts/import?accountId=${popularCsvId}`)
    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'movimientos_popular.csv',
      mimeType: 'text/csv',
      buffer: buildPopularCsv(),
    })

    await page.getByRole('button', { name: 'Comparar con YBank' }).click()
    await expect(page.getByTestId('statement-apply-btn')).toBeVisible()
    await page.getByTestId('statement-apply-btn').click()

    const panel = page.getByTestId('statement-confirm-panel')
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('data-outcome', 'no_closing')
    await expect(page.getByTestId('statement-confirm-badge')).toHaveCount(0)
    await expect(panel).toContainText('Esta hoja no incluía saldo de cierre')
    expect(balanceOf(POPULAR_CSV)).toBeCloseTo(750, 2)
    await expect(page.getByTestId('statement-confirm-balance')).toContainText('750.00')

    await snap(page, '143-comp3-no-closing-desktop-light', errors)

    await page.getByTestId('statement-confirm-import-another').click()
    await expect(page.getByTestId('statement-dropzone')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('S3: diferencia frente al banco -> aviso --pending sin --lime y saldo real en BD', async ({
    page,
  }) => {
    const errors = watch(page)
    await installBhdPdfReader(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)

    await page.goto(`/accounts/import?accountId=${bhdDiffId}`)
    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'estado-bhd-diff.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 bhd diff', 'utf8'),
    })

    // Uncheck PAGO DEMO (200) -> balanceAfter becomes 1500 vs closing 1300 (gap 200)
    await expect(page.getByTestId('statement-apply-btn')).toBeVisible()
    await page.getByRole('checkbox', { name: /PAGO DEMO/i }).uncheck()
    await page.getByTestId('statement-apply-btn').click()

    const panel = page.getByTestId('statement-confirm-panel')
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute('data-outcome', 'difference')
    await expect(page.getByTestId('statement-confirm-badge')).toHaveCount(0)
    await expect(page.getByTestId('statement-confirm-difference')).toContainText('200.00')
    expect(balanceOf(BHD_DIFF)).toBeCloseTo(1500, 2)
    await expect(page.getByTestId('statement-confirm-balance')).toContainText('1,500.00')

    await snap(page, '144-comp3-difference-desktop-light', errors)
    expect(errors).toEqual([])
  })

  test('S4: tema oscuro persistido en escritorio y móvil 390px con cero desborde', async ({
    page,
  }) => {
    const errors = watch(page)
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await installBhdPdfReader(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)

    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.goto(`/accounts/import?accountId=${bhdDarkId}`)
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)

    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'estado-bhd-dark.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 bhd dark', 'utf8'),
    })

    await expect(page.getByTestId('statement-apply-btn')).toBeVisible()
    await page.getByTestId('statement-apply-btn').click()

    await expect(page.getByTestId('statement-confirm-panel')).toHaveAttribute(
      'data-outcome',
      'reconciled',
    )
    await snap(page, '146-comp3-reconciled-desktop-dark', errors)

    await page.setViewportSize({ width: 390, height: 844 })
    const overflowDark = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflowDark).toBeLessThanOrEqual(0)
    await snap(page, '147-comp3-reconciled-mobile-dark', errors)

    expect(errors).toEqual([])
  })
})
