import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// The debit card of a savings account (docs/propuestas/tarjetas-de-debito.md, fase 2; approved
// mockup maquetas/tarjetas-de-debito): optional, one per account, saved with save_account_card and
// removed with remove_account_card + Deshacer. Its digits identify the account in bank emails.
// Requires 01 (audit user).

const ACCOUNT = 'Digitos QA'
const OTHER = 'Otra digitos QA'
let userId = ''
let accountId = ''
let emailId = ''

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from inbound_emails where user_id = '${userId}'`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${ACCOUNT}', '${OTHER}')`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', ${bank}, '${ACCOUNT}', 'savings', 'DOP', 5000, 5000, '1111') returning id`).split('\n')[0]
  sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
    values ('${userId}', ${bank}, '${OTHER}', 'savings', 'DOP', 0, 0, '9090')`)
  sql(`insert into account_digit_aliases (account_id, user_id, last4, source) values ('${accountId}', '${userId}', '2222', 'learned')`)
  const event = { bankId: 'popular', templateId: 'consumo', eventType: 'purchase', amount: '100.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '4444' }
  emailId = sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, subject, event)
    values ('${userId}', 'e2e-digits-${Date.now()}', 'e2e/digits.eml', 'needs_review', 'No encontramos una cuenta DOP terminada en 4444', 'Consumo',
            '${JSON.stringify(event)}'::jsonb) returning id`).split('\n')[0]
}

async function openEditor(page: Page) {
  await page.goto(`/accounts?accountId=${accountId}`)
  await page.getByRole('button', { name: `Abrir cuenta ${ACCOUNT}` }).first().click()
  const dialog = page.getByRole('dialog', { name: /editar cuenta/i })
  await expect(dialog.locator('#acc-name')).toBeVisible()
  return dialog
}

/** The account's debit card in the DB: "last4|network|expiry", or "none". */
const currentCard = () =>
  sql(`select coalesce(max(last4 || '|' || coalesce(network, '') || '|' || coalesce(expiry_date, '')), 'none')
       from account_digit_aliases where account_id = '${accountId}' and is_current`)
/** The card behind the account: arrow keys on the stack, as a keyboard user would. */
async function showDebit(editor: ReturnType<Page['getByRole']>) {
  await editor.getByTestId('account-card-stack').focus()
  await editor.getByTestId('account-card-stack').press('ArrowRight')
  await expect(editor.getByTestId('debit-card-panel')).toBeVisible()
}
const balance = () => sql(`select current_balance from accounts where id = '${accountId}'`)

test.describe.serial('Editor de cuenta → tarjeta de débito', () => {
  test.beforeAll(() => setup())
  // Its pending email would be the first card of the Buzón in later specs.
  test.afterAll(() => { if (emailId) sql(`delete from inbound_emails where id = '${emailId}'`) })

  test('sin tarjeta: una sola tarjeta, la acción de agregar y los dígitos que aprendió un correo', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const editor = await openEditor(page)
    await expect(editor.getByTestId('account-card-stack')).toHaveCount(0)
    await expect(editor.getByTestId('debit-card-add')).toBeVisible()
    await expect(editor.getByTestId('debit-learned')).toContainText('Tus correos nombran esta cuenta con la tarjeta •••• 2222.')
    await snap(page, '100-debit-card-none', errors)
  })

  test('agrego la tarjeta 4444: la cuenta y su tarjeta en el stack, y el correo pendiente sigue esperando', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const editor = await openEditor(page)
    await editor.getByTestId('debit-card-add').click()
    const panel = editor.getByTestId('debit-card-panel')
    await expect(panel).toBeVisible()
    await expect(editor.getByRole('tab', { name: 'Tarjeta de débito nueva' })).toHaveAttribute('aria-selected', 'true')
    // On the card: only its digits, network and expiry. No balance, no account fields.
    await expect(editor.locator('#acc-balance')).toHaveCount(0)
    await expect(editor.locator('#acc-name')).toHaveCount(0)
    await panel.locator('#acc-debit-last4').fill('4444')
    await panel.locator('#acc-debit-expiry').fill('0328')
    await panel.getByTestId('debit-network').getByRole('button', { name: 'VISA' }).click()
    await expect(editor.getByTestId('account-card-slot-debit')).toContainText('•••• 4444')
    await expect(editor.getByTestId('account-card-slot-debit')).toContainText('Vence 03/28')
    await snap(page, '101-debit-card-new', errors)

    await editor.getByRole('button', { name: 'Guardar cambios' }).click()
    await expect(editor).toBeHidden()
    await expect(page.getByText('1 correo pendiente del buzón ya sugiere esta cuenta.')).toBeVisible()
    expect(currentCard()).toBe('4444|visa|03/28')
    // Each pending email is confirmed on its own (doc 06 §5.4): learning never records it.
    expect(sql(`select status from inbound_emails where id = '${emailId}'`)).toBe('needs_review')
    expect(balance(), 'no balance change').toBe('5000')

    const again = await openEditor(page)
    await expect(again.getByRole('tab', { name: 'Tarjeta de débito terminada en 4444' })).toBeVisible()
    await expect(again.getByTestId('debit-card-add')).toHaveCount(0)
  })

  test('la tarjeta se renueva con otros dígitos: sigue siendo una, y los viejos pasan al historial', async ({ page }) => {
    await signIn(page)
    const editor = await openEditor(page)
    // A tap on the visible edge of the card behind brings it to the front.
    const behind = editor.getByRole('tab', { name: 'Tarjeta de débito terminada en 4444' })
    const box = (await behind.boundingBox())!
    await page.mouse.click(box.x + box.width - 12, box.y + box.height / 2)
    await expect(behind).toHaveAttribute('aria-selected', 'true')
    const panel = editor.getByTestId('debit-card-panel')
    await panel.locator('#acc-debit-last4').fill('5150')
    await expect(panel.getByTestId('digits-renew')).toHaveText('Al guardar, •••• 4444 pasa al historial: es la misma tarjeta, repuesta.')
    await editor.getByRole('button', { name: 'Guardar cambios' }).click()
    await expect(editor).toBeHidden()
    expect(currentCard()).toBe('5150|visa|03/28')
    expect(sql(`select count(*) from account_digit_aliases where account_id = '${accountId}' and last4 = '4444' and not is_current`)).toBe('1')

    const again = await openEditor(page)
    await showDebit(again)
    await expect(again.getByTestId('digits-history')).toContainText('Antes terminaba en •••• 4444')
  })

  test('dígitos de otra cuenta en la misma moneda: el error de la BD, en el campo, y nada se guarda', async ({ page }) => {
    await signIn(page)
    const editor = await openEditor(page)
    await showDebit(editor)
    const panel = editor.getByTestId('debit-card-panel')
    await panel.locator('#acc-debit-last4').fill('9090')
    await editor.getByRole('button', { name: 'Guardar cambios' }).click()
    await expect(panel.getByRole('alert')).toHaveText('Otra cuenta en esa moneda ya termina en 9090')
    await expect(editor).toBeVisible()
    expect(currentCard()).toBe('5150|visa|03/28')
  })

  test('quito la tarjeta: vuelve una sola tarjeta, ningún saldo cambia y «Deshacer» la trae de vuelta', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const editor = await openEditor(page)
    await showDebit(editor)
    await editor.getByTestId('debit-card-remove').click()
    await expect(editor.getByTestId('account-card-stack')).toHaveCount(0)
    await expect(editor.getByTestId('debit-card-add')).toBeVisible()
    const toast = page.getByText('Quitaste la tarjeta •••• 5150')
    await expect(toast).toBeVisible()
    await expect.poll(currentCard).toBe('none')
    expect(balance()).toBe('5000')
    await snap(page, '102-debit-card-removed', errors)

    await page.getByRole('button', { name: 'Deshacer' }).click()
    await expect.poll(currentCard).toBe('5150|visa|03/28')
    await expect(editor.getByRole('tab', { name: 'Tarjeta de débito terminada en 5150' })).toBeVisible()
  })
})
