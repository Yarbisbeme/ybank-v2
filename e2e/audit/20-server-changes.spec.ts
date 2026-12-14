import { test, expect, type Page } from '@playwright/test'
import { auditUser, moveRow, signIn, snap, sql, watch } from './helpers'

// Requires 01 (audit user with "Nómina").
// Regression (2026-11-30): with the app open, a movement written by the server (bank email
// ingestion) did not show up: the cached movements were trusted for an hour, so neither moving
// between screens nor coming back to the tab asked the server again. (A full reload did refetch.)
// The app now checks my_data_version() on focus and every minute, and refreshes when it moved.

/** Inserts a movement the way ingestion does: save_transaction acting as the user, outside the app. */
function serverIncome(userId: string, accountId: string, description: string) {
  sql(`select set_config('request.jwt.claims', json_build_object('sub', '${userId}', 'role', 'authenticated')::text, false),
              public.save_transaction(jsonb_build_object('type', 'income', 'account_id', '${accountId}', 'amount', 123.45,
                'date', (now() at time zone 'America/Santo_Domingo')::date, 'description', '${description}'))`)
}

/** Resolves once the app's offline cache in IndexedDB contains `text` (it is written with a delay). */
async function persisted(page: Page, text: string) {
  await expect
    .poll(() =>
      page.evaluate(
        (needle) =>
          new Promise<boolean>((resolve) => {
            const open = indexedDB.open('keyval-store')
            open.onerror = () => resolve(false)
            open.onsuccess = () => {
              const db = open.result
              if (!db.objectStoreNames.contains('keyval')) return resolve(false)
              const req = db.transaction('keyval').objectStore('keyval').getAll()
              req.onsuccess = () => resolve(JSON.stringify(req.result).includes(needle))
              req.onerror = () => resolve(false)
            }
          }),
        text,
      ),
    )
    .toBe(true)
}

/** The user switches to another tab and comes back. */
async function leaveAndReturn(page: Page) {
  await page.evaluate(() => {
    const set = (state: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    }
    set('hidden')
    set('visible')
  })
}

test('with the app open, a movement written by the server shows up when the user returns', async ({ page }) => {
  const errors = watch(page)
  const { email } = auditUser()
  const accountId = sql(`select a.id from accounts a join auth.users u on u.id = a.user_id where u.email = '${email}' and a.name = 'Nómina'`)
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const before = `Antes ${Date.now()}`
  const after = `Desde el servidor ${Date.now()}`

  serverIncome(userId, accountId, before)
  await signIn(page)
  await page.goto(`/accounts?accountId=${accountId}`)
  await expect(moveRow(page, before).filter({ visible: true }).first()).toBeVisible()
  // The account's movements are now cached on the device, as in real use.
  await persisted(page, before)

  serverIncome(userId, accountId, after)
  await leaveAndReturn(page)
  await expect(moveRow(page, after).filter({ visible: true }).first()).toBeVisible()
  await snap(page, '50-server-changes', errors)
})
