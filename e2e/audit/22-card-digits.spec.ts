import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Account editor → other card digits (doc 06 §3.3, §5.4): the digits that identify an account in
// bank emails. Adding them requeues the pending emails that now match; removing never touches
// balances. Requires 01 (audit user).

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
  await expect(dialog).toBeVisible()
  return dialog
}

const chips = (scope: ReturnType<Page['getByRole']>) => scope.getByRole('list', { name: 'Dígitos que reconocemos' })
const aliasRow = (last4: string) =>
  sql(`select coalesce(max(source), 'none') from account_digit_aliases where account_id = '${accountId}' and last4 = '${last4}'`)

test.describe.serial('Editor de cuenta → dígitos de otras tarjetas', () => {
  test.beforeAll(() => setup())

  test('veo los dígitos que la app aprendió de un correo', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    const editor = await openEditor(page)
    await expect(chips(editor)).toContainText('•••• 2222')
    await expect(chips(editor)).toContainText('aprendidos de un correo')
    await snap(page, '100-card-digits', errors)
  })

  test('agregar dígitos: aparecen y el correo pendiente con ellos sigue esperando mi confirmación', async ({ page }) => {
    await signIn(page)
    const editor = await openEditor(page)
    await editor.locator('#acc-extra-digits').fill('4444')
    await editor.getByRole('button', { name: 'Agregar' }).click()
    await expect(chips(editor)).toContainText('•••• 4444')
    await expect(page.getByText('Dígitos agregados. 1 correo pendiente del buzón ya sugiere esta cuenta.')).toBeVisible()
    expect(aliasRow('4444')).toBe('manual')
    // Each pending email is confirmed on its own (doc 06 §5.4): learning never records it.
    expect(sql(`select status from inbound_emails where id = '${emailId}'`)).toBe('needs_review')
    expect(sql(`select current_balance from accounts where id = '${accountId}'`), 'no balance change by itself').toBe('5000')
  })

  test('dígitos de otra cuenta en la misma moneda: el error de la BD, en el campo', async ({ page }) => {
    await signIn(page)
    const editor = await openEditor(page)
    await editor.locator('#acc-extra-digits').fill('9090')
    await editor.getByRole('button', { name: 'Agregar' }).click()
    await expect(editor.getByText('Otra cuenta en esa moneda ya termina en 9090')).toBeVisible()
    expect(aliasRow('9090')).toBe('none')
  })

  test('menos de 4 dígitos: no se puede agregar', async ({ page }) => {
    await signIn(page)
    const editor = await openEditor(page)
    await editor.locator('#acc-extra-digits').fill('12')
    await expect(editor.getByRole('button', { name: 'Agregar' })).toBeDisabled()
  })

  test('quitar dígitos: desaparecen y no cambia ningún saldo', async ({ page }) => {
    await signIn(page)
    const editor = await openEditor(page)
    await editor.getByRole('button', { name: 'Quitar 2222' }).click()
    await expect(chips(editor)).not.toContainText('2222')
    await expect.poll(() => aliasRow('2222')).toBe('none')
    expect(sql(`select current_balance from accounts where id = '${accountId}'`)).toBe('5000')
  })
})
