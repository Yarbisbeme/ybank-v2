import { expect, test, type Page } from '@playwright/test'
import { signIn, watch } from './helpers'

// Ajustes on phones: the profile card scrolls away and the page rests on the sections (scroll snap),
// a sideways swipe moves between sections, and the licence with the source link is only in Perfil.
// Elements are found by test id only. Uses the shared audit user (01).

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

async function swipe(page: Page, fromX: number, toX: number, y: number) {
  const cdp = await page.context().newCDPSession(page)
  const steps = 6
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y }] })
  for (let i = 1; i <= steps; i++) {
    const x = fromX + ((toX - fromX) * i) / steps
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

async function openSettings(page: Page) {
  await signIn(page)
  await page.goto('/settings')
  await expect(page.getByTestId('settings-hero')).toBeVisible()
  await expect(page.getByTestId('tab-currency')).toHaveAttribute('aria-selected', 'true')
}

test('móvil 390px: deslizar a los lados cambia de sección', async ({ page }) => {
  const errors = watch(page)
  await openSettings(page)

  const sections = page.getByTestId('settings-sections')
  const box = (await sections.boundingBox())!
  const y = Math.min(box.y + box.height / 2, 700)

  await swipe(page, 320, 80, y)
  await expect(page.getByTestId('tab-appearance')).toHaveAttribute('aria-selected', 'true')

  await swipe(page, 80, 320, y)
  await expect(page.getByTestId('tab-currency')).toHaveAttribute('aria-selected', 'true')

  // Nothing before the first section.
  await swipe(page, 80, 320, y)
  await expect(page.getByTestId('tab-currency')).toHaveAttribute('aria-selected', 'true')

  expect(errors).toEqual([])
})

test('móvil 390px: la tarjeta del perfil se oculta y la página queda en las secciones', async ({ page }) => {
  await openSettings(page)
  const heroHeight = (await page.getByTestId('settings-hero').boundingBox())!.height

  // A scroll past the middle of the card settles on the sections.
  await page.locator('#main-content').evaluate((el, by) => el.scrollBy({ top: by, behavior: 'instant' }), Math.round(heroHeight * 0.6))
  await expect
    .poll(async () => (await page.getByTestId('settings-sections').boundingBox())!.y, { timeout: 3000 })
    .toBeLessThanOrEqual(1)
  await expect.poll(async () => (await page.getByTestId('settings-hero').boundingBox())!.y + heroHeight).toBeLessThanOrEqual(1)

  // A short scroll back up from there brings the card back.
  await page.locator('#main-content').evaluate((el, by) => el.scrollBy({ top: -by, behavior: 'instant' }), Math.round(heroHeight * 0.6))
  await expect
    .poll(async () => page.locator('#main-content').evaluate((el) => el.scrollTop), { timeout: 3000 })
    .toBe(0)
})

test('móvil 390px: la licencia y el código fuente solo están en Perfil', async ({ page }) => {
  await openSettings(page)
  await expect(page.getByTestId('settings-source-link')).toHaveCount(0)
  await page.getByTestId('tab-profile').click()
  await expect(page.getByTestId('settings-source-link')).toHaveCount(1)
})
