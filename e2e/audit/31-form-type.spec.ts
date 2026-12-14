import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql, moveRow } from './helpers'

// Bug reported by the owner (2026-12-01): the movement form always opened on "Salida", whatever
// the movement or the bank email was. The form must open on the type of what it shows.
// Uses the shared audit user from 01 ("Nómina" and "Efectivo").

let userId = ''
let nomina = ''
let efectivo = ''
const created: string[] = []

const typeTab = (page: Page) =>
  page.getByRole('dialog').getByRole('radiogroup', { name: 'Tipo de movimiento' }).getByRole('radio', { checked: true })

function seedMovement(type: 'income' | 'transfer', description: string) {
  // A plain insert, like 08 and 19: the balance trigger keeps the accounts right.
  const id = sql(`insert into transactions (user_id, account_id, transfer_to_account_id, type, amount, description, date)
    values ('${userId}', '${type === 'income' ? efectivo : nomina}', ${type === 'transfer' ? `'${efectivo}'` : 'null'},
            '${type}', 150, '${description}', to_char(now(), 'YYYY-MM-DD')::date)
    returning id`).split('\n')[0]
  created.push(id)
  return id
}

test.describe.serial('Formulario: abre en el tipo del movimiento', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    nomina = sql(`select id from accounts where user_id = '${userId}' and name = 'Nómina'`)
    efectivo = sql(`select id from accounts where user_id = '${userId}' and name = 'Efectivo'`)
  })

  test.afterAll(() => {
    for (const id of created) sql(`delete from transactions where id = '${id}'`)
  })

  test('editar un ingreso abre en "Entrada"', async ({ page }) => {
    seedMovement('income', 'Ingreso tipo QA')
    await signIn(page)
    await page.goto('/transactions')
    await moveRow(page, 'Ingreso tipo QA').first().click()
    await expect(typeTab(page)).toHaveAccessibleName('Entrada')
  })

  test('editar un traspaso abre en "Traspaso"', async ({ page }) => {
    seedMovement('transfer', 'Traspaso tipo QA')
    await signIn(page)
    await page.goto('/transactions')
    await moveRow(page, 'Traspaso tipo QA').first().click()
    // Transfers open their detail first (the DB adds the transferred amount as a line).
    await page.getByRole('dialog').getByRole('button', { name: 'Editar traspaso' }).click()
    await expect(typeTab(page)).toHaveAccessibleName('Traspaso')
  })

  test('en la misma página: registrar uno nuevo, cerrar y abrir un ingreso y un traspaso', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    await page.getByRole('button', { name: 'Registrar movimiento' }).filter({ visible: true }).first().click()
    await expect(typeTab(page)).toHaveAccessibleName('Salida')
    await page.keyboard.press('Escape')
    await moveRow(page, 'Ingreso tipo QA').first().click()
    await expect(typeTab(page)).toHaveAccessibleName('Entrada')
    await page.keyboard.press('Escape')
    await moveRow(page, 'Traspaso tipo QA').first().click()
    await page.getByRole('dialog').getByRole('button', { name: 'Editar traspaso' }).click()
    await expect(typeTab(page)).toHaveAccessibleName('Traspaso')
  })

  test('anotar un aviso de entrada del Buzón abre en "Entrada"', async ({ page }) => {
    const dedupe = `e2e-type-in-${Date.now()}`
    const event = { eventType: 'transfer_in', amount: '300.00', currency: 'DOP', occurredOn: '2026-12-01', counterpartyName: 'Cliente QA' }
    const emailId = sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, subject, event, received_at)
      values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', 'needs_review', null, 'Transferencia recibida', '${JSON.stringify(event)}'::jsonb, now())
      returning id`).split('\n')[0]
    try {
      await signIn(page)
      // The Buzón opens from Inicio only (owner 2026-12-14).
      await page.goto('/dashboard')
      await page.getByTestId('inbox-trigger').filter({ visible: true }).click()
      await page.locator(`[data-review-id="${emailId}"]`).getByRole('button', { name: 'Revisar y anotar' }).click()
      await expect(typeTab(page)).toHaveAccessibleName('Entrada')
    } finally {
      sql(`delete from inbound_emails where id = '${emailId}'`)
    }
  })
})
