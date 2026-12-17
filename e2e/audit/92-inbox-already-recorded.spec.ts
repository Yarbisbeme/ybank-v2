import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// "Ya tienes este movimiento. ¿Es el mismo?" (doc 06 §5.10, scenarios B1-B14, approved by the owner
// 2026-12-15). What looks alike is decided in SQL (supabase/tests/inbox_already_recorded.test.sql);
// here, that the Buzón asks, answers and takes it back, with the balances read from the database.
// Own accounts and emails, written straight to the database. UI found by data-testid only.

const FROM = 'Ya nómina QA'
const TO = 'Ya ahorro QA'
const CARD = 'Ya crédito QA'
let userId = ''
const ids: Record<string, string> = {}
const one = (query: string) => sql(query).split('\n').pop()!

const question = (page: Page) => page.getByTestId('already-recorded')
const pair = (page: Page) => page.getByTestId('transfer-pair')
const balances = () =>
  [FROM, TO].map((n) => one(`select current_balance::numeric(14,2) from accounts where id = '${ids[n]}'`)).join(' ')
const movements = () => one(`select count(*) from transactions where user_id = '${userId}' and account_id in ('${ids[FROM]}', '${ids[TO]}', '${ids[CARD]}')`)
const statusOf = (emailId: string) => one(`select status || ' ' || coalesce(transaction_id::text, '-') from inbound_emails where id = '${emailId}'`)

function byHand(columns: Record<string, string> = {}) {
  const row = { user_id: `'${userId}'`, account_id: `'${ids[FROM]}'`, type: "'transfer'", transfer_to_account_id: `'${ids[TO]}'`,
    amount: '2000', target_amount: '2000', date: 'public.today_rd() - 1', description: "'Ya a mano QA'", ...columns }
  return one(`insert into transactions (${Object.keys(row).join(', ')}) values (${Object.values(row).join(', ')}) returning id`)
}

function notice(event: object, code = 'transfer_destination_unknown', params: object = {}) {
  const key = `ya-qa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const full = { bankId: 'demo', currency: 'DOP', amount: '2000.00', occurredOn: one('select public.today_rd()'), ...event }
  return one(`insert into inbound_emails (user_id, dedupe_key, status, reason, reason_code, reason_params, subject, body_text, event)
    values ('${userId}', '${key}', 'needs_review', '${code}', '${code}', '${JSON.stringify(params)}'::jsonb, 'Aviso QA', 'Texto de prueba',
            '${JSON.stringify(full)}'::jsonb) returning id`)
}
const leftNotice = (event: object = {}) => notice({ eventType: 'transfer_out', accountLast4: '4821', ...event })
function bothNotices() {
  const out = leftNotice()
  const today = one('select public.today_rd()')
  const arrival = notice({ eventType: 'transfer_in', accountLast4: '0937' }, 'own_transfer_to_confirm', {
    outgoingEmailId: out, sourceAccountId: ids[FROM], sourceAccountName: FROM, destinationAccountId: ids[TO], date: today,
  })
  return { out, arrival }
}

async function openInbox(page: Page) {
  await signIn(page)
  await page.getByTestId('inbox-trigger').click()
}

function clearMovements() {
  sql(`delete from inbound_emails where user_id = '${userId}'`)
  sql(`delete from transactions where user_id = '${userId}' and account_id in (select id from accounts where user_id = '${userId}' and name in ('${FROM}', '${TO}', '${CARD}'))`)
}
function clear() {
  clearMovements()
  sql(`delete from accounts where user_id = '${userId}' and name in ('${FROM}', '${TO}', '${CARD}')`)
}

test.describe.serial('El Buzón pregunta antes de anotar lo que ya existe', () => {
  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    clear()
    for (const [name, type, color, last4] of [[FROM, 'savings', '#0b3d91', '4821'], [TO, 'savings', '#e4572e', '0937'], [CARD, 'credit_card', '#5b2a86', '7410']]) {
      ids[name] = one(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, color, last_4_digits, credit_limit)
        values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${name}', '${type}', 'DOP', ${type === 'savings' ? 50000 : 0}, ${type === 'savings' ? 50000 : 0}, '${color}', '${last4}', ${type === 'savings' ? 'null' : 100000}) returning id`)
    }
  })
  test.afterEach(clearMovements)
  test.afterAll(clear)

  test('B1-B3: lo muestra, «Sí» lo une sin mover saldos y «Deshacer» lo devuelve', async ({ page }) => {
    const tx = byHand()
    const email = leftNotice()
    const before = balances()
    const errors = watch(page)
    await openInbox(page)
    await expect(question(page)).toHaveAttribute('data-state', 'ask')
    await expect(page.getByTestId('already-card')).toHaveAttribute('data-account-id', ids[FROM])
    await snap(page, '92-ask', errors)

    const cardTop = async () => (await page.getByTestId('already-card').boundingBox())!.y
    const top = await cardTop()
    await page.getByTestId('already-yes').click()
    await expect(question(page)).toHaveAttribute('data-state', 'done')
    await expect(page.getByTestId('already-by-email')).toBeVisible()
    expect(Math.abs((await cardTop()) - top), 'the card does not jump').toBeLessThanOrEqual(1)
    expect(statusOf(email)).toBe(`recorded ${tx}`)
    expect(movements()).toBe('1')
    expect(balances()).toBe(before)
    await snap(page, '92-joined', errors)

    await page.getByTestId('inbox-answer-undo').click()
    await expect(question(page)).toHaveAttribute('data-state', 'ask')
    expect(statusOf(email)).toBe('needs_review -')
    expect(one(`select body_text from inbound_emails where id = '${email}'`)).toBe('Texto de prueba')
    expect(movements()).toBe('1')
    expect(balances()).toBe(before)
  })

  test('B4: «No, es otro» sigue como hoy y lo anota aparte', async ({ page }) => {
    byHand()
    const email = leftNotice()
    await openInbox(page)
    await page.getByTestId('already-no').click()
    await expect(page.getByTestId('destination-question')).toBeVisible()
    await page.getByTestId('destination-other').click()
    await expect.poll(() => statusOf(email)).toMatch(/^recorded /)
    expect(movements()).toBe('2')
  })

  test('B5: con varios, ninguno viene marcado y el botón espera', async ({ page }) => {
    const spend = { type: "'expense'", transfer_to_account_id: 'null', target_amount: 'null', amount: '350', account_id: `'${ids[CARD]}'` }
    byHand({ ...spend, description: "'Ya almuerzo QA'" })
    const second = byHand({ ...spend, description: "'Ya comida QA'", date: 'public.today_rd()' })
    const email = notice({ eventType: 'purchase', accountLast4: '7410', amount: '350.00', merchant: 'Comedor Ana' }, 'forwarded_email')
    const errors = watch(page)
    await openInbox(page)
    await expect(question(page)).toHaveAttribute('data-count', '2')
    for (const option of await page.getByTestId('already-option').all()) await expect(option).not.toBeChecked()
    await expect(page.getByTestId('already-yes')).toBeDisabled()
    await snap(page, '92-several', errors)
    await page.locator(`[data-testid="already-option"][data-transaction-id="${second}"]`).check()
    await page.getByTestId('already-yes').click()
    await expect(question(page)).toHaveAttribute('data-state', 'done')
    expect(statusOf(email)).toBe(`recorded ${second}`)
    expect(movements()).toBe('2')
    await snap(page, '92-several-joined', errors)
  })

  test('B6: la llegada ya anotada pasa a ser el traspaso, y el origen baja una vez', async ({ page }) => {
    const income = byHand({ type: "'income'", account_id: `'${ids[TO]}'`, transfer_to_account_id: 'null', target_amount: 'null', date: 'public.today_rd()' })
    sql(`insert into inbound_emails (user_id, dedupe_key, status, transaction_id, event) values ('${userId}', 'ya-qa-in-${Date.now()}', 'recorded', '${income}',
      '{"eventType":"transfer_in","accountLast4":"0937","amount":"2000.00","currency":"DOP"}')`)
    leftNotice()
    expect(balances()).toBe('50000.00 52000.00')
    const errors = watch(page)
    await openInbox(page)
    await expect(question(page)).toHaveAttribute('data-how', 'arrival')
    await snap(page, '92-arrival', errors)
    await page.getByTestId('already-yes').click()
    await expect(question(page)).toHaveAttribute('data-state', 'done')
    expect(movements()).toBe('1')
    expect(balances()).toBe('48000.00 52000.00')
    await page.getByTestId('inbox-answer-undo').click()
    await expect(question(page)).toHaveAttribute('data-state', 'ask')
    expect(balances()).toBe('50000.00 52000.00')
  })

  test('B7: salida y llegada juntas son una sola pregunta, y se deshace', async ({ page }) => {
    const { out, arrival } = bothNotices()
    const errors = watch(page)
    await openInbox(page)
    await expect(pair(page)).toHaveAttribute('data-state', 'ask')
    await expect(page.getByTestId('inbox-position'), 'one question, not two').toHaveCount(0)
    await snap(page, '92-pair', errors)
    await page.getByTestId('pair-yes').click()
    await expect(pair(page)).toHaveAttribute('data-state', 'done')
    expect(movements()).toBe('1')
    expect(balances()).toBe('48000.00 52000.00')
    expect(statusOf(out)).toBe(statusOf(arrival))
    await snap(page, '92-pair-done', errors)
    await page.getByTestId('inbox-answer-undo').click()
    await expect(pair(page)).toHaveAttribute('data-state', 'ask')
    expect(movements()).toBe('0')
    expect(balances()).toBe('50000.00 50000.00')
    expect(statusOf(out)).toBe('needs_review -')
  })

  test('B9: anotado a mano con el Buzón abierto, confirmar vuelve a preguntar', async ({ page }) => {
    const email = leftNotice()
    await openInbox(page)
    await expect(page.getByTestId('destination-question')).toBeVisible()
    const tx = byHand({ transfer_to_account_id: 'null' })
    await page.getByTestId('destination-other').click()
    await expect(question(page)).toBeVisible()
    expect(movements()).toBe('1')
    await page.getByTestId('already-yes').click()
    await expect(question(page)).toHaveAttribute('data-state', 'done')
    expect(statusOf(email)).toBe(`recorded ${tx}`)
  })

  test('B9 desde el formulario: avisa sin perder lo escrito, y «Verlo» lleva a la pregunta', async ({ page }) => {
    const email = notice({ eventType: 'purchase', accountLast4: '7410', amount: '350.00', merchant: 'Comedor Ana' }, 'forwarded_email')
    await openInbox(page)
    await page.getByTestId('inbox-review').click()
    await expect(page.locator('#tx-form')).toBeVisible()
    byHand({ type: "'expense'", transfer_to_account_id: 'null', target_amount: 'null', amount: '350', account_id: `'${ids[CARD]}'` })
    await page.getByTestId('tx-submit').click()
    const warning = page.getByTestId('error-db.already_recorded')
    await expect(warning).toBeVisible()
    await expect(page.locator('#tx-form')).toBeVisible()
    expect(movements()).toBe('1')
    await warning.locator('button[data-action]').click()
    await expect(question(page)).toHaveAttribute('data-review-id', email)
  })

  test('B10: cambió mientras miraba: no une nada y deja buscar de nuevo', async ({ page }) => {
    const tx = byHand()
    const email = leftNotice()
    const errors = watch(page)
    await openInbox(page)
    await expect(question(page)).toBeVisible()
    sql(`update transactions set date = date - 30 where id = '${tx}'`)
    await page.getByTestId('already-yes').click()
    await expect(page.getByTestId('already-changed')).toBeVisible()
    expect(statusOf(email)).toBe('needs_review -')
    await snap(page, '92-changed', errors)
    await page.getByTestId('already-again').click()
    await expect(page.getByTestId('destination-question')).toBeVisible()
  })

  test('B11/B13: otro monto no pregunta: el Buzón de hoy', async ({ page }) => {
    byHand({ amount: '2000.01', target_amount: '2000.01' })
    leftNotice()
    await openInbox(page)
    await expect(page.getByTestId('destination-question')).toBeVisible()
    await expect(question(page)).toHaveCount(0)
  })

  test('B14: sin conexión se ve y los botones esperan', async ({ page, context }) => {
    byHand()
    leftNotice()
    await openInbox(page)
    await expect(question(page)).toBeVisible()
    await context.setOffline(true)
    await expect(page.getByTestId('already-offline')).toBeVisible()
    await expect(page.getByTestId('already-yes')).toBeDisabled()
    await expect(page.getByTestId('already-no')).toBeDisabled()
    await context.setOffline(false)
    await expect(page.getByTestId('already-yes')).toBeEnabled()
  })

  test('respondido uno, el siguiente toma su lugar', async ({ page }) => {
    byHand()
    leftNotice()
    leftNotice({ amount: '77.00' })
    await openInbox(page)
    while (!(await question(page).isVisible())) {
      await page.getByTestId('inbox-next').click()
      await expect(page.getByTestId('already-recorded').or(page.getByTestId('destination-question'))).toBeVisible()
    }
    await page.getByTestId('already-yes').click()
    await expect(question(page)).toHaveAttribute('data-state', 'done')
    const step = page.getByTestId('inbox-next')
    await ((await step.isEnabled()) ? step : page.getByTestId('inbox-previous')).click()
    await expect(page.getByTestId('destination-question')).toBeVisible()
    await expect(question(page)).toHaveCount(0)
  })

  // Through the ingestion, like the worker does.
  function arrive(key: string, event: object) {
    sql(`insert into ingestion_addresses (user_id, alias) values ('${userId}', substr(md5('${userId}'), 1, 12)) on conflict (user_id) do nothing`)
    const alias = one(`select alias from ingestion_addresses where user_id = '${userId}'`)
    const id = one(`select email_id from public.ingestion_receive('${alias}', '${key}-${Date.now()}', 'alertas@demo-bank.test', 'Aviso QA', now(), 'raw/${key}')`)
    const full = { bankId: 'demo', currency: 'DOP', occurredOn: one('select public.today_rd()'), ...event }
    const result = { status: 'parsed', confidence: 0.95, parserVersion: 'core-test', bankId: 'demo', templateId: 't', trace: [], event: full, bodyText: 'Texto de prueba' }
    sql(`select public.ingest_bank_transaction('${id}', '${JSON.stringify(result)}'::jsonb)`)
    return id
  }

  test('J1: un gasto a mano y luego su aviso; se pregunta y «No, es otro» lo anota aparte', async ({ page }) => {
    byHand({ type: "'expense'", transfer_to_account_id: 'null', target_amount: 'null', amount: '350' })
    const email = arrive('compra', { eventType: 'purchase', accountLast4: '4821', amount: '350.00', merchant: 'Comedor Ana', occurredAt: '12:30' })
    expect(statusOf(email)).toBe('needs_review -')
    expect(movements()).toBe('1')
    await openInbox(page)
    await expect(question(page)).toHaveAttribute('data-count', '1')
    await page.getByTestId('already-no').click()
    await page.getByTestId('inbox-review').click()
    await page.getByTestId('tx-submit').click()
    await expect.poll(() => statusOf(email)).toMatch(/^recorded /)
    expect(movements()).toBe('2')
  })

  test('I1-I2: el banco repite un aviso sin número ni hora; se pregunta y el dinero cuenta una vez', async ({ page }) => {
    const tx = byHand({ amount: '1500', target_amount: '1500', date: 'public.today_rd()' })
    const before = balances()
    const event = { eventType: 'transfer_in', accountLast4: '0937', amount: '1500.00', merchant: 'Depósito en sucursal · OFICINA DEMO' }
    expect(statusOf(arrive('igual-1', event))).toBe(`recorded ${tx}`)
    const repeated = arrive('igual-2', event)
    expect(statusOf(repeated)).toBe('needs_review -')
    await openInbox(page)
    await expect(question(page)).toHaveAttribute('data-count', '1')
    await page.getByTestId('already-yes').click()
    await expect(question(page)).toHaveAttribute('data-state', 'done')
    expect(statusOf(repeated)).toBe(`recorded ${tx}`)
    expect(balances()).toBe(before)
    expect(movements()).toBe('1')
  })

  test('al recargar, el Buzón lee los pendientes de nuevo y no la copia guardada', async ({ page }) => {
    // The "something changed" mark never moves: the restored copy is all the app would have.
    await page.route('**/rest/v1/rpc/my_data_version', (route) => route.fulfill({ json: '2026-12-01T00:00:00+00:00' }))
    const old = leftNotice()
    await openInbox(page)
    await expect(page.getByTestId('destination-question')).toBeVisible()
    // Until the copy with the old email is on the device.
    await expect.poll(() => page.evaluate((id) => new Promise<boolean>((done) => {
      const open = indexedDB.open('keyval-store')
      open.onsuccess = () => {
        const all = open.result.transaction('keyval').objectStore('keyval').getAll()
        all.onsuccess = () => { open.result.close(); done(JSON.stringify(all.result).includes(id)) }
      }
    }), old)).toBe(true)
    clearMovements()
    bothNotices()
    await page.reload()
    await page.getByTestId('inbox-trigger').click()
    await expect(pair(page)).toBeVisible()
  })

  for (const theme of ['light', 'dark'] as const)
    test(`teléfono ${theme}: cabe sin desborde, y con movimiento reducido no se anima`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      byHand()
      leftNotice()
      const errors = watch(page)
      await signIn(page)
      await page.evaluate((value) => localStorage.setItem('theme', value), theme)
      await page.reload()
      await page.getByTestId('inbox-trigger').click()
      await expect(question(page)).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
      await snap(page, `92-phone-${theme}`, errors)
      await page.getByTestId('already-yes').click()
      await expect(question(page)).toHaveAttribute('data-state', 'done')
      await snap(page, `92-phone-${theme}-joined`, errors)
      clearMovements()
      bothNotices()
      await page.reload()
      await page.getByTestId('inbox-trigger').click()
      await expect(pair(page)).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
      await snap(page, `92-phone-${theme}-pair`, errors)
    })
})
