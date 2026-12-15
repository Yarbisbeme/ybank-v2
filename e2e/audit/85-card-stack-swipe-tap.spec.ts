import { expect, test, type Page } from '@playwright/test'
import { signIn, watch } from './helpers'

// After a sideways swipe of the card stack on Inicio, the page must not have moved: a page left
// gliding swallows the next tap (Chrome on Android drops the tap that stops a fling), so the bottom
// bar and the card needed two taps.
// Elements are found by test id only. Needs the shared audit user with two or more accounts (01).

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

async function touchDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  const cdp = await page.context().newCDPSession(page)
  const steps = 8
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

test('móvil 390px: deslizar las tarjetas no mueve la página y la barra responde al primer toque', async ({ page }) => {
  const errors = watch(page)
  await signIn(page)

  const stack = page.getByTestId('card-stack').first()
  const stage = stack.getByTestId('card-stack-stage')
  await expect(stage).toBeVisible()
  const main = page.locator('#main-content')
  const scrollBefore = await main.evaluate((el) => el.scrollTop)
  const activeBefore = await stack.getAttribute('data-active-account')

  // A sideways swipe that also drifts upwards, as a thumb does.
  const box = (await stage.boundingBox())!
  const y = box.y + box.height / 2
  // On Inicio the stack shows one dot per account; swipe toward a card that exists.
  const dots = stack.getByTestId('card-stack-dot')
  const total = await dots.count()
  expect(total).toBeGreaterThan(1)
  const current = await dots.evaluateAll((els) => els.findIndex((el) => el.getAttribute('aria-selected') === 'true'))
  const towardNext = current < total - 1 ? -1 : 1
  await touchDrag(
    page,
    { x: 195 - towardNext * 110, y },
    { x: 195 + towardNext * 110, y: y - 40 },
  )

  await expect(stack).not.toHaveAttribute('data-active-account', activeBefore ?? '')
  expect(await main.evaluate((el) => el.scrollTop)).toBe(scrollBefore)

  // One tap on the bar is enough.
  await page.getByTestId('bottom-nav-movements').tap()
  await page.waitForURL((url) => url.pathname === '/transactions')
  expect(errors).toEqual([])
})
