import { test, expect } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Prod, 2026-12-09: a new person's Gmail forwarding confirmation arrived (with its link) while
// Ajustes → Correos del banco was open, and the "Confirmar en Gmail" button never appeared: the
// arrivals were cached for an hour and nothing said an email had come. my_data_version() now moves
// with bank emails and DataVersionSync refreshes them. Requires 01.

let userId = ''

test.describe.serial('Correos del banco al día sin recargar', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`delete from inbound_emails where user_id = '${userId}'`)
  })
  test.afterAll(() => sql(`delete from inbound_emails where user_id = '${userId}'`))

  test('la confirmación de Gmail llega con la pestaña abierta: aparece "Confirmar en Gmail"', async ({ page }) => {
    await signIn(page)
    // The page's first reading of the version is only a baseline. If it answered after the insert
    // below, the email would already be in it and nothing would ever look new: wait for it first.
    const baseline = page.waitForResponse((r) => r.url().includes('/rpc/my_data_version') && r.ok())
    await page.goto('/transactions/emails')
    await baseline
    await expect(page.getByTestId('bank-email-pass')).toBeVisible()
    await expect(page.getByTestId('gmail-confirm-link')).toHaveCount(0)

    // Gmail's confirmation arrives and is read (fictitious link of the shape Gmail sends).
    sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, reason_code, template_id, subject, confirmation_url, processed_at)
         values ('${userId}', 'e2e-live-${Date.now()}', null, 'ignored', 'gmail_forwarding_confirmation', 'gmail_forwarding_confirmation',
                 'forwarding-confirmation', 'Confirmación', 'https://mail-settings.google.com/mail/vf-%5BANGjdJ_e2eLive%5D', now())`)

    // Coming back to the tab is enough (no reload); the minute poll would get there too.
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await expect(page.getByTestId('gmail-confirm-link')).toBeVisible({ timeout: 70_000 })
  })
})
