import { test, expect, type Locator, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Pulgar y Buzón (auditoría UI/UX, grupo 3; escenarios aprobados por el dueño el 2026-12-16):
//
//   M1   En el teléfono, cada botón pequeño se toca aunque el dedo caiga justo fuera de su borde.
//   M6   Guardar un recibo vuelve al Buzón en el siguiente; cancelar vuelve al mismo; guardar el
//        último lo deja en «todo al día». Un movimiento que no salió del Buzón no lo abre.
//   M15  El monto del recibo lleva el signo de lo que será: un gasto, con menos.
//
// Own account and emails, written straight to the database. UI found by data-testid only.
// Requires 01 (audit user).

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

const CARD = 'Pulgar crédito QA'
const LAST4 = '5512'
let userId = ''
let cardId = ''
const one = (query: string) => sql(query).split('\n').pop()!

const receipt = (page: Page, emailId: string) => page.locator(`[data-review-id="${emailId}"]`)
const statusOf = (emailId: string) => one(`select status from inbound_emails where id = '${emailId}'`)

/** A card purchase waiting in the Buzón; `ago` minutes old, so the newest one comes first. */
function purchase(merchant: string, ago: number) {
  const key = `pulgar-qa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const event = { bankId: 'demo', eventType: 'purchase', currency: 'DOP', amount: '420.00', accountLast4: LAST4, merchant,
    occurredOn: one('select public.today_rd()') }
  return one(`insert into inbound_emails (user_id, dedupe_key, status, reason, reason_code, subject, body_text, event, received_at)
    values ('${userId}', '${key}', 'needs_review', 'forwarded_email', 'forwarded_email', 'Aviso QA', 'Texto de prueba',
            '${JSON.stringify(event)}'::jsonb, now() - interval '${ago} minutes') returning id`)
}

function clearMovements() {
  if (!userId) return
  sql(`delete from inbound_emails where user_id = '${userId}'`)
  sql(`delete from transactions where account_id in (select id from accounts where user_id = '${userId}' and name = '${CARD}')`)
}
function clear() {
  clearMovements()
  if (userId) sql(`delete from accounts where user_id = '${userId}' and name = '${CARD}'`)
}

/**
 * True when a tap a hair inside the 44 px target, but outside the drawn control, still lands on it.
 * The control is found by its id; the point is checked on every side the control is short of 44 px.
 * The box is read in the same frame as the hit test: Inicio can still be placing its sections, and
 * a box read a moment earlier points at where the control was (dev CI, 2026-12-18).
 */
async function reachesBeyondItsEdge(control: Locator) {
  return control.evaluate((el) => {
    // To the middle of the screen: «if needed» leaves a control that is already on screen where it
    // is, and on the phone that can be under the floating tab bar (Inicio without its review row,
    // 2026-12-20), where the hit test finds the bar instead.
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    const b = el.getBoundingClientRect()
    const target = 44
    const cx = b.x + b.width / 2
    const cy = b.y + b.height / 2
    const points: Array<[number, number]> = []
    const padY = (target - b.height) / 2 - 1
    if (padY >= 1) points.push([cx, b.y - padY], [cx, b.y + b.height + padY])
    const padX = (target - b.width) / 2 - 1
    if (padX >= 1) points.push([b.x - padX, cy], [b.x + b.width + padX, cy])
    return points.every(([x, y]) => {
      const hit = document.elementFromPoint(x, y)
      return hit !== null && (hit === el || el.contains(hit))
    })
  })
}

/** Waits for the page to settle around the control, then checks it (no fixed wait). */
async function expectReachesBeyondItsEdge(control: Locator, name: string) {
  await expect.poll(() => reachesBeyondItsEdge(control), { message: name }).toBe(true)
}

test.describe.serial('Pulgar y Buzón', () => {
  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    sql(`update profiles set language = 'es' where id = '${userId}'`)
    clear()
    cardId = one(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, color, last_4_digits, credit_limit)
      values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${CARD}', 'credit_card', 'DOP', 0, 0, '#5b2a86', '${LAST4}', 100000)
      returning id`)
  })
  test.afterEach(clearMovements)
  test.afterAll(clear)

  test('M1: en el teléfono los botones pequeños se tocan un poco fuera de su borde', async ({ page }) => {
    const errors = watch(page)
    purchase('Colmado pulgar QA', 2)
    purchase('Farmacia pulgar QA', 1)
    await signIn(page)
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the phone reads as a touch screen').toBe(true)

    await expect(page.getByTestId('dashboard-see-all')).toBeVisible()
    await expectReachesBeyondItsEdge(page.getByTestId('dashboard-see-all'), '«Ver todo»')

    await page.getByTestId('inbox-trigger').click()
    await expect(page.getByTestId('inbox-review')).toBeVisible()
    for (const id of ['inbox-review', 'inbox-dismiss', 'inbox-next']) {
      await expectReachesBeyondItsEdge(page.getByTestId(id), id)
    }
    await snap(page, '94-m1-inbox', errors)

    await page.keyboard.press('Escape')
    await page.goto(`/transactions?accountId=${cardId}`)
    const chip = page.getByTestId('filter-chip-remove-account')
    await expect(chip).toBeVisible()
    await expectReachesBeyondItsEdge(chip, 'the account chip')
    await snap(page, '94-m1-chip', errors)
    expect(errors).toEqual([])
  })

  test('M1: todo el chip quita su filtro', async ({ page }) => {
    await signIn(page)
    await page.goto(`/transactions?accountId=${cardId}`)
    const chip = page.getByTestId('filter-chip-remove-account')
    await expect(chip).toBeVisible()
    // On its name, not on the X: the whole chip is the button.
    const box = (await chip.boundingBox())!
    await page.touchscreen.tap(box.x + 12, box.y + box.height / 2)
    await expect(page).not.toHaveURL(/accountId=/)
    await expect(chip).toHaveCount(0)
  })

  test('M15: el recibo de un gasto lleva su signo de menos', async ({ page }) => {
    const email = purchase('Colmado signo QA', 1)
    await signIn(page)
    await page.getByTestId('inbox-trigger').click()
    await expect(receipt(page, email).getByTestId('inbox-receipt-amount')).toHaveAttribute('data-sign', 'negative')
  })

  test('M6: guardar vuelve al Buzón en el siguiente, cancelar al mismo, y el último deja «todo al día»', async ({ page }) => {
    const errors = watch(page)
    const older = purchase('Colmado vuelta QA', 2)
    const newer = purchase('Farmacia vuelta QA', 1)
    await signIn(page)
    await page.getByTestId('inbox-trigger').click()
    await expect(receipt(page, newer)).toBeVisible()

    // Saved: the Buzón comes back on the one after it.
    await receipt(page, newer).getByTestId('inbox-review').click()
    await expect(page.locator('#tx-form')).toBeVisible()
    await page.getByTestId('tx-submit').click()
    await expect(receipt(page, older)).toBeVisible()
    await expect(page.locator('#tx-form')).toHaveCount(0)
    await expect(receipt(page, newer)).toHaveCount(0)
    expect(statusOf(newer)).toBe('recorded')
    await snap(page, '94-m6-next', errors)

    // Cancelled: the Buzón comes back on the same one, nothing recorded.
    await receipt(page, older).getByTestId('inbox-review').click()
    await expect(page.locator('#tx-form')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(receipt(page, older)).toBeVisible()
    expect(statusOf(older)).toBe('needs_review')

    // The last one saved: «todo al día».
    await receipt(page, older).getByTestId('inbox-review').click()
    await expect(page.locator('#tx-form')).toBeVisible()
    await page.getByTestId('tx-submit').click()
    await expect(page.getByTestId('inbox-clear')).toBeVisible()
    expect(statusOf(older)).toBe('recorded')
    await snap(page, '94-m6-clear', errors)
    expect(errors).toEqual([])
  })

  test('M6: un movimiento que no salió del Buzón no lo abre al cerrarse', async ({ page }) => {
    purchase('Colmado aparte QA', 1)
    await signIn(page)
    await page.getByTestId('new-transaction-mobile').click()
    await expect(page.locator('#tx-form')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('#tx-form')).toHaveCount(0)
    await expect(page.getByTestId('inbox-review')).toHaveCount(0)
    await expect(page.getByTestId('inbox-clear')).toHaveCount(0)
  })
})
