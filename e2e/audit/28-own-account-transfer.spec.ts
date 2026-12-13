import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql } from './helpers'

// "¿Es tu cuenta?" (doc 06 §5.6), scenarios in the PR: a transfer to a beneficiary nickname that
// the DB thinks is one of the person's own accounts waits in the Buzón. "Sí, es mía" records a
// transfer between both accounts and the DB learns the nickname; "No, es de otra persona" records
// a transfer out. Checked in the DB. Requires 01 (audit user).

const SOURCE = 'Lafise QA propia'
const DEST = 'APAP QA propia'
let userId = ''
let sourceId = ''
let destId = ''

function account(name: string, bank: string) {
  return sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
    values ('${userId}', (select id from institutions where bank_code = '${bank}'), '${name}', 'savings', 'DOP', 20000, 20000)
    returning id`).split('\n')[0]
}

function seedOwnTransfer(nickname: string, amount: string, suggested: string | null) {
  const dedupe = `e2e-own-${nickname.replace(/\s/g, '-')}-${Date.now()}`
  const event = { eventType: 'transfer_out', bankId: 'lafise', amount, currency: 'DOP', occurredOn: '2026-12-01', counterpartyName: nickname.toUpperCase() }
  const params = { nickname, suggestedAccountId: suggested, bankName: suggested ? 'Asociación Popular (APAP)' : null }
  return sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, reason_code, reason_params, subject, event, received_at)
    values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', 'needs_review', 'La transferencia a "${nickname}" parece ir a una cuenta tuya: confírmala',
            'own_account_to_confirm', '${JSON.stringify(params)}'::jsonb, 'Transferencia', '${JSON.stringify(event)}'::jsonb, now())
    returning id`).split('\n')[0]
}

const inbox = (page: Page) => page.getByRole('dialog', { name: 'Buzón' })

async function openInbox(page: Page) {
  await signIn(page)
  await page.goto('/transactions')
  await page.getByRole('button', { name: /^Abrir buzón, / }).click()
  await expect(inbox(page)).toBeVisible()
}

test.describe.serial('Buzón → ¿Es tu cuenta?', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`delete from inbound_emails where user_id = '${userId}'`)
    sql(`delete from beneficiary_aliases where user_id = '${userId}'`)
    sql(`delete from transactions where account_id in (select id from accounts where user_id = '${userId}' and name in ('${SOURCE}', '${DEST}'))`)
    sql(`delete from accounts where user_id = '${userId}' and name in ('${SOURCE}', '${DEST}')`)
    sourceId = account(SOURCE, 'lafise')
    destId = account(DEST, 'apap')
  })

  test('la tarjeta pregunta por la cuenta sugerida; "Sí, es mía" anota el traspaso y la BD aprende el apodo', async ({ page }) => {
    const emailId = seedOwnTransfer('ana apap', '2500.00', destId)
    await openInbox(page)
    const card = inbox(page).locator(`[data-review-id="${emailId}"]`)
    await expect(card.getByTestId('own-account-question')).toHaveAttribute('data-mode', 'suggested')
    await expect(card.getByTestId('own-account-question')).toHaveAttribute('data-bank', 'Asociación Popular (APAP)')
    // The source is deduced (the only account at the sending bank), so it is not asked.
    await expect(card.getByLabel('Desde')).toHaveCount(0)
    await expect(card.getByRole('combobox', { name: 'Elige la cuenta' })).toHaveValue(DEST)
    await snap(page, '28-own-account-card', [])

    await card.getByRole('button', { name: 'Sí, es mía' }).click()
    await expect(page.getByTestId('own-account-saved-own')).toBeVisible()
    await expect.poll(() => sql(`select status from inbound_emails where id = '${emailId}'`)).toBe('recorded')
    expect(
      sql(`select type || '|' || account_id || '|' || transfer_to_account_id || '|' || amount::numeric(14,2) from transactions t
           join inbound_emails e on e.transaction_id = t.id where e.id = '${emailId}'`),
    ).toBe(`transfer|${sourceId}|${destId}|2500.00`)
    expect(sql(`select account_id from beneficiary_aliases where user_id = '${userId}' and nickname_key = normalize_nickname('ana apap')`)).toBe(destId)
    expect(sql(`select current_balance::numeric(14,2) from accounts where id = '${destId}'`)).toBe('22500.00')
  })

  test('sin sugerencia: pregunta si va a una cuenta suya y no deja confirmar hasta elegir', async ({ page }) => {
    const emailId = seedOwnTransfer('pedro bhd', '700.00', null)
    await openInbox(page)
    const card = inbox(page).locator(`[data-review-id="${emailId}"]`)
    await expect(card.getByTestId('own-account-question')).toHaveAttribute('data-mode', 'none')
    await expect(card.getByRole('button', { name: 'Sí, es mía' })).toBeDisabled()
  })

  test('"No, es de otra persona" la anota como transferencia sin cuenta destino', async ({ page }) => {
    const emailId = sql(`select id from inbound_emails where user_id = '${userId}' and reason_code = 'own_account_to_confirm' and status = 'needs_review' limit 1`)
    await openInbox(page)
    const card = inbox(page).locator(`[data-review-id="${emailId}"]`)
    await card.getByRole('button', { name: 'No, es de otra persona' }).click()
    await expect(page.getByTestId('own-account-saved-other')).toBeVisible()
    await expect.poll(() => sql(`select status from inbound_emails where id = '${emailId}'`)).toBe('recorded')
    expect(
      sql(`select type || '|' || account_id || '|' || coalesce(transfer_to_account_id::text, 'none') from transactions t
           join inbound_emails e on e.transaction_id = t.id where e.id = '${emailId}'`),
    ).toBe(`transfer|${sourceId}|none`)
    expect(sql(`select count(*) from beneficiary_aliases where user_id = '${userId}' and nickname_key = normalize_nickname('pedro bhd')`)).toBe('0')
  })

  test('en inglés: la misma tarjeta con sus textos y el motivo traducido', async ({ page }) => {
    seedOwnTransfer('luis qik', '100.00', null)
    sql(`update profiles set language = 'en' where id = '${userId}'`)
    try {
      await signIn(page)
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await page.goto('/transactions')
      await page.getByRole('button', { name: /^Open inbox, / }).click()
      const sheet = page.getByRole('dialog', { name: 'Inbox' })
      await expect(sheet.getByText('Does it go to one of your accounts?')).toBeVisible()
      await expect(sheet.getByRole('button', { name: "Yes, it's mine" })).toBeVisible()
      await expect(sheet.getByText(/Sí, es mía|¿Va a una cuenta|Buzón/)).toHaveCount(0)
    } finally {
      sql(`update profiles set language = 'es' where id = '${userId}'`)
    }
  })

  test.afterAll(() => {
    sql(`delete from inbound_emails where user_id = '${userId}'`)
  })
})
