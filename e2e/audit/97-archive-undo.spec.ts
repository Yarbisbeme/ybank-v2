import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Archivar con Deshacer (auditoría UI/UX, M12; escenarios aprobados por el dueño el 2026-12-17):
//
//   Escenario: edito una tarjeta activa → el pie tiene «Archivar» y «Guardar cambios»
//   Escenario: toco «Archivar» → la hoja baja, la tarjeta se vacía en el carrusel, sale «Archivaste
//              {nombre}» con «Deshacer», y en la BD queda is_active = false
//   Escenario: toco «Deshacer» a tiempo → vuelve a su lugar y en la BD is_active = true
//   Escenario: tenía cambios sin guardar → se archiva sin guardarlos y el aviso lo dice
//   No se anima: con movimiento reducido la tarjeta sale sin vaciarse
//
// UI found by data-testid only; the notice's words are checked only where they are the requirement.
// Requires 01 (audit user).

const CARD = 'Archivar QA'

let userId = ''
let accountId = ''

const field = (column: string) => sql(`select ${column}::text from accounts where id = '${accountId}'`)

function seed() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from accounts where user_id = '${userId}' and name like '${CARD}%'`)
  accountId = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active, color)
    values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${CARD}', 'savings', 'DOP', 0, 0, true, '#067647')
    returning id`)
}

const slot = (page: Page) => page.locator(`[data-testid="card-stack"] [data-card-account="${accountId}"]`)
const notice = (page: Page) => page.getByTestId('account-archived')

async function openEditor(page: Page) {
  await page.goto(`/accounts?accountId=${accountId}`)
  await slot(page).getByTestId('card-open').click()
  await expect(page.getByTestId('sheet-panel')).toHaveAttribute('data-motion', 'open')
}

test.describe('Archivar con Deshacer', () => {
  test.describe.configure({ mode: 'serial' })
  test.beforeEach(async ({ page }) => {
    seed()
    await signIn(page)
  })
  test.afterAll(() => {
    if (userId) sql(`delete from accounts where user_id = '${userId}' and name like '${CARD}%'`)
  })

  test('el pie ofrece «Archivar» junto a guardar', async ({ page }) => {
    await openEditor(page)
    await expect(page.getByTestId('account-archive')).toBeVisible()
  })

  test('archivar vacía la tarjeta en su sitio, la saca y la BD la archiva', async ({ page }) => {
    await openEditor(page)
    await page.getByTestId('account-archive').click()
    await expect(page.getByTestId('sheet-panel')).toHaveCount(0)
    // It empties where it was: same card, now draining, before it leaves.
    await expect(slot(page)).toHaveAttribute('data-draining', 'true')
    await expect(slot(page).locator('[data-liquid]')).toHaveAttribute('data-awake', 'false')
    await expect(notice(page)).toBeVisible()
    await expect.poll(() => field('is_active')).toBe('false')
    await expect(slot(page)).toHaveCount(0)
  })

  test('«Deshacer» la trae de vuelta y la BD la reactiva', async ({ page }) => {
    await openEditor(page)
    await page.getByTestId('account-archive').click()
    await expect.poll(() => field('is_active')).toBe('false')
    await notice(page).getByRole('button').click()
    await expect.poll(() => field('is_active')).toBe('true')
    await expect(slot(page)).toBeVisible()
    await expect(slot(page)).not.toHaveAttribute('data-draining', 'true')
  })

  test('con cambios sin guardar, archiva sin guardarlos y el aviso lo dice', async ({ page }) => {
    await openEditor(page)
    await page.locator('#acc-name').fill(`${CARD} cambiado`)
    await page.getByTestId('account-archive').click()
    // The words are the requirement: the person learns the edit was not kept.
    await expect(notice(page)).toContainText('no se guardaron')
    await expect.poll(() => field('is_active')).toBe('false')
    expect(field('name')).toBe(CARD)
  })
})

test.describe('Archivar con movimiento reducido', () => {
  test.use({ reducedMotion: 'reduce' })
  test.beforeEach(async ({ page }) => {
    seed()
    await signIn(page)
  })
  test.afterAll(() => {
    if (userId) sql(`delete from accounts where user_id = '${userId}' and name like '${CARD}%'`)
  })

  test('la tarjeta sale sin vaciarse y el aviso es el mismo', async ({ page }) => {
    await openEditor(page)
    await page.getByTestId('account-archive').click()
    await expect(notice(page)).toBeVisible()
    await expect.poll(() => field('is_active')).toBe('false')
    await expect(slot(page)).toHaveCount(0)
    await expect(page.locator('[data-draining]')).toHaveCount(0)
  })
})
