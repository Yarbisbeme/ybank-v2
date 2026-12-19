import { test, expect, type Locator, type Page } from '@playwright/test'
import { chooseOnboardingBank, moveRowById, newAuditEmail, sql, watch } from './helpers'

// Grupo «Movimientos y Buzón» (owner approved the scenarios on 2026-12-18, with 20-row pages and
// «Sin categoría» in the list as in the receipt).
//
//   M8/MV1 Un movimiento se llama igual en la lista y en su recibo: su descripción, si no su
//          categoría, si no «sin descripción»; la segunda línea dice «Sin categoría» cuando no tiene
//   MV2    En el teléfono (360 y 390 px) un nombre largo usa dos líneas y no se corta
//   M7     Páginas de 20 filas, y en el teléfono la página con el total se ve entre las flechas
//   B1     El Buzón vacío lo dice una vez: sin descripción en la cabecera, sin título repetido
//
// UI found by data-testid and by the ids of the movements this spec seeds. Its own new user, so
// the Buzón starts empty and the list holds only what this spec writes.

const PASSWORD = 'audit-pass-123'
// Shaped like the audit's transfer names (about 30 characters, short words): one line cut it at
// 360 px before (MV2); two lines hold it whole. The title column there is about 150 px wide, so
// no word of the fixture may be longer than one line.
const LONG_TRANSFER = 'Transferencia al ahorro 104'
const FILLERS = 21
let email = ''
let userId = ''
let accountId = ''
const ids: Record<string, string> = {}

async function signUp(page: Page) {
  await page.goto('/sign-up')
  await page.locator('#signup-name').fill('Ana Movimientos')
  await page.locator('#signup-email').fill(email)
  await page.locator('#signup-password').fill(PASSWORD)
  await page.getByTestId('signup-submit').click()
  await page.waitForURL(/onboarding|dashboard/, { timeout: 20_000 })
  await chooseOnboardingBank(page, 'Banco Popular')
  await page.locator('#accountName').fill('Nómina')
  await page.getByTestId('onboarding-enter').click()
  await page.waitForURL(/dashboard/, { timeout: 30_000 })
}

async function signIn(page: Page) {
  await page.goto('/sign-in')
  await page.locator('#signin-email').fill(email)
  await page.locator('#signin-password').fill(PASSWORD)
  await page.getByTestId('signin-submit').click()
  await page.waitForURL(/dashboard/, { timeout: 20_000 })
  const tourCard = page.getByTestId('tour-card')
  if (await tourCard.isVisible().catch(() => false)) {
    while (await tourCard.count()) await tourCard.getByTestId('tour-next').click()
  }
}

/** Opens the list on the seeded account, once it has settled. */
async function openList(page: Page) {
  await page.goto(`/transactions?accountId=${accountId}`)
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0)
  await expect(moveRowById(page.locator('main'), ids.untitled)).toBeVisible()
}

/** The title opens the receipt; the receipt's title must read as the row's. */
async function expectSameName(page: Page, row: Locator) {
  const listed = (await row.getByTestId('move-row-title').innerText()).trim()
  await row.click()
  const receiptTitle = page.getByTestId('receipt-title').filter({ visible: true })
  await expect(receiptTitle).toBeVisible()
  expect((await receiptTitle.innerText()).trim()).toBe(listed)
  await page.keyboard.press('Escape')
  await expect(receiptTitle).toHaveCount(0)
}

test.describe.serial('Movimientos y Buzón', () => {
  test.beforeAll(() => {
    email = newAuditEmail()
  })

  test('B1: el Buzón vacío lo dice una vez', async ({ page }) => {
    test.setTimeout(120_000)
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signUp(page)
    userId = sql(`select id from auth.users where email = '${email}'`)
    accountId = sql(`select id from accounts where user_id = '${userId}' limit 1`)
    expect(accountId).not.toBe('')
    const tourCard = page.getByTestId('tour-card')
    await expect(tourCard).toBeVisible({ timeout: 15_000 })
    while (await tourCard.count()) await tourCard.getByTestId('tour-next').click()

    await page.getByTestId('inbox-trigger').click()
    await expect(page.getByTestId('inbox-clear')).toBeVisible()
    await expect(page.getByTestId('inbox-clear-body')).toBeVisible()
    // Said once: the header carries only «Buzón», with no line of its own under it.
    await expect(page.getByTestId('sheet-description')).toHaveCount(0)
    await expect(page.getByTestId('inbox-clear').locator('h3')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('M8/MV1: el movimiento se llama igual en la lista y en el recibo', async ({ page }) => {
    test.setTimeout(120_000)
    expect(userId, 'B1 creates the user').not.toBe('')
    const errors = watch(page)
    const category = sql(`select id from categories where user_id is null and type = 'expense' limit 1`)
    expect(category).not.toBe('')
    const insert = (key: string, categoryId: string | null, description: string, daysAgo: number) => {
      ids[key] = sql(`insert into transactions (user_id, account_id, category_id, type, amount, description, date)
        values ('${userId}', '${accountId}', ${categoryId ? `'${categoryId}'` : 'null'}, 'expense', 10,
          '${description}', public.today_rd() - ${daysAgo})
        returning id`).split('\n')[0]
    }
    insert('described', null, 'QA104 Con descripción', 0)
    insert('categoryOnly', category, '', 0)
    insert('untitled', null, '', 0)
    // A second account for the long transfer, recorded the way the app records it.
    const savings = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
      values ('${userId}', (select id from institutions where name = 'Banco Popular'), 'Ahorro 104', 'savings', 'DOP', 0, 0)
      returning id`).split('\n')[0]
    const claims = JSON.stringify({ sub: userId, role: 'authenticated' })
    const transfer = JSON.stringify({
      type: 'transfer', account_id: accountId, transfer_to_account_id: savings, amount: 15,
      date: sql(`select public.today_rd()`), description: LONG_TRANSFER,
    })
    ids.transfer = sql(`select set_config('request.jwt.claims', '${claims}', true), public.save_transaction('${transfer}'::jsonb) as id`).split('|')[1]
    for (let n = 1; n <= FILLERS; n++) insert(`filler${n}`, null, `QA104 Fila ${String(n).padStart(2, '0')}`, 2 + n)

    await page.setViewportSize({ width: 1280, height: 900 })
    await signIn(page)
    await openList(page)
    const main = page.locator('main')

    const described = moveRowById(main, ids.described)
    await expect(described).toHaveAttribute('data-title', 'description')
    await expect(described).toHaveAttribute('data-subtitle', 'uncategorized')
    await expectSameName(page, described)

    // Named by its category: the second line doesn't repeat it.
    const categoryOnly = moveRowById(main, ids.categoryOnly)
    await expect(categoryOnly).toHaveAttribute('data-title', 'category')
    await expect(categoryOnly).toHaveAttribute('data-subtitle', 'plain')
    await expectSameName(page, categoryOnly)

    const untitled = moveRowById(main, ids.untitled)
    await expect(untitled).toHaveAttribute('data-title', 'untitled')
    await expect(untitled).toHaveAttribute('data-subtitle', 'uncategorized')
    await expectSameName(page, untitled)

    // Every row keeps the same height, the one with an empty second line too.
    const heights = await Promise.all([described, categoryOnly, untitled].map(async (r) => (await r.boundingBox())!.height))
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1)
    expect(errors).toEqual([])
  })

  test('MV2 y M7: en el teléfono el nombre largo se lee entero y la página dice el total', async ({ page }) => {
    test.setTimeout(120_000)
    expect(ids.transfer, 'M8 seeds the movements').toBeTruthy()
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await openList(page)
    const main = page.locator('main')

    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 800 })
      const title = moveRowById(main, ids.transfer).getByTestId('move-row-title')
      await expect(title).toBeVisible()
      const shape = await title.evaluate((el) => {
        const lineHeight = parseFloat(getComputedStyle(el).lineHeight)
        return {
          lines: Math.round(el.getBoundingClientRect().height / lineHeight),
          clipped: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
          // Reported on failure, so a cut title says how much room it had.
          size: `${el.clientWidth}x${el.clientHeight}, content ${el.scrollWidth}x${el.scrollHeight}`,
        }
      })
      expect(shape.lines, `two lines at ${width} (${shape.size})`).toBe(2)
      expect(shape.clipped, `nothing cut at ${width} (${shape.size})`).toBe(false)

      // 3 + 1 transfer + 21 older ones: two pages of 20.
      const status = page.getByTestId('pagination-status')
      await expect(status).toBeVisible()
      await expect(status).toHaveAttribute('data-page', '1')
      await expect(status).toHaveAttribute('data-pages', '2')
      const [left, middle, right] = await Promise.all([
        page.getByTestId('pagination-previous-arrow').boundingBox(),
        status.boundingBox(),
        page.getByTestId('pagination-next-arrow').boundingBox(),
      ])
      expect(left && middle && right && left.x + left.width <= middle.x && middle.x + middle.width <= right.x).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    }
    await expect(main.getByTestId('move-row')).toHaveCount(20)
    expect(errors).toEqual([])
  })
})
