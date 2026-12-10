import { expect, test, type Page } from '@playwright/test'
import { BHD_SAVINGS } from '../../src/features/statements/core/pdf/__fixtures__/statements'
import { auditUser, signIn, snap, sql, watch } from './helpers'
import { withStatementDigits } from './statement-digits'

// Phase D, component 1: the door (owner 2026-12-09, maqueta estados-fase-d/comp1).
//
//   Escenario: subo el PDF de la cuenta que tengo elegida → mi tarjeta, se mece, revisión, sin aviso
//   Escenario: subo el PDF de otra de mis cuentas → la cabecera pasa a ella y lo dice; nunca compara contra la elegida
//   Escenario: subo el PDF de una cuenta que no está en YBank → tarjeta por nacer, la cabecera lo dice
//   Escenario: es mía con otros dígitos → «Es de una cuenta que ya tengo» (el selector de la cabecera, sin marca)
//              → «Recordar que 9012 también es …» marcado → al aplicar, 9012 queda como alias (no como su débito)
//   Escenario: falla la comparación → la tarjeta queda quieta, «Intentar de nuevo», el archivo sigue elegido
//   Regla: la cabecera lleva la tarjeta en miniatura; nada se llena en este componente
//
// UI by data-testid; approved copy asserted on its own. Requires 01 (audit user).

const FOCUS = 'Puerta Scotia QA'
const BHD = 'Puerta BHD QA'
const NAMES = [FOCUS, BHD]

let ids: { userId: string; focus: string; bhd: string }

function setup() {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const names = NAMES.map((n) => `'${n}'`).join(', ')
  const accountsOf = `(select id from accounts where user_id = '${userId}' and name in (${names}))`
  sql(`delete from statement_imports where account_id in ${accountsOf}`)
  sql(`delete from transactions where account_id in ${accountsOf}`)
  sql(`delete from account_digit_aliases where account_id in ${accountsOf}`)
  sql(`delete from accounts where id in ${accountsOf}`)
  const insert = (institution: string, name: string, type: string, last4: string) =>
    sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
         values ('${userId}', (select id from institutions where name = '${institution}' limit 1), '${name}', '${type}', 'DOP', 1000, 1000, '${last4}')
         returning id`).split('\n')[0]
  const focus = insert('Scotiabank', FOCUS, 'checking', '5678')
  const bhd = insert('Banco BHD', BHD, 'savings', '4108')
  // Opened before the statement: its lines are new, so there is something to apply.
  sql(`update accounts set created_at = '2026-09-01T00:00:00Z' where id in ('${focus}', '${bhd}')`)
  return { userId, focus, bhd }
}

/** The test reader answers by file name and takes a moment, so the reading card can be seen. */
async function installReader(page: Page, failPreview = false) {
  await page.addInitScript(
    (byFile) => {
      ;(window as unknown as { __ybankTestPdfReader?: unknown }).__ybankTestPdfReader = async (file: File) => {
        await new Promise((r) => setTimeout(r, 900))
        return /otra/.test(file.name) ? byFile.unknown : byFile.bhd
      }
    },
    { bhd: withStatementDigits(BHD_SAVINGS, 'bhd', '4108'), unknown: withStatementDigits(BHD_SAVINGS, 'bhd', '9012') },
  )
  if (failPreview) await page.route('**/rest/v1/rpc/statement_preview', (route) => route.abort())
}

const upload = (page: Page, name: string) =>
  page.getByTestId('statement-file-input').setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 door', 'utf8') })
const card = (page: Page) => page.getByTestId('statement-card')
const header = (page: Page) => page.getByTestId('statement-compact-header')
/** The card has settled into the header (no view transition running). */
const settled = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.matches(':active-view-transition'))).toBe(false)

test.describe.serial('La puerta: el PDF decide la cuenta', () => {
  test.beforeAll(() => {
    ids = setup()
  })

  test('el PDF de la cuenta elegida: mi tarjeta se mece, luego la revisión, sin aviso; la cabecera lleva la tarjeta', async ({ page }) => {
    const errors = watch(page)
    await installReader(page)
    await signIn(page)
    await page.goto(`/accounts/import?accountId=${ids.bhd}`)
    await expect(header(page).getByTestId('statement-card-mark')).toBeVisible()
    await expect(header(page).locator('img')).toHaveCount(0)
    await upload(page, 'estado-bhd.pdf')
    await expect(card(page)).toHaveAttribute('data-busy', 'true')
    await expect(page.getByTestId('statement-card-status')).toHaveText('Leyendo tu estado…')
    await expect(header(page)).toHaveAttribute('aria-busy', 'true')
    await snap(page, '180-door-reading', errors)
    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('statement-account-switched')).toHaveCount(0)
    await expect(page.getByTestId('statement-header-title')).toHaveText(BHD)
    // Nothing fills in this component.
    await expect(page.locator('[data-filled]')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('el PDF de otra de mis cuentas: la cabecera pasa a ella y lo dice; nunca compara contra la elegida', async ({ page }) => {
    const errors = watch(page)
    await installReader(page)
    await signIn(page)
    await page.goto(`/accounts/import?accountId=${ids.focus}`)
    await expect(page.getByTestId('statement-header-title')).toHaveText(FOCUS)
    await upload(page, 'estado-bhd.pdf')
    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('statement-header-title')).toHaveText(BHD)
    const note = page.getByTestId('statement-account-switched')
    await expect(note).toHaveText(`Este estado es de tu ${BHD}, terminada en 4108.`)
    await settled(page)
    await snap(page, '181-door-switched', errors)
    expect(errors).toEqual([])
  })

  test('una cuenta que no está en YBank: tarjeta por nacer; «Es de una cuenta que ya tengo» y recordar los dígitos', async ({ page }) => {
    const errors = watch(page)
    await installReader(page)
    await signIn(page)
    await page.goto(`/accounts/import?accountId=${ids.focus}`)
    await upload(page, 'estado-otra.pdf')
    await expect(card(page)).toHaveAttribute('data-state', 'unborn', { timeout: 15_000 })
    await expect(card(page)).not.toHaveAttribute('data-busy', /.*/)
    await expect(header(page)).toHaveAttribute('data-unborn', 'true')
    await expect(page.getByTestId('statement-header-title')).toHaveText('Banco BHD')
    await expect(header(page)).toContainText('No está en YBank')
    await expect(header(page)).toContainText('•••• 9012')
    await expect(page.getByTestId('statement-card-status')).toHaveText('Esta cuenta no está en YBank')
    await snap(page, '182-door-unborn', errors)
    // The same picker of the header, with no account marked as the chosen one.
    await page.getByTestId('statement-other-account').click()
    const switcher = page.getByTestId('statement-account-switcher')
    await expect(switcher).toBeVisible()
    await expect(switcher.locator('[aria-selected="true"]')).toHaveCount(0)
    await switcher.getByTestId('statement-account-option').filter({ hasText: BHD }).click()
    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 15_000 })
    const remember = page.getByTestId('statement-remember-digits')
    await expect(remember).toHaveText(`Recordar que 9012 también es ${BHD}`)
    await expect(remember.locator('input')).toBeChecked()
    await settled(page)
    await snap(page, '183-door-remember', errors)
    await page.getByTestId('statement-apply-btn').click()
    await expect(page.getByTestId('statement-confirm')).toBeVisible({ timeout: 15_000 })
    // Kept as an alias of that account, never its current debit card.
    expect(sql(`select last4 || ' ' || source || ' ' || is_current from account_digit_aliases where account_id = '${ids.bhd}' and last4 = '9012'`)).toBe(
      '9012 statement false',
    )
    expect(errors).toEqual([])
  })

  test('falla la comparación: la tarjeta queda quieta, «Intentar de nuevo», el archivo sigue elegido', async ({ page }) => {
    await installReader(page, true)
    await signIn(page)
    await page.goto(`/accounts/import?accountId=${ids.bhd}`)
    await upload(page, 'estado-bhd.pdf')
    await expect(card(page)).toHaveAttribute('data-state', 'failed', { timeout: 15_000 })
    await expect(card(page)).not.toHaveAttribute('data-busy', /.*/)
    await expect(page.getByTestId('statement-card-status')).toHaveText('No pudimos comparar con YBank')
    await expect(page.getByTestId('statement-card-panel')).toContainText('estado-bhd.pdf')
    await page.unroute('**/rest/v1/rpc/statement_preview')
    await page.getByTestId('statement-retry-compare').click()
    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 15_000 })
  })
})
