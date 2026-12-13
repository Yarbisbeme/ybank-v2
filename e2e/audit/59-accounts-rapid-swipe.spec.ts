import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

// Cuentas: passing several cards quickly never sends you back to a card you already left.
// Regression (2026-12-08): a fast swipe while the previous swipe's navigation was still in
// flight showed the old card for a moment, then jumped forward again. The stack is watched
// with a MutationObserver, so even a single frame on an older card fails.
// Requires 01.

const PREFIX = 'Swipe QA'
let userId = ''

async function recordCards(page: Page) {
  await page.locator('.y2-stack').filter({ visible: true }).first().evaluate((el) => {
    const node = el.querySelector('.segs')!
    const index = () => Number(node.getAttribute('aria-label')!.match(/Tarjeta (\d+)/)![1])
    const shown = [index()]
    ;(window as unknown as { __cards: number[] }).__cards = shown
    new MutationObserver(() => {
      if (index() !== shown[shown.length - 1]) shown.push(index())
    }).observe(node, { attributes: true, attributeFilter: ['aria-label'] })
  })
}

// The stack has settled when the router has no request in flight and none of its
// cards is still animating. Waiting on that, not on a fixed delay, keeps the test
// honest on slow and fast machines alike.
async function settled(page: Page) {
  await page.waitForLoadState('networkidle')
  await page
    .locator('.y2-stack')
    .filter({ visible: true })
    .first()
    .evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined))))
}

test.describe.serial('Cuentas: pasar tarjetas rápido', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`update profiles set language = 'es' where id = '${userId}'`)
    sql(`delete from accounts where user_id = '${userId}' and name like '${PREFIX}%'`)
    for (let i = 1; i <= 4; i += 1) {
      sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits)
        values ('${userId}', (select id from institutions where name = 'Banco Popular'), '${PREFIX} ${i}', 'savings', 'DOP', 100, 100, '90${i}0')`)
    }
  })
  test.afterAll(() => {
    if (userId) sql(`delete from accounts where user_id = '${userId}' and name like '${PREFIX}%'`)
  })

  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`deslizar rápido nunca vuelve a una tarjeta anterior (${viewport.width}px)`, async ({ page }) => {
      const errors = watch(page)
      await page.setViewportSize(viewport)
      await signIn(page)
      await page.goto('/accounts')

      const stack = page.locator('.y2-stack').filter({ visible: true }).first()
      const segs = stack.locator('.segs')
      await expect(segs).toHaveAttribute('aria-label', /^Tarjeta \d+ de \d+$/)
      const total = Number((await segs.getAttribute('aria-label'))!.match(/de (\d+)/)![1])
      expect(total).toBeGreaterThanOrEqual(5)

      // Start on the first card, with its navigation settled.
      const prev = stack.getByRole('button', { name: 'Tarjeta anterior' })
      while (!(await segs.getAttribute('aria-label'))!.startsWith('Tarjeta 1 ')) await prev.click()
      await settled(page)
      await recordCards(page)

      // Quick flicks to the left, each one starting as soon as the last ends.
      const box = (await stack.locator('.stage').boundingBox())!
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      for (let i = 0; i < total - 1; i += 1) {
        await page.mouse.move(x + 60, y)
        await page.mouse.down()
        await page.mouse.move(x - 120, y, { steps: 1 + (i % 2) })
        await page.mouse.up()
      }

      await expect(segs).toHaveAttribute('aria-label', `Tarjeta ${total} de ${total}`)
      await settled(page)
      const shown = await page.evaluate(() => (window as unknown as { __cards: number[] }).__cards)
      expect(shown, `cards shown: ${shown.join(' → ')}`).toEqual(Array.from({ length: total }, (_, i) => i + 1))
      await expect(segs).toHaveAttribute('aria-label', `Tarjeta ${total} de ${total}`)
      expect(errors).toEqual([])
    })
  }
})
