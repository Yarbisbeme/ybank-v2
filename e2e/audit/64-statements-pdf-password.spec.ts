import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { APAP_SAVINGS, BHD_SAVINGS } from '../../src/features/statements/core/pdf/__fixtures__/statements'
import type { PdfTextItem } from '../../src/features/statements/core/pdf/text-rows'
import { auditUser, sql, signIn, watch } from './helpers'

// Statements Phase C (docs/propuestas/importar-estados-de-cuenta.md §5.1, §7):
// - Encrypted PDF triggers inline "Clave del estado" form (never visible before password_required)
// - Wrong password shows pdfWrongPassword while preserving file, typed text, and focus
// - Correct password decrypts in memory -> review screen without storing/sending the password
// - APAP (no_opening_balance) shows calm ink-2 note; BHD (totals_mismatch + unreadable_line) shows pending notice
// - Uses data-testid selectors per ybank-design E2E rules. Requires 01.

const APAP_ACCOUNT = 'Ahorro APAP QA'
const BHD_ACCOUNT = 'Ahorro BHD QA'
const WRONG_PWD = '00112345678'
const RIGHT_PWD = 'clave-demo-9876'
const CAPTURE_DIR = process.env.STATEMENTS_PHASE_C_CAPTURE_DIR

// BHD sample with one unparseable line and a mismatched closing balance so readBhdSavings emits both warnings.
const BHD_MISMATCH_ITEMS: PdfTextItem[] = [
  ...BHD_SAVINGS.map((item) =>
    item.y === 531 && item.text === '1,300.00' ? { ...item, text: '1,999.00' } : item,
  ),
  { page: 1, x: 55, y: 425, text: '2026-11-22' },
  { page: 1, x: 121, y: 425, text: 'R0003' },
  { page: 1, x: 180, y: 425, text: 'LINEA SIN MONTO' },
  { page: 1, x: 510, y: 425, text: '1,999.00' },
]

let userId = ''
let prevTheme = 'light'
let apapId = ''
let bhdId = ''

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  prevTheme = sql(`select coalesce(theme_preference, 'light') from profiles where id = '${userId}'`) || 'light'
  sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)

  cleanup()

  apapId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where name ilike '%APAP%' limit 1), '${APAP_ACCOUNT}', 'savings', 'DOP', 1250.00, 1250.00, '9876')
    returning id`).split('\n')[0]
  sql(`update accounts set created_at = '2026-09-01T00:00:00Z' where id = '${apapId}'`)

  bhdId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where name = 'Banco BHD' limit 1), '${BHD_ACCOUNT}', 'savings', 'DOP', 1000.00, 1000.00, '0025')
    returning id`).split('\n')[0]
  sql(`update accounts set created_at = '2026-09-01T00:00:00Z' where id = '${bhdId}'`)
}

function cleanup() {
  if (!userId) return
  const ids = `(select id from accounts where user_id = '${userId}' and name in ('${APAP_ACCOUNT}', '${BHD_ACCOUNT}'))`
  sql(`delete from statement_imports where account_id in ${ids}`)
  sql(`delete from transactions where account_id in ${ids}`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${APAP_ACCOUNT}', '${BHD_ACCOUNT}')`)
}

async function installTestPdfReader(page: Page) {
  await page.addInitScript(
    ({ apapItems, bhdItems, wrongPwd, rightPwd }) => {
      ;(window as unknown as { __ybankTestPdfReader?: unknown }).__ybankTestPdfReader = async (
        file: File,
        options?: { password?: string },
      ) => {
        if (/bhd/i.test(file.name)) {
          if (!options?.password) {
            throw { code: 'password_required' }
          }
          if (options.password !== rightPwd) {
            throw { code: 'wrong_password' }
          }
          return bhdItems
        }

        if (!options?.password) {
          throw { code: 'password_required' }
        }
        if (options.password === wrongPwd || options.password !== rightPwd) {
          throw { code: 'wrong_password' }
        }
        return apapItems
      }
    },
    {
      apapItems: APAP_SAVINGS,
      bhdItems: BHD_MISMATCH_ITEMS,
      wrongPwd: WRONG_PWD,
      rightPwd: RIGHT_PWD,
    },
  )
}

async function saveCapture(page: Page, filename: string) {
  if (!CAPTURE_DIR) return
  mkdirSync(CAPTURE_DIR, { recursive: true })
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.screenshot({ path: resolve(CAPTURE_DIR, filename), fullPage: false })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBe(0)
}

test.describe.serial('Estados de cuenta Fase C (clave del PDF y avisos)', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => {
    cleanup()
    if (userId) {
      sql(`update profiles set theme_preference = '${prevTheme}' where id = '${userId}'`)
    }
  })

  test('pide clave solo tras password_required, conserva texto y foco tras clave incorrecta, abre sin guardar ni enviar la clave y muestra nota APAP', async ({
    page,
  }) => {
    const errors = watch(page)
    const sentPayloads: string[] = []
    page.on('request', (req) => {
      sentPayloads.push(`${req.url()} ${req.postData() ?? ''}`)
    })

    await installTestPdfReader(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)
    await page.goto(`/accounts/import?accountId=${apapId}`)

    await expect(page.getByTestId('statement-select-file-btn')).toBeVisible()
    await expect(page.getByTestId('statement-password-form')).toHaveCount(0)

    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'Estado_APAP_Nov2026.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 mock', 'utf8'),
    })

    const pwdForm = page.getByTestId('statement-password-form')
    const pwdInput = page.getByTestId('statement-password-input')
    await expect(pwdForm).toBeVisible()
    await expect(page.getByTestId('statement-password-filename')).toHaveText('Estado_APAP_Nov2026.pdf')
    await expect(pwdInput).toBeFocused()
    await expect(pwdInput).toHaveAttribute('type', 'password')

    await saveCapture(page, '01-desktop-light-password.png')

    if (CAPTURE_DIR) {
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.setViewportSize({ width: 390, height: 844 })
      await saveCapture(page, '03-mobile-390-dark-password.png')
      await page.evaluate(() => document.documentElement.classList.remove('dark'))
      await page.setViewportSize({ width: 1280, height: 860 })
    }

    // Toggle password visibility cleanly
    await page.getByTestId('statement-password-toggle').click()
    await expect(pwdInput).toHaveAttribute('type', 'text')
    await page.getByTestId('statement-password-toggle').click()
    await expect(pwdInput).toHaveAttribute('type', 'password')

    // Wrong password: keeps file loaded, typed value, and focus
    await pwdInput.fill(WRONG_PWD)
    await page.getByTestId('statement-password-submit').click()
    await expect(page.getByTestId('statement-password-error')).toHaveText(
      'La clave no abre este estado. Revísala e inténtalo otra vez.',
    )
    await expect(pwdInput).toHaveValue(WRONG_PWD)
    await expect(pwdInput).toBeFocused()
    await expect(page.getByTestId('statement-password-filename')).toHaveText('Estado_APAP_Nov2026.pdf')

    if (CAPTURE_DIR) {
      await page.setViewportSize({ width: 390, height: 844 })
      await saveCapture(page, '02-mobile-390-light-wrong-password.png')
      await page.setViewportSize({ width: 1280, height: 860 })
    }

    // Correct password: opens preview with APAP calm no_opening_balance note and 3 lines
    await pwdInput.fill(RIGHT_PWD)
    await page.getByTestId('statement-password-submit').click()

    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('statement-password-form')).toHaveCount(0)
    await expect(page.getByTestId('statement-missing-row')).toHaveCount(3)
    await expect(page.getByTestId('statement-no-opening-note')).toHaveText(
      'Este estado no incluye saldo inicial; comparamos tus movimientos con el saldo final.',
    )
    await expect(page.getByTestId('statement-reading-warning')).toHaveCount(0)

    await saveCapture(page, '04-desktop-light-review-apap.png')

    // Ensure passwords never leaked into any network request or Web Storage
    expect(sentPayloads.some((p) => p.includes(WRONG_PWD) || p.includes(RIGHT_PWD))).toBe(false)
    const storageLeak = await page.evaluate(
      ({ wrong, right }) => {
        const dump = JSON.stringify({ local: localStorage, session: sessionStorage })
        return dump.includes(wrong) || dump.includes(right)
      },
      { wrong: WRONG_PWD, right: RIGHT_PWD },
    )
    expect(storageLeak).toBe(false)
    expect(errors).toEqual([])
  })

  test('aviso pendiente en BHD cuando totals_mismatch y líneas ilegibles ocurren juntos', async ({
    page,
  }) => {
    const errors = watch(page)
    await installTestPdfReader(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)
    await page.goto(`/accounts/import?accountId=${bhdId}`)

    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'Estado_BHD_Nov2026.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 mock bhd', 'utf8'),
    })

    await expect(page.getByTestId('statement-password-form')).toBeVisible()
    await page.getByTestId('statement-password-input').fill(RIGHT_PWD)
    await page.getByTestId('statement-password-submit').click()

    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 15_000 })
    const warning = page.getByTestId('statement-reading-warning')
    await expect(warning).toBeVisible()
    await expect(warning).toContainText('Los movimientos leídos no cuadran con los totales del PDF')
    await expect(warning).toContainText('no pudimos leer 1 línea')
    await expect(page.getByTestId('statement-no-opening-note')).toHaveCount(0)

    if (CAPTURE_DIR) {
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.setViewportSize({ width: 390, height: 844 })
      await page.getByTestId('statement-reading-warning').scrollIntoViewIfNeeded()
      await saveCapture(page, '05-mobile-390-dark-review-mismatch.png')
      await page.evaluate(() => document.documentElement.classList.remove('dark'))
      await page.setViewportSize({ width: 1440, height: 900 })
    }

    expect(errors).toEqual([])
  })
})
