import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Bug (staging, 2026-12-02): Cuentas did not open on the owner's phone, "Cannot read properties of
// undefined (reading 'name')". The offline cache (IndexedDB) kept the archived accounts as an
// earlier release shaped them (rows without `account`); the next release restored them under the
// same query key and read row.account.name. Every release wrote the same cache "buster" (''), so
// a cache from another release was always trusted.
//
// Escenario: abro la app tras una nueva versión con la caché que dejó la anterior
//   Entonces la caché vieja se descarta y Cuentas abre con datos frescos (nunca una pantalla rota)
// Requires 01.

const ARCHIVED = 'Archivada cache QA'
const CACHE_KEY = 'ybank-offline-REACT_QUERY_OFFLINE_CACHE'

/** Rewrites the persisted cache as an earlier release left it. */
async function ageTheCache(page: Page) {
  return page.evaluate(async (key) => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const req = indexedDB.open('keyval-store')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const read = (): Promise<unknown> =>
      new Promise((resolve, reject) => {
        const r = db.transaction('keyval').objectStore('keyval').get(key)
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    const raw = await read()
    if (!raw) return 'no-cache'
    const cache = typeof raw === 'string' ? JSON.parse(raw) : raw
    let touched = 0
    for (const q of cache.clientState.queries) {
      if (q.queryKey[0] === 'accounts' && q.queryKey[1] === 'archived' && Array.isArray(q.state.data)) {
        // The earlier shape: no `account` on each row.
        q.state.data = q.state.data.map((row: Record<string, unknown>) => {
          const old = { ...row }
          delete old.account
          return old
        })
        touched++
      }
    }
    cache.buster = '' // what every release wrote until now
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('keyval', 'readwrite')
      tx.objectStore('keyval').put(typeof raw === 'string' ? JSON.stringify(cache) : cache, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    return touched > 0 ? 'aged' : 'no-archived-query'
  }, CACHE_KEY)
}

test('con la caché de una versión anterior, Cuentas abre igual (la caché vieja se descarta)', async ({ page }) => {
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from accounts where user_id = '${userId}' and name = '${ARCHIVED}'`)
  sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active)
    values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${ARCHIVED}', 'savings', 'DOP', 0, 0, false)`)
  try {
    await signIn(page)
    await page.goto('/accounts')
    await expect(page.getByRole('button', { name: /cuentas? archivadas?/ })).toBeVisible()
    // The archived query has been written to IndexedDB (persistence is throttled).
    await expect.poll(() => ageTheCache(page), { timeout: 15_000 }).toBe('aged')

    await page.reload()
    await expect(page.getByRole('heading', { name: 'No pudimos abrir esta pantalla' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /cuentas? archivadas?/ })).toBeVisible()
    await page.getByRole('button', { name: /cuentas? archivadas?/ }).click()
    await expect(page.getByRole('dialog', { name: 'Cuentas archivadas' }).getByRole('button', { name: ARCHIVED })).toBeVisible()
  } finally {
    sql(`delete from accounts where user_id = '${userId}' and name = '${ARCHIVED}'`)
  }
})
