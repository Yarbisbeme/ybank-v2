import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Buzón (owner 2026-12-27): a debit card purchase whose card YBank does not know.
//
//   Escenario: es la tarjeta de una cuenta que ya tengo → "Es la tarjeta de débito de una cuenta mía",
//              elijo la cuenta y "Enlazar y anotar": los dígitos pasan a ser su tarjeta de débito y el
//              correo se vuelve a leer
//   Escenario: otro correo de la misma tarjeta que esperaba → ahora ofrece "Anotar en {cuenta}"
//   Escenario: la cuenta ya tiene otra tarjeta → se dice que esa pasa al historial antes de enlazar
//   Escenario: "Volver" deja el recibo como estaba, sin enlazar nada
//   Escenario: no es de ninguna cuenta que tenga → "Crear una cuenta con esta tarjeta" abre el formulario
//              con la tarjeta y sin número de cuenta; al guardar, el correo se vuelve a leer
//   Escenario: nada se enlaza sin que yo lo confirme
// Checked in local Postgres (account_digit_aliases, email back in the queue). Requires 01.

const SAVINGS = 'APAP QA ahorro'
const CHECKING = 'APAP QA nómina'
const NEW_ACCOUNT = 'APAP QA nueva'
let userId = ''
let apap = ''
let savingsId = ''
let checkingId = ''

function seedEmail(last4: string, merchant: string, ago: string) {
  const dedupe = `e2e-link-card-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const params = { currency: 'DOP', last4, bankId: 'apap', bankName: 'APAP', institutionId: apap }
  const event = { eventType: 'purchase', bankId: 'apap', amount: '640', currency: 'DOP', accountLast4: last4, merchant, occurredOn: sql(`select current_date`) }
  return sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, reason_code, reason_params, subject, event, received_at)
    values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', 'needs_review',
            'No encontramos una cuenta DOP terminada en ${last4}',
            'account_not_found_by_digits', '${JSON.stringify(params)}'::jsonb, 'Consumo con tu tarjeta de débito',
            '${JSON.stringify(event)}'::jsonb, now() - interval '${ago}')
    returning id`).split('\n')[0]
}

const card = (accountId: string, last4: string) =>
  sql(`select coalesce((select is_current::text from account_digit_aliases where account_id = '${accountId}' and last4 = '${last4}'), 'none')`)

async function openInbox(page: Page) {
  await page.goto('/dashboard')
  await page.getByTestId('inbox-trigger').click()
  await expect(page.getByTestId('sheet-panel')).toBeVisible()
}

/**
 * Steps through the pile until the receipt of that email is the one on top. While the Buzón looks
 * for a movement that may already be this one, the top card is a placeholder: it waits for that to
 * end before deciding, or it would step past the receipt (CI run of 2026-12-28).
 */
async function showReceipt(page: Page, emailId: string) {
  const receipt = page.locator(`[data-review-id="${emailId}"]`)
  const panel = page.getByTestId('sheet-panel')
  for (let i = 0; i < 20; i++) {
    await expect(panel.getByTestId('inbox-searching')).toHaveCount(0)
    // The seeded emails make a pile of three or more, so the card on top always has its arrows.
    const next = panel.getByTestId('inbox-next').first()
    await expect(next).toBeVisible()
    if (await receipt.isVisible()) return receipt
    await next.click()
  }
  await expect(receipt).toBeVisible()
  return receipt
}

async function chooseAccount(page: Page, emailId: string, accountId: string) {
  await page.locator(`#inbox-link-card-account-${emailId}`).click()
  await page.locator(`[role="option"][id$="-opt-${accountId}"]`).click()
}

test.describe.serial('Buzón → enlazar la tarjeta de débito a una cuenta', () => {
  let linkEmail = ''
  let sameCardEmail = ''
  let newCardEmail = ''

  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    apap = sql(`select id from institutions where bank_code = 'apap'`)
    savingsId = sql(`insert into accounts (user_id, institution_id, name, type, currency, last_4_digits, is_active)
      values ('${userId}', '${apap}', '${SAVINGS}', 'savings', 'DOP', '5501', true) returning id`).split('\n')[0]
    checkingId = sql(`insert into accounts (user_id, institution_id, name, type, currency, last_4_digits, is_active)
      values ('${userId}', '${apap}', '${CHECKING}', 'checking', 'DOP', '5502', true) returning id`).split('\n')[0]
    sql(`insert into account_digit_aliases (account_id, user_id, last4, source, is_current)
      values ('${checkingId}', '${userId}', '5678', 'manual', true)`)
    linkEmail = seedEmail('4242', 'Supermercado QA', '2 minutes')
    sameCardEmail = seedEmail('4242', 'Farmacia QA', '3 minutes')
    newCardEmail = seedEmail('7373', 'Ferretería QA', '4 minutes')
  })

  test.afterAll(() => {
    const ids = [linkEmail, sameCardEmail, newCardEmail].filter(Boolean)
    if (ids.length) sql(`delete from inbound_emails where id in (${ids.map((id) => `'${id}'`).join(', ')})`)
    sql(`update accounts set is_active = false where user_id = '${userId}' and name in ('${SAVINGS}', '${CHECKING}', '${NEW_ACCOUNT}')`)
  })

  test('enlazar: elijo la cuenta, los dígitos son su tarjeta y el correo vuelve a la cola', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openInbox(page)
    const receipt = await showReceipt(page, linkEmail)

    await expect(receipt.getByTestId('inbox-missing-account-action')).toHaveAttribute('data-offer', 'create')
    await receipt.getByTestId('inbox-link-card-start').click()
    await expect(receipt.getByTestId('inbox-link-card')).toBeVisible()
    await expect(receipt.getByTestId('inbox-link-card-question')).toContainText('4242')
    await snap(page, '117-inbox-link-card', errors)

    // "Volver" leaves the receipt as it was.
    await receipt.getByTestId('inbox-link-card-back').click()
    await expect(receipt.getByTestId('inbox-link-card')).toHaveCount(0)
    await expect(receipt.getByTestId('inbox-missing-account-action')).toBeVisible()
    await receipt.getByTestId('inbox-link-card-start').click()

    // An account that already has a card says what happens to it.
    await chooseAccount(page, linkEmail, checkingId)
    await expect(receipt.getByTestId('inbox-link-card-replaces')).toContainText('5678')
    await chooseAccount(page, linkEmail, savingsId)
    await expect(receipt.getByTestId('inbox-link-card-replaces')).toHaveCount(0)
    await expect(receipt.getByTestId('inbox-link-card-confirm')).toBeEnabled()

    // 390 px: the panel fits, nothing overflows.
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(receipt.getByTestId('inbox-link-card-confirm')).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    await snap(page, '117-inbox-link-card-mobile', errors)
    await page.setViewportSize({ width: 1440, height: 900 })

    // Nothing is linked until confirmed.
    expect(card(savingsId, '4242')).toBe('none')
    await receipt.getByTestId('inbox-link-card-confirm').click()
    await expect.poll(() => card(savingsId, '4242')).toBe('true')
    await expect.poll(() => sql(`select status from inbound_emails where id = '${linkEmail}'`)).toBe('queued')
    await expect(page.getByTestId('inbox-offer-done-link')).toBeVisible()
    expect(card(checkingId, '5678')).toBe('true')

    // The other purchase from the same card now just records there.
    const next = await showReceipt(page, sameCardEmail)
    await expect(next.getByTestId('inbox-missing-account-action')).toHaveAttribute('data-offer', 'retry')
    await expect(next.getByTestId('inbox-link-card-start')).toHaveCount(0)
    await snap(page, '117-inbox-same-card-retry', errors)
    expect(errors).toEqual([])
  })

  test('cuenta nueva con la tarjeta: el formulario trae la tarjeta y no el número de la cuenta', async ({ page }) => {
    const errors = watch(page)
    // Captured in dark; restored after.
    const theme = sql(`select coalesce(theme_preference, '') from profiles where id = '${userId}'`)
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await signIn(page)
    await openInbox(page)
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    const receipt = await showReceipt(page, newCardEmail)
    await receipt.getByTestId('inbox-link-card-start').click()
    await snap(page, '117-inbox-link-card-dark', errors)
    sql(`update profiles set theme_preference = ${theme ? `'${theme}'` : 'null'} where id = '${userId}'`)

    await receipt.getByTestId('inbox-link-card-new').click()
    await expect(page.getByTestId('inbox-trigger')).toBeVisible()
    await expect(page.locator('#acc-name')).toBeVisible()
    await expect(page.locator('#acc-last4')).toHaveValue('')
    await snap(page, '117-inbox-link-card-form', errors)

    await page.locator('#acc-name').fill(NEW_ACCOUNT)
    await page.getByTestId('account-form-submit').click()
    await expect
      .poll(() => sql(`select count(*) from accounts a join account_digit_aliases d on d.account_id = a.id
        where a.user_id = '${userId}' and a.name = '${NEW_ACCOUNT}' and a.is_active and d.last4 = '7373' and d.is_current`))
      .toBe('1')
    await expect.poll(() => sql(`select status from inbound_emails where id = '${newCardEmail}'`)).toBe('queued')
    expect(errors).toEqual([])
  })
})
