import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Buzón (owner 2026-12-08): a bank email naming an account YBank does not have active.
//
//   Escenario: la cuenta está archivada → "Reactivar … y registrar" la reactiva y el correo se vuelve a leer
//   Escenario: no la tengo → "Crear cuenta Banreservas …4321" abre el formulario lleno; al guardar, se vuelve a leer
//   Escenario: nada se reactiva ni se crea sin que yo toque el botón
// Checked in local Postgres (account active / created, email back in the queue). Requires 01.

const ARCHIVED = 'BHD QA viejo'
let userId = ''
let archivedId = ''

function seedEmail(params: Record<string, unknown>, event: Record<string, unknown>, ago: string) {
  const dedupe = `e2e-missing-acc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  return sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, reason_code, reason_params, subject, event, received_at)
    values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', 'needs_review',
            'No encontramos una cuenta DOP terminada en ${params.last4}',
            'account_not_found_by_digits', '${JSON.stringify(params)}'::jsonb, 'Consumo con tu tarjeta',
            '${JSON.stringify(event)}'::jsonb, now() - interval '${ago}')
    returning id`).split('\n')[0]
}

const inbox = (page: Page) => page.getByRole('dialog', { name: 'Buzón' })
const action = (page: Page) => inbox(page).getByTestId('inbox-missing-account-action')

test.describe.serial('Buzón → cuenta que YBank no tiene activa', () => {
  let reactivateEmail = ''
  let createEmail = ''

  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    const bhd = sql(`select id from institutions where bank_code = 'bhd'`)
    const banreservas = sql(`select id from institutions where bank_code = 'banreservas'`)
    archivedId = sql(`insert into accounts (user_id, institution_id, name, type, currency, last_4_digits, is_active)
      values ('${userId}', '${bhd}', '${ARCHIVED}', 'savings', 'DOP', '7788', false) returning id`).split('\n')[0]
    const today = sql(`select current_date`)
    reactivateEmail = seedEmail(
      { currency: 'DOP', last4: '7788', archivedAccountId: archivedId, archivedAccountName: ARCHIVED, bankId: 'bhd', bankName: 'Banco BHD', institutionId: bhd },
      { eventType: 'purchase', bankId: 'bhd', amount: '1250', currency: 'DOP', accountLast4: '7788', merchant: 'Supermercado QA', occurredOn: today },
      '5 minutes',
    )
    createEmail = seedEmail(
      { currency: 'DOP', last4: '4321', bankId: 'banreservas', bankName: 'Banreservas', institutionId: banreservas },
      { eventType: 'purchase', bankId: 'banreservas', amount: '890', currency: 'DOP', accountLast4: '4321', merchant: 'Farmacia QA', occurredOn: today },
      '1 hour',
    )
  })

  test.afterAll(() => {
    const ids = [reactivateEmail, createEmail].filter(Boolean)
    if (ids.length) sql(`delete from inbound_emails where id in (${ids.map((id) => `'${id}'`).join(', ')})`)
  })

  test('archivada: "Reactivar … y registrar" la reactiva y el correo vuelve a la cola', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto('/transactions')
    await page.getByRole('button', { name: /^Abrir buzón, / }).click()
    await expect(inbox(page)).toBeVisible()

    await expect(action(page)).toContainText(ARCHIVED)
    await expect(action(page)).toHaveAttribute('data-offer', 'reactivate')
    // Nothing happens on its own.
    expect(sql(`select is_active from accounts where id = '${archivedId}'`)).toBe('f')
    await snap(page, '160-inbox-reactivate', errors)
    // 390 px: the long label fits as a full-width button, nothing overflows.
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(action(page)).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    await snap(page, '163-inbox-reactivate-mobile', errors)
    await page.setViewportSize({ width: 1440, height: 900 })

    await action(page).click()
    await expect.poll(() => sql(`select is_active from accounts where id = '${archivedId}'`)).toBe('t')
    await expect.poll(() => sql(`select status from inbound_emails where id = '${reactivateEmail}'`)).toBe('queued')
    await expect(page.getByTestId('inbox-offer-done-reactivate')).toContainText(ARCHIVED)
    expect(errors).toEqual([])
  })

  test('no la tengo: "Crear cuenta Banreservas …4321" abre el formulario lleno y al guardar se vuelve a leer', async ({ page }) => {
    const errors = watch(page)
    // Captured in dark; restored after.
    const theme = sql(`select coalesce(theme_preference, '') from profiles where id = '${userId}'`)
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await signIn(page)
    await page.goto('/transactions')
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.getByRole('button', { name: /^Abrir buzón, / }).click()
    await expect(inbox(page)).toBeVisible()

    await expect(action(page)).toHaveAttribute('data-offer', 'create')
    await expect(action(page)).toContainText('4321')
    await snap(page, '161-inbox-create-dark', errors)
    sql(`update profiles set theme_preference = ${theme ? `'${theme}'` : 'null'} where id = '${userId}'`)
    await action(page).click()

    const form = page.getByRole('dialog', { name: 'Nueva cuenta' })
    await expect(inbox(page)).toBeHidden()
    await expect(form).toBeVisible()
    await expect(form.locator('#acc-institution')).toHaveValue('Banreservas')
    await expect(form.locator('#acc-last4')).toHaveValue('4321')
    await snap(page, '162-inbox-create-form', errors)
    expect(sql(`select count(*) from accounts where user_id = '${userId}' and last_4_digits = '4321'`)).toBe('0')

    await form.locator('#acc-name').fill('Banreservas QA')
    await form.getByRole('button', { name: 'Crear cuenta' }).click()
    await expect(form).toBeHidden()
    await expect
      .poll(() => sql(`select count(*) from accounts where user_id = '${userId}' and last_4_digits = '4321' and currency = 'DOP' and is_active`))
      .toBe('1')
    await expect.poll(() => sql(`select status from inbound_emails where id = '${createEmail}'`)).toBe('queued')
    expect(errors).toEqual([])
  })
})
