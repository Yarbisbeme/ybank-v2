import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Audit (doc 07, pending items): receipt split, filters (category, search, tag) and
// pagination of /transactions. Asserts the expected behaviour; money checked in the DB.
// Requires 01 (audit user).

const ACCOUNT = 'Auditoria filtros QA'
const SPLIT = 'Split QA'
const TAGGED = 'Con etiqueta QA'
const TAG = 'etiqueta-qa'
const PAGED = 'Paginado QA'
const PAGED_COUNT = 23

let userId = ''
let accountId = ''
const category = (name: string) =>
  sql(`select id from categories where name = '${name}' and parent_id is null and user_id is null limit 1`)

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  const mine = `(select id from accounts where user_id = '${userId}' and name = '${ACCOUNT}')`
  sql(`delete from transactions where account_id in ${mine}`)
  sql(`delete from tags where user_id = '${userId}' and name = '${TAG}'`)
  sql(`delete from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)
  accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
    values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${ACCOUNT}', 'savings', 'DOP', 100000, 100000)
    returning id`).split('\n')[0]

  // A tagged expense and many small ones for paging (seeded: the form is covered by 02/03).
  const tagged = sql(`insert into transactions (user_id, account_id, type, amount, description, date, category_id)
    values ('${userId}', '${accountId}', 'expense', 75, '${TAGGED}', public.today_rd(), '${category('Transporte')}') returning id`).split('\n')[0]
  const tag = sql(`insert into tags (user_id, name) values ('${userId}', '${TAG}') returning id`).split('\n')[0]
  sql(`insert into transaction_tags (transaction_id, tag_id) values ('${tagged}', '${tag}')`)
  sql(`insert into transactions (user_id, account_id, type, amount, description, date)
    select '${userId}', '${accountId}', 'expense', 1, '${PAGED} ' || lpad(n::text, 2, '0'), public.today_rd() - (n || ' days')::interval
    from generate_series(1, ${PAGED_COUNT}) n`)
  return { tag }
}

// The paged movements, by their own seeded descriptions (test data, not UI copy).
const rows = (page: Page) =>
  page.locator('main').getByTestId('move-row').filter({
    has: page.getByTestId('move-row-title').filter({ hasText: new RegExp(`^${PAGED} \\d{2}$`) }),
  })
const rowTitled = (page: Page, title: string) =>
  page.locator('main').getByTestId('move-row').filter({
    has: page.getByTestId('move-row-title').filter({ hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }),
  })
const pageStatus = (page: Page) => page.getByTestId('pagination-status')

test.describe.serial('Desglose de recibo, filtros y paginación', () => {
  let tagId = ''
  test.beforeAll(() => {
    tagId = setup().tag
  })

  test('desglosar un gasto: el saldo baja por el total y cada ítem guarda su categoría', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.getByRole('button', { name: /registrar movimiento/i }).first().click()
    const form = page.locator('#tx-form')
    await page.getByRole('radio', { name: 'Salida', exact: true }).click()
    await form.getByPlaceholder('0.00').first().fill('1000')
    const account = form.getByRole('combobox', { name: 'Seleccionar cuenta...' })
    await account.click()
    await account.fill(ACCOUNT)
    await page.getByRole('option').filter({ hasText: ACCOUNT }).first().click()
    await form.getByPlaceholder('Nota u observación...').fill(SPLIT)
    await form.getByRole('button', { name: 'Desglosar recibo' }).click()

    const fillItem = async (index: number, name: string, cat: string, amount: string) => {
      await form.getByLabel('Concepto del ítem').nth(index).fill(name)
      const c = form.getByRole('combobox', { name: 'Categoría del ítem' }).nth(index)
      await c.click()
      await c.fill(cat)
      await page.getByRole('option').filter({ hasText: cat }).first().click()
      await form.getByLabel('Importe del ítem').nth(index).fill(amount)
    }
    await fillItem(0, 'Comida perro', 'Mascotas', '600')
    await form.getByRole('button', { name: 'Añadir ítem' }).click()
    await fillItem(1, 'Libro', 'Educación', '400')
    await snap(page, '95-split-form', errors)
    await page.locator('button[type="submit"][form="tx-form"]').click()

    await expect.poll(() => sql(`select current_balance from accounts where id = '${accountId}'`)).toBe(String(100000 - 75 - PAGED_COUNT - 1000))
    expect(
      sql(`select string_agg(i.name || ':' || i.unit_price::int || ':' || c.name, ', ' order by i.unit_price desc)
           from transaction_items i join transactions t on t.id = i.transaction_id join categories c on c.id = i.category_id
           where t.account_id = '${accountId}' and t.description = '${SPLIT}'`),
    ).toBe('Comida perro:600:Mascotas, Libro:400:Educación')
    expect(sql(`select count(*) from public.account_balance_check() where account_id = '${accountId}' and abs(difference) > 0.005`)).toBe('0')
  })

  test('la fila del desglose dice "Desglosado" y cuántos ítems tiene', async ({ page }) => {
    await signIn(page)
    await page.goto(`/transactions?search=${encodeURIComponent(SPLIT)}`)
    const row = rowTitled(page, SPLIT).first()
    await expect(row).toBeVisible()
    await expect(row).toHaveAttribute('data-subtitle', 'split')
    await expect(row).toHaveAttribute('data-item-count', '2')
  })

  test('filtrar por categoría muestra solo el ítem de esa categoría, con su monto', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto(`/transactions?categoryId=${category('Mascotas')}`)
    // One row per matching item, titled by the server as "<movement> ↳ <item>" (both test data).
    const item = rowTitled(page, `${SPLIT} ↳ Comida perro`)
    await expect(item).toBeVisible()
    await expect(item).toHaveAttribute('data-amount', '600')
    await expect(page.locator('main').getByTestId('move-row-title').filter({ hasText: 'Libro' })).toHaveCount(0)
    await snap(page, '96-filter-category', errors)
  })

  test('buscar por descripción desde la barra deja solo lo que coincide', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    await page.getByRole('textbox', { name: 'Buscar movimientos' }).filter({ visible: true }).first().fill(TAGGED)
    await expect(rowTitled(page, TAGGED).first()).toBeVisible()
    await expect(rowTitled(page, SPLIT)).toHaveCount(0)
  })

  test('filtrar por etiqueta muestra solo los movimientos con esa etiqueta', async ({ page }) => {
    await signIn(page)
    await page.goto(`/transactions?tagId=${tagId}`)
    await expect(rowTitled(page, TAGGED).first()).toBeVisible()
    await expect(rowTitled(page, SPLIT)).toHaveCount(0)
    await expect(rows(page)).toHaveCount(0)
  })

  test('paginación: 10 por página, sin repetir ni perder movimientos', async ({ page }) => {
    await signIn(page)
    await page.goto(`/transactions?accountId=${accountId}&search=${encodeURIComponent(PAGED)}`)
    const seen = new Set<string>()
    const collect = async () => {
      // The page label changes at once; the previous page's rows stay (aria-busy) until the new
      // ones arrive. Collect only the rows of the page the label says.
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0)
      await expect(rows(page).first()).toBeVisible()
      for (const text of await rows(page).getByTestId('move-row-title').allInnerTexts()) seen.add(text)
    }
    await expect(pageStatus(page)).toHaveAttribute('data-page', '1')
    await collect()
    expect(await rows(page).count()).toBe(10)
    await page.getByRole('button', { name: 'Siguiente' }).click()
    await expect(pageStatus(page)).toHaveAttribute('data-page', '2')
    await collect()
    await page.getByRole('button', { name: 'Siguiente' }).click()
    await expect(pageStatus(page)).toHaveAttribute('data-page', '3')
    await collect()
    expect(seen.size, 'every seeded movement shown exactly once').toBe(PAGED_COUNT)
  })

  test('filtrar por categoría pagina todos los resultados, no solo la primera página', async ({ page }) => {
    const cat = category('Viajes')
    expect(cat).not.toBe('')
    sql(`update transactions set category_id = '${cat}' where account_id = '${accountId}' and description like '${PAGED}%'`)
    await signIn(page)
    await page.goto(`/transactions?accountId=${accountId}&categoryId=${cat}`)
    await expect(rows(page)).toHaveCount(10)
    await expect(pageStatus(page)).toHaveAttribute('data-page', '1')
    await page.getByRole('button', { name: 'Siguiente' }).click()
    await page.getByRole('button', { name: 'Siguiente' }).click()
    await expect(pageStatus(page)).toHaveAttribute('data-page', '3')
    await expect(rows(page)).toHaveCount(PAGED_COUNT - 20)
  })

  test('paginación en el teléfono: solo dos flechas, sin texto', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await page.goto(`/transactions?accountId=${accountId}&search=${encodeURIComponent(PAGED)}`)
    const previous = page.getByRole('button', { name: 'Página anterior' })
    const next = page.getByRole('button', { name: 'Página siguiente' })
    await expect(previous).toBeDisabled()
    await expect(next).toBeEnabled()
    // No words on screen: the page status is only for screen readers, the labelled buttons are gone.
    await expect(pageStatus(page)).toHaveAttribute('data-pages', '3')
    await expect(pageStatus(page)).toHaveClass(/\bsr-only\b/)
    await expect(page.getByRole('button', { name: 'Siguiente', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Anterior', exact: true })).toHaveCount(0)
    // Left arrow on the left edge, right arrow on the right one.
    const [left, right] = [await previous.boundingBox(), await next.boundingBox()]
    expect(left && right && left.x < right.x).toBe(true)
    await page.getByRole('button', { name: 'Página siguiente' }).scrollIntoViewIfNeeded()
    await snap(page, '19-mobile-pagination', [])

    await next.click()
    await expect(pageStatus(page)).toHaveAttribute('data-page', '2')
    await expect(previous).toBeEnabled()
  })
})
