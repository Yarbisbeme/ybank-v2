import { expect, test } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// An email too big to be read (doc 06 §3.2, O1): the Buzón says it came and what to do.
//
//   Escenario: el aviso dice por qué no se leyó y cómo traer el estado; no ofrece anotarlo
//   Escenario: su título abre el correo, que explica que no hay texto
//   Escenario: «Listo» lo quita, con Deshacer, y no crea ningún movimiento
//
// The row is the one ingest_bank_transaction leaves (supabase/tests/oversized_email.test.sql).
// Requires 01.

test('un correo demasiado pesado deja un aviso, no un movimiento', async ({ page }) => {
  const errors = watch(page)
  const userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
  const movements = () => sql(`select count(*) from transactions where user_id = '${userId}'`)
  const before = movements()
  sql(`delete from inbound_emails where user_id = '${userId}'`)
  const id = sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, reason_code, subject, bank_id, from_address, received_at)
    values ('${userId}', 'e2e-big-${Date.now()}', 'e2e/big.eml', 'needs_review', 'email_too_large', 'email_too_large',
            'Tu estado de cuenta de noviembre', 'qik', 'notificaciones@qik.do', '2026-12-10T13:00:00Z')
    returning id`).split('\n')[0]

  await signIn(page)
  await page.goto('/transactions')
  await page.getByRole('button', { name: /Abrir buzón/ }).first().click()
  const inbox = page.getByRole('dialog', { name: 'Buzón' })
  const row = inbox.locator(`[data-review-id="${id}"]`)
  const reason = row.getByTestId('review-reason')
  await expect(reason).toHaveAttribute('data-reason', 'email_too_large')
  // The copy is the requirement here: it must say where the statement can still be read.
  await expect(reason).toContainText('Importar estado')
  await expect(row.getByRole('button', { name: 'Anotar' })).toHaveCount(0)
  await snap(page, '210-oversized-email', errors)
  // Design exam: the notice at 390 px and in the dark.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(reason).toBeInViewport()
  await snap(page, '210-oversized-email-390', errors)
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await snap(page, '210-oversized-email-390-dark', errors)
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))
  await page.setViewportSize({ width: 1280, height: 800 })

  await row.getByRole('button', { name: /Tu estado de cuenta de noviembre/ }).click()
  await expect(inbox.getByTestId('inbound-email-unavailable')).toBeVisible()
  await snap(page, '211-oversized-email-open', errors)
  await page.keyboard.press('Escape')

  await row.getByRole('button', { name: 'Listo', exact: true }).click()
  await expect(page.getByTestId('inbox-removed-notice')).toBeVisible()
  await expect.poll(() => sql(`select status from inbound_emails where id = '${id}'`), { timeout: 10_000 }).toBe('dismissed')
  expect(movements()).toBe(before)
  expect(errors).toEqual([])
})
