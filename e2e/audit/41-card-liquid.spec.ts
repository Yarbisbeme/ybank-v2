import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// A card fills with its own colour like a liquid when the person reactivates or creates an account,
// and empties when they undo it (owner-approved 2026-12-02). What the liquid looks like is covered by
// src/lib/card-liquid.test.ts; here, when it moves, when it does not, and that the DB agrees.
//
//   Escenario: reactivo → se llena, con otra materia que la última vez; Cuentas la tiene al instante
//   Escenario: "Deshacer" mientras se llena → se vacía y queda apagada
//   Escenario: "Deshacer" cuando ya salió de la hoja → vuelve apagada, sin animarse
//   Escenario: no se pudo deshacer → recupera su color y un aviso dice que sigue activa
//   Escenario: creo una cuenta → su tarjeta queda al frente y se llena; si falla, nada se llena
//   No se anima: al abrir, navegar, recargar ni con "reducir movimiento"
// Requires 01.

const ONE = 'Liquida uno QA'
const TWO = 'Liquida dos QA'
const NEW = 'Liquida nueva QA'
const FAILS = 'Liquida falla QA'

let userId = ''
const idOf = (name: string) => sql(`select id from accounts where user_id = '${userId}' and name = '${name}'`)
const isActive = (name: string) => sql(`select is_active::text from accounts where user_id = '${userId}' and name = '${name}'`)

function reset() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from accounts where user_id = '${userId}' and name in ('${ONE}', '${TWO}', '${NEW}', '${FAILS}')`)
  sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active, color)
    select '${userId}', (select id from institutions where name = 'Banco Popular'), n, 'savings', 'DOP', 0, 0, false, c
    from (values ('${ONE}', '#e8542f'), ('${TWO}', '#067647')) v(n, c)`)
  for (const name of [ONE, TWO]) ids[name] = idOf(name)
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Cuentas archivadas' })
// Looked up once: a query per step would outlast the seconds a reactivated card stays in the sheet.
const ids: Record<string, string> = {}
const card = (page: Page, name: string) => sheet(page).locator(`[data-archived-account="${ids[name]}"]`)
const liquid = (page: Page, name: string) => card(page, name).locator('[data-liquid]')

/** Every card movement seen by the browser, including the ones too short to catch by looking. */
async function recordMoves(page: Page) {
  await page.addInitScript(() => {
    const moves: string[] = []
    ;(window as unknown as { __moves: string[] }).__moves = moves
    new MutationObserver((records) => {
      // One movement changes several attributes at once: count each card once per batch.
      const touched = new Set(
        records.flatMap((r) =>
          r.type === 'attributes'
            ? [r.target as Element]
            : [...r.addedNodes].flatMap((n) => (n instanceof Element ? [n, ...n.querySelectorAll('[data-liquid]')] : [])),
        ),
      )
      for (const el of touched) {
        if (el.getAttribute('data-liquid') === 'moving') moves.push(el.getAttribute('data-awake') === 'true' ? 'fill' : 'empty')
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-liquid', 'data-awake'] })
  })
}
const moves = (page: Page) => page.evaluate(() => [...(window as unknown as { __moves: string[] }).__moves])

async function openArchived(page: Page) {
  await signIn(page)
  await page.goto('/accounts')
  await page.getByRole('button', { name: /cuentas? archivadas?/ }).click()
  await expect(card(page, ONE)).toBeVisible()
}

async function reactivate(page: Page, name: string) {
  await card(page, name).click()
  await sheet(page).getByRole('button', { name: `Reactivar ${name}` }).click()
  await expect(liquid(page, name)).toHaveAttribute('data-awake', 'true')
}

const failActions = (page: Page) =>
  page.route('**/*', (route) =>
    route.request().method() === 'POST' && route.request().headers()['next-action'] ? route.abort() : route.fallback(),
  )

async function createAccount(page: Page, name: string) {
  // Called from /accounts, whose "+" is an icon action.
  await page.getByTestId('accounts-new').click()
  const editor = page.getByRole('dialog')
  await editor.locator('#acc-name').fill(name)
  const bank = editor.getByRole('combobox', { name: 'Buscar banco...' })
  await bank.click()
  await bank.fill('Banco Popular')
  await page.getByRole('option').filter({ hasText: 'Banco Popular' }).first().click()
  await editor.locator('#acc-balance').fill('250')
  return { editor, submit: editor.getByRole('button', { name: 'Crear cuenta' }) }
}

test.describe.serial('La tarjeta se llena de su color', () => {
  test.beforeEach(async ({ page }) => {
    reset()
    await recordMoves(page)
  })

  test('reactivar la llena, la siguiente con otra materia, y Cuentas la tiene desde el primer momento', async ({ page }) => {
    const errors = watch(page)
    await openArchived(page)
    expect(await moves(page), 'nothing moves on opening').toEqual([])

    await reactivate(page, ONE)
    await expect(liquid(page, ONE)).toHaveAttribute('data-liquid', 'moving')
    const first = await liquid(page, ONE).getAttribute('data-material')
    expect(isActive(ONE)).toBe('true')
    await expect(liquid(page, ONE)).toHaveAttribute('data-liquid', 'still')
    await expect(liquid(page, ONE).locator('[data-dormant]')).toHaveAttribute('data-dormant', 'false')

    await reactivate(page, TWO)
    expect(await liquid(page, TWO).getAttribute('data-material')).not.toBe(first)
    expect(await moves(page)).toEqual(['fill', 'fill'])

    // Once it cannot be undone here, the card leaves the sheet.
    await expect(card(page, ONE)).toHaveCount(0)
    await expect(card(page, TWO)).toHaveCount(0)
    await snap(page, '41-reactivated', errors)
    expect(errors).toEqual([])
  })

  test('"Deshacer" mientras se llena la vacía y queda apagada', async ({ page }) => {
    await openArchived(page)
    await reactivate(page, ONE)
    const undo = page.getByRole('button', { name: 'Deshacer' })
    // It used to break into "Deshac / er".
    expect((await undo.boundingBox())!.height).toBeLessThan(32)
    await undo.click()

    await expect(liquid(page, ONE)).toHaveAttribute('data-awake', 'false')
    await expect(liquid(page, ONE)).toHaveAttribute('data-liquid', 'still')
    await expect(liquid(page, ONE).locator('[data-dormant]')).toHaveAttribute('data-dormant', 'true')
    expect(await moves(page)).toEqual(['fill', 'empty'])
    await expect.poll(() => isActive(ONE)).toBe('false')
    await expect(card(page, ONE)).toBeVisible()
  })

  test('"Deshacer" cuando ya salió de la hoja la trae apagada, sin animarse', async ({ page }) => {
    await openArchived(page)
    await reactivate(page, ONE)
    // The notice stays while the pointer is on it, longer than the card.
    const undo = page.getByRole('button', { name: 'Deshacer' })
    await undo.hover()
    await expect(card(page, ONE)).toHaveCount(0)
    const before = await moves(page)

    await undo.click()
    await expect(card(page, ONE)).toBeVisible()
    await expect(liquid(page, ONE).locator('[data-dormant]')).toHaveAttribute('data-dormant', 'true')
    expect(await moves(page)).toEqual(before)
    expect(isActive(ONE)).toBe('false')
  })

  test('si no se pudo deshacer, recupera su color y lo dice', async ({ page }) => {
    await openArchived(page)
    await reactivate(page, ONE)
    await failActions(page)
    await page.getByRole('button', { name: 'Deshacer' }).click()

    await expect(page.getByText(`No pudimos deshacerlo: ${ONE} sigue en tus cuentas.`)).toBeVisible()
    await expect(liquid(page, ONE)).toHaveAttribute('data-awake', 'true')
    expect(isActive(ONE)).toBe('true')
  })

  test('crear una cuenta la deja al frente y la llena una vez; navegar o recargar no', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await page.goto('/accounts')
    const { submit } = await createAccount(page, NEW)
    expect(await moves(page)).toEqual([])
    await submit.click()

    const front = page.getByRole('button', { name: `Abrir cuenta ${NEW}` })
    await expect(front).toBeVisible()
    await expect(page.locator('[data-liquid]')).toHaveAttribute('data-liquid', 'still')
    expect(await moves(page)).toEqual(['fill'])
    expect(sql(`select current_balance = 250 from accounts where id = '${idOf(NEW)}'`)).toBe('t')
    await expect(page).toHaveURL(new RegExp(idOf(NEW)))
    await snap(page, '41-created', errors)

    await page.getByRole('link', { name: 'Inicio' }).first().click()
    await page.waitForURL(/\/dashboard/)
    await page.getByRole('link', { name: 'Cuentas' }).first().click()
    await page.waitForURL(/\/accounts/)
    await expect(page.getByRole('region', { name: 'Tus tarjetas' }).first()).toBeVisible()
    expect(await moves(page), 'it is shown as any other card from then on').toEqual(['fill'])
    await page.reload()
    await expect(page.getByRole('region', { name: 'Tus tarjetas' }).first()).toBeVisible()
    expect(await moves(page)).toEqual([])
    expect(errors).toEqual([])
  })

  test('si crear la cuenta falla, nada se llena y lo escrito sigue ahí', async ({ page }) => {
    await signIn(page)
    await page.goto('/accounts')
    const { editor, submit } = await createAccount(page, FAILS)
    await failActions(page)
    await submit.click()
    await expect(submit).toBeEnabled()
    await expect(editor.locator('#acc-name')).toHaveValue(FAILS)
    expect(await moves(page)).toEqual([])
    expect(idOf(FAILS)).toBe('')
  })

  test('con "reducir movimiento" recupera su color sin ola', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openArchived(page)
    await reactivate(page, ONE)
    await expect(liquid(page, ONE).locator('[data-dormant]')).toHaveAttribute('data-dormant', 'false')
    expect(await moves(page)).toEqual([])
  })
})
