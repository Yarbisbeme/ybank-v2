import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql } from './helpers'

// "¿Es tu transferencia?" and "¿A dónde fue?" (doc 06 §5.9, scenarios E1-E5).
// Checked against local Postgres (balances, DGII tax items, email status). Requires 01.

const SOURCE = 'Scotia QA ach'
const DEST = 'LAFISE QA ach'
let userId = ''
let sourceId = ''
let destId = ''

function createAccount(name: string, bankCode: string, balance: number) {
  return sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
    values ('${userId}', (select id from institutions where bank_code = '${bankCode}'), '${name}', 'savings', 'DOP', ${balance}, ${balance})
    returning id`).split('\n')[0]
}

function seedUnknownDestination(amount: string, date: string, extra: Record<string, string> = {}) {
  const dedupe = `e2e-dest-unknown-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const event = {
    eventType: 'transfer_out',
    bankId: 'scotiabank',
    amount,
    currency: 'DOP',
    occurredOn: date,
  }
  const params = { sourceAccountId: sourceId, sourceAccountName: SOURCE, ...extra }
  return sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, reason_code, reason_params, subject, event, received_at)
    values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', 'needs_review',
            'El correo no dice a dónde fue la transferencia: dinos si fue a una cuenta tuya o a un tercero',
            'transfer_destination_unknown', '${JSON.stringify(params)}'::jsonb, 'Transferencia a terceros',
            '${JSON.stringify(event)}'::jsonb, now() - interval '1 hour')
    returning id`).split('\n')[0]
}

function seedOwnTransferToConfirm(
  amount: string,
  sentDate: string,
  arrivalDate: string,
  link: { transactionId: string; linked?: boolean } | { outgoingEmailId: string },
) {
  const dedupe = `e2e-own-tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const event = {
    eventType: 'transfer_in',
    bankId: 'lafise',
    amount,
    currency: 'DOP',
    occurredOn: arrivalDate,
  }
  const params = {
    ...link,
    sourceAccountId: sourceId,
    sourceAccountName: SOURCE,
    destinationAccountId: destId,
    date: sentDate,
  }
  return sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, reason_code, reason_params, subject, event, received_at)
    values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', 'needs_review',
            'Parece que es tu transferencia del ${sentDate} desde ${SOURCE}: confírmala',
            'own_transfer_to_confirm', '${JSON.stringify(params)}'::jsonb, 'Transferencia recibida',
            '${JSON.stringify(event)}'::jsonb, now())
    returning id`).split('\n')[0]
}

const inbox = (page: Page) => page.getByRole('dialog', { name: 'Buzón' })

async function openInbox(page: Page) {
  await signIn(page)
  await page.goto('/transactions')
  await page.getByRole('button', { name: /^Abrir buzón, / }).click()
  await expect(inbox(page)).toBeVisible()
}

test.describe.serial('Buzón → Transferencias propias ACH (E1-E5)', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`delete from inbound_emails where user_id = '${userId}'`)
    sql(`delete from transactions where account_id in (select id from accounts where user_id = '${userId}' and name in ('${SOURCE}', '${DEST}'))
         or transfer_to_account_id in (select id from accounts where user_id = '${userId}' and name in ('${SOURCE}', '${DEST}'))`)
    sql(`delete from accounts where user_id = '${userId}' and name in ('${SOURCE}', '${DEST}')`)
    sourceId = createAccount(SOURCE, 'scotiabank', 50000)
    destId = createAccount(DEST, 'lafise', 10000)
  })

  test('E2: salida esperando en buzón + recibida; "Sí, es mi transferencia" crea 1 traspaso sin DGII y cierra ambos correos', async ({ page }) => {
    const outEmailId = seedUnknownDestination('2000.00', '2026-11-28')
    const inEmailId = seedOwnTransferToConfirm('2000.00', '2026-11-28', '2026-12-01', { outgoingEmailId: outEmailId })

    await openInbox(page)
    const card = inbox(page).locator(`[data-review-id="${inEmailId}"]`)
    await expect(card.getByTestId('own-transfer-source')).toHaveText(SOURCE)
    await expect(card.getByTestId('own-transfer-destination')).toHaveText(DEST)
    // The hint for an outgoing email still waiting: confirming resolves both emails.
    await expect(card.getByTestId('own-transfer-hint')).toHaveAttribute('data-source-kind', 'outgoing_email')
    await snap(page, '32-own-transfer-e2', [])

    await card.getByRole('button', { name: 'Sí, es mi transferencia' }).click()
    await expect(page.getByTestId('own-transfer-saved-outgoing_email')).toBeVisible()

    await expect.poll(() => sql(`select status from inbound_emails where id = '${inEmailId}'`)).toBe('recorded')
    expect(sql(`select status from inbound_emails where id = '${outEmailId}'`)).toBe('recorded')
    const txId = sql(`select transaction_id from inbound_emails where id = '${inEmailId}'`)
    expect(sql(`select transaction_id from inbound_emails where id = '${outEmailId}'`)).toBe(txId)
    expect(sql(`select count(*) from transaction_items where transaction_id = '${txId}' and (tax_rule_id is not null or name like 'Comisión DGII%')`)).toBe('0')
    expect(sql(`select current_balance::numeric(14,2) from accounts where id = '${sourceId}'`)).toBe('48000.00')
    expect(sql(`select current_balance::numeric(14,2) from accounts where id = '${destId}'`)).toBe('12000.00')
  })

  test('E3: salida ya registrada como tercero con DGII; "Sí, es mi transferencia" la convierte y devuelve el impuesto', async ({ page }) => {
    const claims = JSON.stringify({ sub: userId, role: 'authenticated' })
    const txPayload = JSON.stringify({
      type: 'transfer',
      account_id: sourceId,
      amount: 5000,
      date: '2026-11-29',
      description: 'Transferencia a terceros QA',
    })
    const thirdPartyTxId = sql(
      `select set_config('request.jwt.claims', '${claims}', true), public.save_transaction('${txPayload}'::jsonb) as id`,
    ).split('|')[1]
    expect(Number(sql(`select current_balance::numeric(14,2) from accounts where id = '${sourceId}'`))).toBeLessThan(43000)

    const inEmailId = seedOwnTransferToConfirm('5000.00', '2026-11-29', '2026-12-01', { transactionId: thirdPartyTxId })
    await openInbox(page)
    const card = inbox(page).locator(`[data-review-id="${inEmailId}"]`)
    await expect(card.getByTestId('own-transfer-hint')).toHaveAttribute('data-source-kind', 'transaction')
    await card.getByRole('button', { name: 'Sí, es mi transferencia' }).click()
    await expect(page.getByTestId('own-transfer-saved-transaction')).toBeVisible()

    await expect.poll(() => sql(`select status from inbound_emails where id = '${inEmailId}'`)).toBe('recorded')
    expect(sql(`select transfer_to_account_id from transactions where id = '${thirdPartyTxId}'`)).toBe(destId)
    expect(sql(`select count(*) from transaction_items where transaction_id = '${thirdPartyTxId}' and (tax_rule_id is not null or name like 'Comisión DGII%')`)).toBe('0')
    expect(sql(`select current_balance::numeric(14,2) from accounts where id = '${sourceId}'`)).toBe('43000.00')
    expect(sql(`select current_balance::numeric(14,2) from accounts where id = '${destId}'`)).toBe('17000.00')
  })

  // W1/W6: a transfer already sent to this account 2-7 days before the arrival is only suggested.
  test('W6: traspaso ya anotado hacia esta cuenta días antes; "Sí, es mi transferencia" solo une el correo, sin mover saldos', async ({ page }) => {
    const claims = JSON.stringify({ sub: userId, role: 'authenticated' })
    const txPayload = JSON.stringify({
      type: 'transfer',
      account_id: sourceId,
      transfer_to_account_id: destId,
      amount: 2500,
      date: '2026-11-26',
      description: 'Traspaso QA',
    })
    const transferId = sql(
      `select set_config('request.jwt.claims', '${claims}', true), public.save_transaction('${txPayload}'::jsonb) as id`,
    ).split('|')[1]
    const balance = (id: string) => sql(`select current_balance::numeric(14,2) from accounts where id = '${id}'`)
    const movements = () => sql(`select count(*) from transactions where account_id in ('${sourceId}', '${destId}')`)
    const [sourceBefore, destBefore, movementsBefore] = [balance(sourceId), balance(destId), movements()]

    const inEmailId = seedOwnTransferToConfirm('2500.00', '2026-11-26', '2026-11-29', { transactionId: transferId, linked: true })
    await openInbox(page)
    const card = inbox(page).locator(`[data-review-id="${inEmailId}"]`)
    // Already linked: the hint says so (no DGII refund to offer), naming both accounts.
    await expect(card.getByTestId('own-transfer-hint')).toHaveAttribute('data-source-kind', 'linked_transfer')
    await expect(card.getByTestId('own-transfer-source')).toHaveText(SOURCE)
    await expect(card.getByTestId('own-transfer-destination')).toHaveText(DEST)
    await snap(page, '32-own-transfer-linked', [])

    await card.getByRole('button', { name: 'Sí, es mi transferencia' }).click()
    await expect(page.getByTestId('own-transfer-saved-linked_transfer')).toBeVisible()

    await expect.poll(() => sql(`select status from inbound_emails where id = '${inEmailId}'`)).toBe('recorded')
    expect(sql(`select transaction_id from inbound_emails where id = '${inEmailId}'`)).toBe(transferId)
    expect(movements()).toBe(movementsBefore)
    expect(balance(sourceId)).toBe(sourceBefore)
    expect(balance(destId)).toBe(destBefore)
  })

  test('"No, es otro ingreso" abre el formulario prellenado como Entrada sin tocar saldos', async ({ page }) => {
    const outEmailId = seedUnknownDestination('1200.00', '2026-11-30')
    const inEmailId = seedOwnTransferToConfirm('1200.00', '2026-11-30', '2026-12-01', { outgoingEmailId: outEmailId })
    try {
      await openInbox(page)
      const card = inbox(page).locator(`[data-review-id="${inEmailId}"]`)
      await card.getByRole('button', { name: 'No, es otro ingreso' }).click()
      await expect(page.getByRole('dialog', { name: 'Registrar desde el correo' })).toBeVisible()
      await expect(page.getByRole('radio', { name: 'Entrada' })).toBeChecked()
      expect(sql(`select status from inbound_emails where id = '${inEmailId}'`)).toBe('needs_review')
    } finally {
      sql(`delete from inbound_emails where id in ('${inEmailId}', '${outEmailId}')`)
    }
  })

  test('E1/E5: correo sin destino permite anotar a tercera persona en 1 toque con DGII', async ({ page }) => {
    const outEmailId = seedUnknownDestination('1000.00', '2026-12-01')
    await openInbox(page)
    const card = inbox(page).locator(`[data-review-id="${outEmailId}"]`)
    await expect(card.getByRole('button', { name: 'A mi cuenta' })).toBeDisabled()
    await expect(card.getByTestId('destination-question')).toHaveAttribute('data-mode', 'none')
    await card.getByRole('button', { name: 'A otra persona' }).click()
    await expect(page.getByTestId('destination-saved-other')).toBeVisible()

    await expect.poll(() => sql(`select status from inbound_emails where id = '${outEmailId}'`)).toBe('recorded')
    const txId = sql(`select transaction_id from inbound_emails where id = '${outEmailId}'`)
    expect(sql(`select transfer_kind from transactions where id = '${txId}'`)).toBe('third_party')
    expect(Number(sql(`select count(*) from transaction_items where transaction_id = '${txId}' and (tax_rule_id is not null or name like 'Comisión DGII%')`))).toBeGreaterThan(0)
  })

  // #136: the DB suggests the own account this source most often transferred to.
  test('con sugerencia: "¿A tu cuenta …?" ya elegida; un toque la anota entre mis cuentas, sin DGII', async ({ page }) => {
    const balance = (id: string) => Number(sql(`select current_balance from accounts where id = '${id}'`))
    const [sourceBefore, destBefore] = [balance(sourceId), balance(destId)]
    const outEmailId = seedUnknownDestination('700.00', '2026-12-01', { suggestedAccountId: destId, suggestedAccountName: DEST })
    await openInbox(page)
    const card = inbox(page).locator(`[data-review-id="${outEmailId}"]`)
    const question = card.getByTestId('destination-question')
    await expect(question).toHaveAttribute('data-mode', 'suggested')
    await expect(question).toHaveAttribute('data-account', DEST)
    await expect(card.getByRole('combobox')).toHaveValue(new RegExp(DEST))
    // The whole card asks the same thing: the heading names the suggested account too.
    await expect(card.getByTestId('destination-heading')).toHaveText(`${DEST}?`)
    await snap(page, '32-destination-suggested', [])
    expect(sql(`select status from inbound_emails where id = '${outEmailId}'`), 'only a suggestion').toBe('needs_review')

    await card.getByRole('button', { name: 'A mi cuenta' }).click()
    await expect(page.getByTestId('destination-saved-own')).toBeVisible()
    await expect.poll(() => sql(`select status from inbound_emails where id = '${outEmailId}'`)).toBe('recorded')
    const txId = sql(`select transaction_id from inbound_emails where id = '${outEmailId}'`)
    expect(sql(`select transfer_to_account_id from transactions where id = '${txId}'`)).toBe(destId)
    expect(sql(`select transfer_kind from transactions where id = '${txId}'`)).not.toBe('third_party')
    await expect.poll(() => balance(sourceId)).toBe(sourceBefore - 700)
    expect(balance(destId)).toBe(destBefore + 700)
  })

  test('con sugerencia, elijo otra de mis cuentas: se anota la que elegí', async ({ page }) => {
    const other = createAccount('Popular QA ach', 'popular', 0)
    try {
      const outEmailId = seedUnknownDestination('50.00', '2026-12-01', { suggestedAccountId: destId, suggestedAccountName: DEST })
      await openInbox(page)
      const card = inbox(page).locator(`[data-review-id="${outEmailId}"]`)
      const select = card.getByRole('combobox')
      await select.click()
      await select.fill('Popular QA')
      await page.getByRole('option').filter({ hasText: 'Popular QA ach' }).first().click()
      await expect(card.getByTestId('destination-heading')).toHaveText('Popular QA ach?')
      await expect(card.getByTestId('destination-question')).toHaveAttribute('data-mode', 'chosen')
      await expect(card.getByTestId('destination-question')).toHaveAttribute('data-account', 'Popular QA ach')
      await card.getByRole('button', { name: 'A mi cuenta' }).click()

      await expect.poll(() => sql(`select status from inbound_emails where id = '${outEmailId}'`)).toBe('recorded')
      const txId = sql(`select transaction_id from inbound_emails where id = '${outEmailId}'`)
      expect(sql(`select transfer_to_account_id from transactions where id = '${txId}'`)).toBe(other)
    } finally {
      sql(`delete from inbound_emails where transaction_id in (select id from transactions where transfer_to_account_id = '${other}')`)
      sql(`delete from transactions where transfer_to_account_id = '${other}'`)
      sql(`delete from accounts where id = '${other}'`)
    }
  })

  test('en inglés: muestra los textos y botones traducidos sin fugas en español', async ({ page }) => {
    const outEmailId = seedUnknownDestination('300.00', '2026-12-01')
    const inEmailId = seedOwnTransferToConfirm('300.00', '2026-12-01', '2026-12-01', { outgoingEmailId: outEmailId })
    sql(`update profiles set language = 'en' where id = '${userId}'`)
    try {
      await signIn(page)
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await page.goto('/transactions')
      await page.getByRole('button', { name: /^Open inbox, / }).click()
      const sheet = page.getByRole('dialog', { name: 'Inbox' })
      await expect(sheet.getByRole('button', { name: "Yes, it's my transfer" })).toBeVisible()
      await expect(sheet.getByRole('button', { name: "No, it's another income" })).toBeVisible()
      await expect(sheet.getByText(/Sí, es mi transferencia|Traspaso probable|Buzón/)).toHaveCount(0)
    } finally {
      sql(`update profiles set language = 'es' where id = '${userId}'`)
      sql(`delete from inbound_emails where id in ('${inEmailId}', '${outEmailId}')`)
    }
  })

  test.afterAll(() => {
    if (userId) {
      sql(`delete from inbound_emails where user_id = '${userId}'`)
    }
  })
})
