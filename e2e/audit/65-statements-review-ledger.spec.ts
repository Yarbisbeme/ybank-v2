import { expect, test, type Page } from '@playwright/test'
import type { PdfTextItem } from '../../src/features/statements/core/pdf/text-rows'
import { auditUser, balanceOf, signIn, snap, sql, watch } from './helpers'

// Component 1 — Libreta viva & reconciliación (#228 covered, #235 own/join transfers, #237 card + DGII tax)
// Uses data-testid selectors per ybank-design E2E rules and verifies Postgres balances & integrity.

const NOMINA_ACC = 'Nómina Comp1 QA'
const APAP_ACC = 'Ahorro APAP Comp1 QA'
const CARD_ACC = 'Tarjeta BHD Comp1 QA'
const RECENT_ACC = 'Cuenta Reciente Comp1 QA'

let userId = ''
let prevTheme = 'light'
let nominaId = ''
let apapId = ''
let cardId = ''
let recentId = ''

let dAnchorCoveredIso = ''
let dJoinIso = ''
let dOwnIso = ''
let dCardIso = ''
let dRegIso = ''
let dTodayIso = ''
let dBeforeTodayIso = ''

let taxOnCard = ''
let s1Items: PdfTextItem[] = []
let s2Items: PdfTextItem[] = []

function fmtMoneyComma(n: number): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function buildBhdItems(params: {
  last4: string
  cutoffIso: string
  opening: number
  closing: number
  rows: Array<{
    dateIso: string
    ref: string
    desc: string
    debit?: number
    credit?: number
    running: number
  }>
}): PdfTextItem[] {
  const out: PdfTextItem[] = []
  const push = (y: number, cells: [number, string][]) => {
    for (const [x, text] of cells) out.push({ page: 1, x, y, text })
  }

  let totalDebits = 0
  let totalCredits = 0
  let debitCount = 0
  let creditCount = 0
  for (const r of params.rows) {
    if (r.debit) {
      totalDebits += r.debit
      debitCount += 1
    }
    if (r.credit) {
      totalCredits += r.credit
      creditCount += 1
    }
  }

  push(744, [[285, 'Ave. Demo Esq. Demo, Sto. Dgo., Rep. Dom.']])
  push(692, [[478, 'Número de cuenta']])
  push(679, [[481, `XXXXXXX-${params.last4}`]])
  push(666, [[465, 'Número de cuenta regional']])
  push(654, [[451, `DO00BCBH000000000XXXXXXX${params.last4}`]])
  push(642, [[493, 'Moneda']])
  push(629, [[499, 'RD$']])
  push(617, [[484, 'Fecha de corte']])
  push(604, [[488, params.cutoffIso]])
  push(591, [[484, 'Balance inicial']])
  push(579, [[498, fmtMoneyComma(params.opening)]])
  push(568, [[476, 'Cheques en tránsito']])
  push(564, [[281, 'Documento Emitido por el Banco Múltiple BHD, S. A.']])
  push(554, [[498, '0.00']])
  push(531, [[490, fmtMoneyComma(params.closing)]])
  push(525, [[249, 'Estado de cuenta']])
  push(489, [[83, 'Valide en https://verificador.bhd.com.do/validate/']])
  push(470, [
    [62, 'Fecha'],
    [121, 'Ref.'],
    [233, 'Detalles'],
    [367, 'Débitos'],
    [441, 'Créditos'],
    [510, 'Balance'],
  ])

  let y = 455
  for (const r of params.rows) {
    const cells: [number, string][] = [
      [55, r.dateIso],
      [121, r.ref],
      [180, r.desc],
    ]
    if (r.debit) cells.push([372, fmtMoneyComma(r.debit)])
    if (r.credit) cells.push([446, fmtMoneyComma(r.credit)])
    cells.push([510, fmtMoneyComma(r.running)])
    push(y, cells)
    y -= 16
  }

  push(90, [
    [117, '0.00 CKS'],
    [196, `${debitCount} DEBITOS`],
    [406, fmtMoneyComma(totalDebits)],
  ])
  push(78, [
    [196, `${creditCount} CREDITOS`],
    [476, fmtMoneyComma(totalCredits)],
  ])

  return out
}

function cleanup() {
  if (!userId) return
  const ids = `(select id from accounts where user_id = '${userId}' and name in ('${NOMINA_ACC}', '${APAP_ACC}', '${CARD_ACC}', '${RECENT_ACC}'))`
  sql(`delete from statement_imports where account_id in ${ids}`)
  sql(`delete from transactions where account_id in ${ids} or transfer_to_account_id in ${ids}`)
  sql(`delete from accounts where id in ${ids}`)
}

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  prevTheme = sql(`select coalesce(theme_preference, 'light') from profiles where id = '${userId}'`) || 'light'
  sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)

  cleanup()

  dAnchorCoveredIso = sql(`select (public.today_rd() - interval '6 days')::date::text`)
  dJoinIso = sql(`select (public.today_rd() - interval '4 days')::date::text`)
  dOwnIso = sql(`select (public.today_rd() - interval '3 days')::date::text`)
  dCardIso = sql(`select (public.today_rd() - interval '2 days')::date::text`)
  dRegIso = sql(`select (public.today_rd() - interval '1 day')::date::text`)
  dTodayIso = sql(`select public.today_rd()::text`)
  dBeforeTodayIso = sql(`select (public.today_rd() - interval '1 day')::date::text`)

  // Non-round amounts prevent cross-spec join collisions with 02/03 transactions left on the shared audit user.
  taxOnCard = sql(
    `select to_char(round(3700.00 * r.rate, 2), 'FM999990.00') from public.transfer_tax_rule('${dCardIso}'::date, 'own_credit_card_payment') r`,
  )
  const taxNum = Number(taxOnCard)

  // S1 account: created today (everything <= today_rd() is covered)
  recentId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where name = 'Banco BHD' limit 1), '${RECENT_ACC}', 'checking', 'DOP', 10000.00, 10000.00, '1199')
    returning id`).split('\n')[0]

  // S2 accounts: Nómina anchored 5 days ago (so day -6 is covered, days -4..-1 are missing)
  nominaId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where name = 'Banco BHD' limit 1), '${NOMINA_ACC}', 'checking', 'DOP', 50000.00, 50000.00, '4108')
    returning id`).split('\n')[0]
  sql(`update accounts set created_at = (((public.today_rd() - interval '5 days')::date + time '09:00') at time zone 'America/Santo_Domingo') where id = '${nominaId}'`)

  apapId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where name ilike '%APAP%' limit 1), '${APAP_ACC}', 'savings', 'DOP', 10000.00, 10000.00, '2201')
    returning id`).split('\n')[0]
  sql(`update accounts set created_at = now() - interval '30 days' where id = '${apapId}'`)

  // Existing income in APAP that joins line 1 of Nómina statement
  sql(`insert into transactions (user_id, account_id, type, amount, description, date, origin)
    values ('${userId}', '${apapId}', 'income', 4537.00, 'Transferencia recibida QA', '${dJoinIso}', 'manual')`)

  cardId = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits)
    values ('${userId}', (select id from institutions where name = 'Banco BHD' limit 1), '${CARD_ACC}', 'credit_card', 'DOP', 30000.00, -8000.00, -8000.00, '9001')
    returning id`).split('\n')[0]
  sql(`update accounts set created_at = now() - interval '30 days' where id = '${cardId}'`)

  s1Items = buildBhdItems({
    last4: '1199',
    cutoffIso: dTodayIso,
    opening: 9700.0,
    closing: 10000.0,
    rows: [
      { dateIso: dBeforeTodayIso, ref: 'C01', desc: 'DEPOSITO ANTERIOR QA', credit: 500.0, running: 10200.0 },
      { dateIso: dBeforeTodayIso, ref: 'C02', desc: 'COMPRA ANTERIOR QA', debit: 200.0, running: 10000.0 },
    ],
  })

  const closingS2 = Number((38383 - taxNum).toFixed(2))
  s2Items = buildBhdItems({
    last4: '4108',
    cutoffIso: dRegIso,
    opening: 50537.0,
    closing: closingS2,
    rows: [
      { dateIso: dAnchorCoveredIso, ref: 'R00', desc: 'FARMACIA ANTES ANCLA QA', debit: 537.0, running: 50000.0 },
      { dateIso: dJoinIso, ref: 'R01', desc: 'TRANSF ENTRE CTAS QA', debit: 4537.0, running: 45463.0 },
      { dateIso: dOwnIso, ref: 'R02', desc: 'DEB TRANSF / PAGO QA', debit: 2143.0, running: 43320.0 },
      { dateIso: dCardIso, ref: 'R03', desc: 'PAGO TARJETA DE CREDITO', debit: 3700.0, running: 39620.0 },
      { dateIso: dCardIso, ref: 'R04', desc: 'IMPUESTO DGII', debit: taxNum, running: Number((39620 - taxNum).toFixed(2)) },
      { dateIso: dRegIso, ref: 'R05', desc: 'SUPERMERCADO NACIONAL QA', debit: 1237.0, running: closingS2 },
    ],
  })
}

async function installTestPdfReader(page: Page) {
  await page.addInitScript(
    ({ coveredItems, ledgerItems }) => {
      ;(window as unknown as { __ybankTestPdfReader?: unknown }).__ybankTestPdfReader = async (
        file: File,
      ) => {
        if (/covered/i.test(file.name)) return coveredItems
        return ledgerItems
      }
    },
    { coveredItems: s1Items, ledgerItems: s2Items },
  )
}

test.describe.serial('Componente 1 — Libreta viva de estados de cuenta', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => {
    cleanup()
    if (userId) {
      sql(`update profiles set theme_preference = '${prevTheme}' where id = '${userId}'`)
    }
  })

  test('S1: estado 100% cubierto muestra titular propio, sección expandida y sin Volver a Cuentas duplicado', async ({
    page,
  }) => {
    const errors = watch(page)
    await installTestPdfReader(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)

    await page.goto(`/accounts/import?accountId=${recentId}`)
    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'estado-covered.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 covered', 'utf8'),
    })

    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('review-headline')).toHaveAttribute('data-kind', 'all_covered')
    await expect(page.getByTestId('statement-covered-section')).toBeVisible()
    await expect(page.getByTestId('statement-covered-section')).toContainText('DEPOSITO ANTERIOR QA')
    await expect(page.getByTestId('reconcile-balance-strip')).toHaveCount(0)
    await expect(page.getByTestId('statement-apply-btn')).toHaveCount(0)

    const footerBar = page.getByTestId('review-footer-bar')
    await expect(footerBar.getByTestId('statement-change-file-btn')).toBeVisible()
    await expect(page.getByTestId('review-file-name')).toHaveText('estado-covered.pdf')
    await expect(page.getByRole('button', { name: 'Cambiar archivo' })).toHaveCount(0)
    await expect(footerBar).not.toContainText('Volver a Cuentas')

    await snap(page, '130-statements-comp1-all-covered', errors)
    expect(errors).toEqual([])
  })

  test('S2: balanza viva, unir transferencia, cuenta propia, pago a tarjeta con impuesto absorbido y verificación BD', async ({
    page,
  }) => {
    const errors = watch(page)
    await installTestPdfReader(page)
    await page.setViewportSize({ width: 1280, height: 860 })
    await signIn(page)

    await page.goto(`/accounts/import?accountId=${nominaId}`)
    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'estado-nomina-comp1.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 ledger', 'utf8'),
    })

    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('review-headline')).toHaveAttribute('data-kind', 'missing_with_balance')
    await expect(page.getByTestId('review-headline')).toHaveAttribute('data-missing', '5')
    await expect(page.getByTestId('reconcile-gap-label')).toHaveAttribute('data-reconciled', 'true')
    // Zero load animation rule
    expect(await page.locator('[data-changed]').count()).toBe(0)

    // Covered section starts collapsed when missing items exist
    await expect(page.getByTestId('statement-covered-section')).toBeVisible()
    await expect(page.getByTestId('statement-covered-section')).not.toContainText('FARMACIA ANTES ANCLA QA')

    // Pre-selected join (#235)
    const joinRow = page.getByTestId('statement-transfer-row').filter({ hasText: 'TRANSF ENTRE CTAS QA' })
    await expect(joinRow.getByTestId('transfer-status')).toHaveAttribute('data-mode', 'join')
    await expect(joinRow.getByTestId('transfer-status')).toHaveAttribute('data-account', APAP_ACC)

    // Uncheck regular expense -> live balanza triggers [data-changed] and shows exact gap
    const regCheckbox = page.getByRole('checkbox', { name: /Incluir SUPERMERCADO NACIONAL QA/i })
    await regCheckbox.uncheck()
    await expect(page.locator('[data-changed]')).toHaveCount(1)
    await expect(page.getByTestId('reconcile-gap-label')).toHaveAttribute('data-reconciled', 'false')
    await expect(page.getByTestId('reconcile-gap-label')).toHaveAttribute('data-gap', '1237')
    await regCheckbox.check()
    await expect(page.getByTestId('reconcile-gap-label')).toHaveAttribute('data-reconciled', 'true')

    // Choose own account (#235) for DEB TRANSF / PAGO QA
    const ownRow = page.getByTestId('statement-transfer-row').filter({ hasText: 'DEB TRANSF / PAGO QA' })
    await ownRow.getByRole('button', { name: 'Una cuenta mía' }).click()
    await expect(ownRow.getByTestId('transfer-own-account-list')).toBeVisible()
    await ownRow.getByRole('option', { name: new RegExp(APAP_ACC) }).click()
    await expect(ownRow.getByTestId('transfer-status')).toHaveAttribute('data-mode', 'own')
    await expect(ownRow.getByTestId('transfer-status')).toHaveAttribute('data-account', APAP_ACC)

    // Choose card payment (#237) for PAGO TARJETA DE CREDITO -> tax line absorbed automatically
    const cardRow = page.getByTestId('statement-transfer-row').filter({ hasText: 'PAGO TARJETA DE CREDITO' })
    await cardRow.getByRole('button', { name: 'Mi tarjeta' }).click()
    await expect(cardRow.getByTestId('transfer-card-account-list')).toBeVisible()
    await cardRow.getByRole('option', { name: new RegExp(CARD_ACC) }).click()
    await expect(cardRow.getByTestId('transfer-status')).toHaveAttribute('data-mode', 'card')
    await expect(cardRow.getByTestId('transfer-status')).toHaveAttribute('data-account', CARD_ACC)
    // Paired DGII tax row is absorbed and no longer shown as a regular missing item
    await expect(
      page.getByTestId('statement-missing-row').filter({ hasText: 'IMPUESTO DGII' }),
    ).toHaveCount(0)
    await expect(page.getByTestId('reconcile-gap-label')).toHaveAttribute('data-reconciled', 'true')

    await snap(page, '131-statements-comp1-desktop-light', errors)

    // Check mobile 390px light & persisted dark mode with zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 })
    const overflowLight = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflowLight).toBeLessThanOrEqual(0)
    await snap(page, '132-statements-comp1-mobile-light', errors)

    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.getByTestId('statement-file-input').setInputFiles({
      name: 'estado-nomina-comp1.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 ledger', 'utf8'),
    })
    await expect(page.getByTestId('statement-review-step')).toBeVisible({ timeout: 15_000 })
    const darkOwnRow = page.getByTestId('statement-transfer-row').filter({ hasText: 'DEB TRANSF / PAGO QA' })
    await darkOwnRow.getByRole('button', { name: 'Una cuenta mía' }).click()
    await darkOwnRow.getByRole('option', { name: new RegExp(APAP_ACC) }).click()
    const darkCardRow = page.getByTestId('statement-transfer-row').filter({ hasText: 'PAGO TARJETA DE CREDITO' })
    const darkCardBtn = darkCardRow.getByRole('button', { name: 'Mi tarjeta' })
    await darkCardBtn.click()
    const darkCardOpt = darkCardRow.getByRole('option', { name: new RegExp(CARD_ACC) })
    await darkCardOpt.click()

    await expect
      .poll(async () => darkCardBtn.evaluate((el) => getComputedStyle(el).backgroundColor))
      .toBe('rgb(244, 243, 239)')
    await expect
      .poll(async () => darkCardOpt.evaluate((el) => getComputedStyle(el).backgroundColor))
      .toBe('rgb(26, 33, 64)')

    const overflowDark = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflowDark).toBeLessThanOrEqual(0)
    await snap(page, '133-statements-comp1-mobile-dark', errors)
    await page.setViewportSize({ width: 1280, height: 860 })

    // Apply & verify atomic Postgres ledger state
    await page.getByTestId('statement-apply-btn').click()
    await expect(
      page.getByRole('heading', { name: new RegExp(`Se agregaron 3 movimientos a ${NOMINA_ACC}`) }),
    ).toBeVisible({ timeout: 15_000 })

    const taxNum = Number(taxOnCard)
    expect(balanceOf(NOMINA_ACC)).toBe(Number((38383 - taxNum).toFixed(2)))
    expect(balanceOf(APAP_ACC)).toBe(16680)
    expect(balanceOf(CARD_ACC)).toBe(-4300)

    const diffs = Number(
      sql(
        `select count(*) from (
           select difference from public.account_balance_check('${nominaId}')
           union all select difference from public.account_balance_check('${apapId}')
           union all select difference from public.account_balance_check('${cardId}')
         ) d where difference <> 0`,
      ),
    )
    expect(diffs).toBe(0)

    // Ensure the absorbed tax line was NEVER created as an expense transaction
    const taxExpenses = Number(
      sql(
        `select count(*) from transactions where account_id = '${nominaId}' and type = 'expense' and description ilike '%DGII%'`,
      ),
    )
    expect(taxExpenses).toBe(0)

    expect(errors).toEqual([])
  })
})
