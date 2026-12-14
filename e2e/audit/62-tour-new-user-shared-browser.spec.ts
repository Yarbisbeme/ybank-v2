import { test, expect } from '@playwright/test'
import { newAuditEmail, signIn, sql } from './helpers'

// QA 2026-12-08: a new user who signs up in a browser another user had used never got the tour.
// The offline cache (IndexedDB) restored the previous user's profile ("tour already seen").
// The cache now belongs to its owner and is thrown away for anyone else. Requires 01 (audit user).

// True once idb-keyval's store holds a persisted cache with the profile query in it.
// It never opens a database that does not exist yet: opening one would create it
// without its object store and break idb-keyval for the rest of the run.
async function persistedProfile(): Promise<boolean> {
  const dbs = await indexedDB.databases()
  if (!dbs.some((db) => db.name === 'keyval-store')) return false
  return new Promise((resolve) => {
    const open = indexedDB.open('keyval-store')
    open.onerror = () => resolve(false)
    open.onsuccess = () => {
      const db = open.result
      if (!db.objectStoreNames.contains('keyval')) {
        db.close()
        resolve(false)
        return
      }
      const all = db.transaction('keyval').objectStore('keyval').getAll()
      all.onsuccess = () => {
        db.close()
        resolve(all.result.some((value) => typeof value === 'string' && value.includes('user-profile')))
      }
      all.onerror = () => {
        db.close()
        resolve(false)
      }
    }
  })
}

test('un usuario nuevo en un navegador ya usado ve la guía y su propio perfil', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page) // user A: tour already seen
  await expect(page.locator('[data-tour="hero-balance"]').first()).toBeVisible()
  // Wait until the persister (which throttles writes) has stored A's profile in IndexedDB.
  await expect.poll(() => page.evaluate(persistedProfile), { timeout: 15_000 }).toBe(true)

  // A's session ends without signing out in this tab (expired or replaced cookies).
  await context.clearCookies()

  const email = newAuditEmail()
  await page.goto('/sign-up')
  await page.getByLabel(/Nombre completo/).fill('Zoe Nueva')
  await page.getByLabel(/Correo electrónico/).fill(email)
  await page.getByLabel(/Contraseña/).fill('audit-pass-123')
  await page.locator('form button[type="submit"]').first().click()
  await page.waitForURL(/onboarding|dashboard/, { timeout: 20_000 })
  await page.locator('select').first().selectOption({ label: 'Banco Popular' })
  await page.locator('#accountName').fill('Nómina')
  await page.locator('#initialBalance').fill('25000')
  await page.getByRole('button', { name: /guardar cuenta/i }).click()
  await page.getByRole('button', { name: /entrar a ybank/i }).click()
  await page.waitForURL(/dashboard/, { timeout: 30_000 })

  // B's own profile: B's name and B's tour.
  await expect(page.getByTestId('header-greeting')).toHaveAttribute('data-name', 'Zoe', { timeout: 15_000 })
  const skip = page.getByRole('button', { name: 'Saltar' })
  await expect(skip).toBeVisible({ timeout: 15_000 })
  await skip.click()
  await expect
    .poll(() => sql(`select p.tour_completed from profiles p join auth.users u on u.id = p.id where u.email = '${email}'`))
    .toBe('t')
})
