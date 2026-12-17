import { expect, test, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Auditoría, tercera pasada, grupo «Cuentas y tarjetas»:
// C2/I4: with many accounts the dot strip shows a window of seven, so the arrows stay on screen.
// C1: an account that was never used shows its month at zero, and the invitation appears once.

const PREFIX = 'Ventana QA'
const EXTRA = 50

const visibleStack = (page: Page) => page.getByTestId('card-stack').filter({ visible: true }).first()
const panel = (page: Page) => page.getByTestId('account-panel').filter({ visible: true }).first()

async function expectInsideViewport(page: Page, testId: string) {
  const width = page.viewportSize()!.width
  const box = (await visibleStack(page).getByTestId(testId).boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(width)
}

/**
 * Every dot in the window sits whole inside the strip, keeps its size and the front dot is the long
 * one: the window shows real dots, not squeezed ones.
 */
async function expectDotsInsideStrip(page: Page, dotTestId: 'card-stack-seg' | 'card-stack-dot') {
  const stack = visibleStack(page)
  const inWindow = stack.locator(`[data-testid="${dotTestId}"][data-in-window="true"]`)
  await expect(inWindow).toHaveCount(7)
  // The strip slides for 250 ms after a change: measure once it has settled.
  await expect(async () => {
    const strip = (await stack.getByTestId('card-stack-dots').boundingBox())!
    const active = await stack.getAttribute('data-active-account')
    for (const dot of await inWindow.all()) {
      const box = (await dot.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(strip.x - 1)
      expect(box.x + box.width).toBeLessThanOrEqual(strip.x + strip.width + 1)
      const isActive = (await dot.getAttribute('data-account-id')) === active
      expect(box.width).toBeGreaterThanOrEqual(isActive ? 24 : 8)
    }
  }).toPass()
}

test.describe.serial('Cuentas y tarjetas', () => {
  let userId = ''
  let firstId = ''

  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`delete from accounts where user_id = '${userId}' and name like '${PREFIX} %'`)
    const bank = `(select id from institutions where name = 'Banco Popular')`
    const ids = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
      select '${userId}', ${bank}, '${PREFIX} ' || lpad(n::text, 2, '0'), 'checking', 'DOP', 0, 0
      from generate_series(1, ${EXTRA}) as n returning id`).split('\n')
    firstId = ids[0]
  })

  test.afterAll(() => {
    sql(`delete from accounts where user_id = '${userId}' and name like '${PREFIX} %'`)
  })

  for (const width of [390, 360]) {
    test(`C2/I4 Cuentas a ${width}px: siete puntos como mucho y las flechas enteras`, async ({ page }) => {
      const errors = watch(page)
      await page.setViewportSize({ width, height: 844 })
      await signIn(page)
      await page.goto(`/accounts?accountId=${firstId}`)
      const stack = visibleStack(page)
      await expect(stack).toHaveAttribute('data-active-account', firstId)

      const dots = stack.getByTestId('card-stack-dots')
      const total = Number(await dots.getAttribute('data-total'))
      expect(total).toBeGreaterThan(EXTRA)
      await expect(stack.locator('[data-testid="card-stack-seg"][data-in-window="true"]')).toHaveCount(7)
      await expect(stack.locator(`[data-testid="card-stack-seg"][data-account-id="${firstId}"]`)).toHaveAttribute(
        'data-in-window',
        'true',
      )

      await expectInsideViewport(page, 'card-stack-previous')
      await expectInsideViewport(page, 'card-stack-next')
      await expectInsideViewport(page, 'card-stack-dots')
      await expectDotsInsideStrip(page, 'card-stack-seg')

      // The window follows the front card and still holds seven dots.
      const next = stack.getByTestId('card-stack-next')
      for (let i = 0; i < 5; i += 1) await next.click()
      const active = await stack.getAttribute('data-active-account')
      await expect(stack.locator(`[data-testid="card-stack-seg"][data-account-id="${active}"]`)).toHaveAttribute(
        'data-in-window',
        'true',
      )
      await expect(stack.locator(`[data-testid="card-stack-seg"][data-account-id="${active}"]`)).toHaveAttribute(
        'data-scale',
        '1',
      )
      await expect(stack.locator('[data-testid="card-stack-seg"][data-in-window="true"]')).toHaveCount(7)
      await expectInsideViewport(page, 'card-stack-next')
      await expectDotsInsideStrip(page, 'card-stack-seg')
      await snap(page, `200-accounts-dot-window-${width}`, errors)
      expect(errors).toEqual([])
    })
  }

  test('C2/I4 Inicio: siete puntos que se pueden tocar, y el de enfrente entre ellos', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    const stack = visibleStack(page)
    const inWindow = stack.locator('[data-testid="card-stack-dot"][data-in-window="true"]')
    await expect(inWindow).toHaveCount(7)
    await expect(stack.locator('[data-testid="card-stack-dot"][aria-selected="true"]')).toHaveAttribute(
      'data-in-window',
      'true',
    )
    await expectInsideViewport(page, 'card-stack-dots')
    await expectDotsInsideStrip(page, 'card-stack-dot')

    const before = await stack.getAttribute('data-active-account')
    const target = inWindow.and(stack.locator(`[data-testid="card-stack-dot"]:not([data-account-id="${before}"])`)).first()
    const targetId = await target.getAttribute('data-account-id')
    await target.click()
    await expect(stack).toHaveAttribute('data-active-account', targetId ?? '')
    await snap(page, '201-home-dot-window-390', errors)
    expect(errors).toEqual([])
  })

  test('C1: una cuenta sin uso muestra el mes en cero y la invitación una sola vez', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await page.goto(`/accounts?accountId=${firstId}`)

    const zero = panel(page).getByTestId('month-ledger-zero')
    await expect(zero).toBeVisible()
    await expect(panel(page).getByTestId('month-ledger-empty')).toHaveCount(0)
    await expect(zero.getByTestId('month-ledger-net')).toHaveText('DOP 0.00')
    await expect(zero.getByTestId('month-ledger-income')).toHaveText('DOP 0.00')
    await expect(zero.getByTestId('month-ledger-spend')).toHaveText('DOP 0.00')
    await expect(page.getByTestId('movements-empty').filter({ visible: true })).toHaveCount(1)
    await expect(page.getByTestId('movements-empty').filter({ visible: true })).toHaveAttribute('data-kind', 'account')
    await snap(page, '202-accounts-never-used-390', errors)
    expect(errors).toEqual([])
  })

  test('C1 escritorio: el panel de una cuenta sin uso mide lo mismo que uno con datos', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await signIn(page)
    await page.goto(`/accounts?accountId=${firstId}`)
    await expect(panel(page).getByTestId('month-ledger-zero')).toBeVisible()
    const height = await panel(page).evaluate((el) => el.getBoundingClientRect().height)
    expect(height).toBe(380)
  })
})
