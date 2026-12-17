import { expect, test, type Page } from '@playwright/test'
import { APAP_SAVINGS, BHD_SAVINGS } from '../../src/features/statements/core/pdf/__fixtures__/statements'
import { withStatementDigits } from './statement-digits'
import { auditUser, openImportChoices, signIn, snap, sql, watch } from './helpers'

// Component 2 — Direct entry from /accounts + integrated single-line header + contextual upload fallback:
// - Choosing the statement in the "Importar" sheet on /accounts opens the OS file picker without leaving /accounts on cancel.
// - Choosing a BHD PDF without password lands straight into Cotejo under the 1-line tinted header.
// - Choosing a password-protected APAP PDF lands straight into the inline password envelope alongside "Cortes anteriores".
// - Direct entry / fallback shows contextual copy (PDF vs Excel/CSV), border-dashed dropzone, zero logo strips,
//   real prior statement history from Postgres, and accessible 10-account search inside "Cambiar".
// - Zero "Volver a Cuentas", zero loose "Importar estado" <h1>, zero load animations ([data-changed]),
//   and zero horizontal overflow at 390px light & dark.

const PREFIX = 'Comp2QA'
const RIGHT_PWD = 'clave-comp2-9876'
const WRONG_PWD = '00000000'

interface SeededAccount {
  id: string
  name: string
  last4: string
}

let userId = ''
let prevTheme = 'light'
const seeded: Record<string, SeededAccount> = {}

const ACCOUNT_SPECS = [
  { key: 'bhd', institution: 'Banco BHD', name: `${PREFIX} Nómina BHD`, type: 'savings', currency: 'DOP', last4: '4821' },
  { key: 'apap', institution: 'Asociación Popular (APAP)', name: `${PREFIX} Ahorros APAP`, type: 'savings', currency: 'DOP', last4: '3094' },
  { key: 'lafise', institution: 'Banco Lafise', name: `${PREFIX} Visa LAFISE`, type: 'credit_card', currency: 'USD', last4: '9102' },
  { key: 'qik', institution: 'Qik Banco Digital', name: `${PREFIX} Tarjeta Qik`, type: 'credit_card', currency: 'DOP', last4: '5518' },
  { key: 'scotia', institution: 'Scotiabank', name: `${PREFIX} Cuenta Scotiabank`, type: 'checking', currency: 'DOP', last4: '7731' },
  { key: 'popular', institution: 'Banco Popular', name: `${PREFIX} Cuenta Popular`, type: 'savings', currency: 'DOP', last4: '6120' },
  { key: 'banreservas', institution: 'Banreservas', name: `${PREFIX} Ahorro Banreservas`, type: 'savings', currency: 'DOP', last4: '1184' },
  { key: 'banesco', institution: 'Banesco', name: `${PREFIX} Dólares Banesco`, type: 'checking', currency: 'USD', last4: '8840' },
  { key: 'santacruz', institution: 'Banco Santa Cruz', name: `${PREFIX} Visa Santa Cruz`, type: 'credit_card', currency: 'DOP', last4: '4409' },
  { key: 'promerica', institution: 'Banco Promerica', name: `${PREFIX} Cuenta Promerica`, type: 'savings', currency: 'DOP', last4: '2317' },
] as const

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

  for (const spec of ACCOUNT_SPECS) {
    const id = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
      values (
        '${userId}',
        (select id from institutions where name = '${spec.institution}' limit 1),
        '${spec.name}',
        '${spec.type}',
        '${spec.currency}',
        10000.00,
        10000.00,
        '${spec.last4}'
      )
      returning id`).split('\n')[0]
    sql(`update accounts set created_at = '2026-09-01T00:00:00Z' where id = '${id}'`)
    seeded[spec.key] = { id, name: spec.name, last4: spec.last4 }
  }

  // Real prior statement history on BHD
  sql(`insert into statement_imports (user_id, account_id, bank_code, source_format, period_start, period_end, currency, status, lines_added, lines_matched, applied_at)
    values
      ('${userId}', '${seeded.bhd.id}', 'bhd', 'pdf', '2026-10-01', '2026-10-31', 'DOP', 'applied', 28, 3, '2026-11-02T12:00:00Z'),
      ('${userId}', '${seeded.bhd.id}', 'bhd', 'xlsx', '2026-09-01', '2026-09-30', 'DOP', 'applied', 24, 2, '2026-10-02T12:00:00Z')`)
}

async function installTestPdfReader(page: Page) {
  await page.addInitScript(
    ({ bhdItems, apapItems, rightPwd, wrongPwd }) => {
      ;(window as unknown as { __ybankTestPdfReader?: unknown }).__ybankTestPdfReader = async (
        file: File,
        options?: { password?: string },
      ) => {
        if (/apap/i.test(file.name)) {
          if (!options?.password) {
            throw { code: 'password_required' }
          }
          if (options.password === wrongPwd || options.password !== rightPwd) {
            throw { code: 'wrong_password' }
          }
          return apapItems
        }
        return bhdItems
      }
    },
    {
      // The PDF decides its account by its digits: these carry the seeded accounts' digits.
      bhdItems: withStatementDigits(BHD_SAVINGS, 'bhd', '4821'),
      apapItems: withStatementDigits(APAP_SAVINGS, 'apap', '3094'),
      rightPwd: RIGHT_PWD,
      wrongPwd: WRONG_PWD,
    },
  )
}

test.describe.serial('Componente 2 — Entrada directa desde /accounts y cabecera integrada', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => {
    cleanup()
    if (userId) {
      sql(`update profiles set theme_preference = '${prevTheme}' where id = '${userId}'`)
    }
  })

  test('S1-S2: entrada directa desde /accounts (PDF BHD sin clave entra a Cotejo; cancelar conserva la pantalla)', async ({
    page,
  }) => {
    const errors = watch(page)
    await installTestPdfReader(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)

    await page.goto(`/accounts?accountId=${seeded.bhd.id}`)
    const importBtn = page.getByTestId('accounts-import-statement')
    await expect(page.getByTestId('accounts-import')).toBeVisible()

    // S2: Opening the file chooser without picking a file leaves the user on /accounts
    await openImportChoices(page)
    const [chooserCancel] = await Promise.all([
      page.waitForEvent('filechooser'),
      importBtn.click(),
    ])
    await chooserCancel.setFiles([])
    await expect(page).toHaveURL(new RegExp(`/accounts\\?accountId=${seeded.bhd.id}`))

    // S1: Choosing a BHD PDF without password jumps straight into Cotejo with the 1-line header
    await expect(page.getByTestId('sheet-panel')).toHaveCount(0)
    await openImportChoices(page)
    const [chooserBhd] = await Promise.all([
      page.waitForEvent('filechooser'),
      importBtn.click(),
    ])
    await chooserBhd.setFiles({
      name: 'estado-bhd-nov-2026.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 bhd mock', 'utf8'),
    })

    await page.waitForURL(new RegExp(`/accounts/import\\?accountId=${seeded.bhd.id}`))
    await expect(page.getByTestId('statement-apply-btn')).toBeVisible()
    await expect(page.getByTestId('statement-header-title')).toHaveText(seeded.bhd.name)
    await expect(page.getByTestId('statement-header-last4')).toContainText(seeded.bhd.last4)
    await expect(page.getByTestId('statement-header-sub')).toHaveAttribute('data-kind', 'period')
    await expect(page.getByText(/Volver a Cuentas/i)).toHaveCount(0)
    expect(await page.locator('[data-changed]').count()).toBe(0)

    await snap(page, '135-comp2-direct-review-desktop-light', errors)
    expect(errors).toEqual([])
  })

  test('S3: PDF protegido desde /accounts entra directo al sobre de clave con Cortes anteriores al lado', async ({
    page,
  }) => {
    const errors = watch(page)
    await installTestPdfReader(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)

    await page.goto(`/accounts?accountId=${seeded.apap.id}`)
    const importBtn = page.getByTestId('accounts-import-statement')
    await openImportChoices(page)
    const [chooserApap] = await Promise.all([
      page.waitForEvent('filechooser'),
      importBtn.click(),
    ])
    await chooserApap.setFiles({
      name: 'estado-apap-nov-2026.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 apap locked mock', 'utf8'),
    })

    await page.waitForURL(new RegExp(`/accounts/import\\?accountId=${seeded.apap.id}`))
    await expect(page.getByTestId('statement-password-form')).toBeVisible()
    await expect(page.getByTestId('statement-history')).toBeVisible()
    await expect(page.getByTestId('statement-header-title')).toHaveText(seeded.apap.name)
    await expect(page.getByTestId('statement-password-input')).toBeFocused()

    await snap(page, '136-comp2-password-desktop-light', errors)

    await page.getByTestId('statement-password-input').fill(WRONG_PWD)
    await page.getByTestId('statement-password-submit').click()
    await expect(page.getByTestId('statement-password-error')).toBeVisible()
    await expect(page.getByTestId('statement-password-input')).toBeFocused()

    await page.getByTestId('statement-password-input').fill(RIGHT_PWD)
    await page.getByTestId('statement-password-submit').click()
    await expect(page.getByTestId('statement-apply-btn')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('S4-S6: respaldo contextual (PDF vs Excel/CSV), border-dashed, Cambiar entre 10 cuentas sin logos repetidos, móvil 390px y oscuro real', async ({
    page,
  }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)

    // S4: Popular (no direct PDF) -> Excel/CSV contextual copy + dashed border + single logo
    await page.goto(`/accounts/import?accountId=${seeded.popular.id}`)
    await expect(page.getByTestId('statement-header-title')).toHaveText(seeded.popular.name)
    await expect(page.getByText(/Volver a Cuentas/i)).toHaveCount(0)
    expect(await page.locator('[data-changed]').count()).toBe(0)

    const dropzone = page.getByTestId('statement-dropzone')
    await expect(dropzone).toHaveAttribute('data-format', 'spreadsheet')
    await expect(dropzone.getByTestId('statement-drag-hint')).toBeVisible()
    const borderStyle = await dropzone.evaluate((el) => getComputedStyle(el).borderTopStyle)
    expect(borderStyle).toBe('dashed')
    expect(await dropzone.locator('img').count()).toBe(0)
    expect(await page.getByTestId('statement-history').locator('img').count()).toBe(0)

    // Switch among 10+ accounts using "Cambiar" keyboard search without repeating bank logos
    await page.getByTestId('statement-change-account').click()
    const switcher = page.getByTestId('statement-account-switcher')
    await expect(switcher).toBeVisible()
    expect(await switcher.locator('img').count()).toBe(0)
    expect(await switcher.getByTestId('statement-account-option').count()).toBeGreaterThanOrEqual(10)

    await snap(page, '137-comp2-switcher-10accounts-light', errors)

    const searchInput = page.getByTestId('statement-account-search')
    await expect(searchInput).toBeFocused()
    await searchInput.fill('4821')
    await expect(switcher.getByTestId('statement-account-option')).toHaveCount(1)
    await searchInput.press('Enter')

    // S5: Switched to BHD -> PDF copy + 2 seeded rows in Cortes anteriores
    await expect(page.getByTestId('statement-header-title')).toHaveText(seeded.bhd.name)
    await expect(dropzone).toHaveAttribute('data-format', 'pdf')
    await expect(page.getByTestId('statement-history-row')).toHaveCount(2)
    expect(await page.locator('[data-changed]').count()).toBe(0)

    await snap(page, '138-comp2-fallback-bhd-desktop-light', errors)

    // Scotiabank with zero imports -> empty history message
    await page.getByTestId('statement-change-account').click()
    await page.getByTestId('statement-account-search').fill('7731')
    await page.getByTestId('statement-account-search').press('Enter')
    await expect(page.getByTestId('statement-header-title')).toHaveText(seeded.scotia.name)
    await expect(page.getByTestId('statement-history-empty')).toContainText(seeded.scotia.name)

    // Mobile 390px light -> zero overflow, "o arrástralo aquí" hidden
    await page.goto(`/accounts/import?accountId=${seeded.bhd.id}`)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByTestId('statement-header-title')).toHaveText(seeded.bhd.name)
    await expect(dropzone.getByTestId('statement-drag-hint')).toBeHidden()
    const overflowLight = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflowLight).toBeLessThanOrEqual(0)
    await snap(page, '139-comp2-fallback-mobile-light', errors)

    // Real persisted dark mode in desktop + 390px mobile
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.setViewportSize({ width: 1280, height: 860 })
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(page.getByTestId('statement-header-title')).toHaveText(seeded.bhd.name)
    await snap(page, '140-comp2-fallback-desktop-dark', errors)

    await page.setViewportSize({ width: 390, height: 844 })
    const overflowDark = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflowDark).toBeLessThanOrEqual(0)
    await snap(page, '141-comp2-fallback-mobile-dark', errors)

    expect(errors).toEqual([])
  })
})
