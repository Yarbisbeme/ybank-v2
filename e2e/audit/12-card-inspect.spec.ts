import { test, expect, type Page } from '@playwright/test'
import { signIn } from './helpers'

// "Inspect" gesture on touch screens: holding a card lifts it to the centre and the
// finger tilts it in 3D until released. A short tap stays a tap. Requires 01.

declare global {
  interface Window {
    __vibrations: number
  }
}

/** Real touch input (Playwright's touchscreen can only tap, not hold or drag). */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  return {
    down: (x: number, y: number) => send('touchStart', x, y),
    move: async (fromX: number, fromY: number, toX: number, toY: number, steps = 6) => {
      for (let i = 1; i <= steps; i++) {
        await send('touchMove', fromX + ((toX - fromX) * i) / steps, fromY + ((toY - fromY) * i) / steps)
      }
    },
    up: () => send('touchEnd'),
  }
}

const overlay = (page: Page) => page.locator('[data-card-inspect]')
const overlayCard = (page: Page) => overlay(page).locator('article')
const openableCard = (page: Page) =>
  page.getByRole('button', { name: /^Abrir cuenta / }).locator('visible=true').first()

async function centreOf(page: Page) {
  const box = (await openableCard(page).boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function signInOnMobile(page: Page) {
  await page.addInitScript(() => {
    window.__vibrations = 0
    navigator.vibrate = () => {
      window.__vibrations += 1
      return true
    }
  })
  await signIn(page)
  await expect(openableCard(page)).toBeVisible()
}

test.describe('Inspeccionar una tarjeta en el móvil', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('un toque corto funciona como hoy: abre la cuenta', async ({ page }) => {
    await signInOnMobile(page)
    const { x, y } = await centreOf(page)
    const f = await finger(page)
    await f.down(x, y)
    await f.up()
    await page.waitForURL(/\/accounts\?accountId=/)
    expect(await page.evaluate(() => window.__vibrations)).toBe(0)
  })

  test('mantener presionado la levanta al centro, vibra y el dedo la inclina', async ({ page }) => {
    await signInOnMobile(page)
    const { x, y } = await centreOf(page)
    const f = await finger(page)

    await f.down(x, y)
    await expect(overlayCard(page)).toBeVisible()
    expect(await page.evaluate(() => window.__vibrations)).toBe(1)

    // Travels to the centre of the 390px-wide screen, larger than in the stack.
    await expect
      .poll(async () => {
        const lifted = (await overlayCard(page).boundingBox())!
        return Math.abs(lifted.x + lifted.width / 2 - 195) < 4 && lifted.width > 330
      })
      .toBe(true)

    await f.move(x, y, 20, 120)
    await expect
      .poll(() => overlayCard(page).evaluate((el) => getComputedStyle(el).transform))
      .not.toBe('none')

    await f.up()
    await expect(overlay(page)).toHaveCount(0)
  })

  test('al soltar no se abre la cuenta ni cambia la tarjeta', async ({ page }) => {
    await signInOnMobile(page)
    const before = await openableCard(page).getAttribute('aria-label')
    const { x, y } = await centreOf(page)
    const f = await finger(page)
    await f.down(x, y)
    await expect(overlayCard(page)).toBeVisible()
    await f.move(x, y, x - 120, y, 8)
    await f.up()

    await expect(overlay(page)).toHaveCount(0)
    expect(page.url()).toMatch(/\/dashboard/)
    await expect(openableCard(page)).toHaveAttribute('aria-label', before!)
  })

  test('mientras inspecciono, la pantalla no hace scroll', async ({ page }) => {
    await signInOnMobile(page)
    const scroller = page.locator('main')
    const before = await scroller.evaluate((el) => el.scrollTop)
    const { x, y } = await centreOf(page)
    const f = await finger(page)
    await f.down(x, y)
    await expect(overlayCard(page)).toBeVisible()
    await f.move(x, y, x, y - 300, 10)
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(before)
    await f.up()
  })

  test('deslizar antes de tiempo pasa de tarjeta y no inspecciona', async ({ page }) => {
    await signInOnMobile(page)
    const before = await openableCard(page).getAttribute('aria-label')
    const { x, y } = await centreOf(page)
    const f = await finger(page)
    await f.down(x, y)
    await f.move(x, y, x - 120, y, 6)
    await f.up()

    await expect(openableCard(page)).not.toHaveAttribute('aria-label', before!)
    await expect(overlay(page)).toHaveCount(0)
    expect(await page.evaluate(() => window.__vibrations)).toBe(0)
  })

  test('tocar la tarjeta nunca la deja inclinada', async ({ page }) => {
    await signInOnMobile(page)
    await page.getByRole('button', { name: 'Diseñar nueva tarjeta' }).first().click()
    const preview = page.getByRole('dialog').locator('article').first()
    await expect(preview).toBeVisible()
    const box = (await preview.boundingBox())!
    // A tap near the edge used to leave the card tilted towards it.
    await page.touchscreen.tap(box.x + 8, box.y + 8)
    await expect.poll(() => preview.evaluate((el) => getComputedStyle(el).transform)).toBe('none')
  })

  test('la vista previa del editor también se puede inspeccionar', async ({ page }) => {
    await signInOnMobile(page)
    await page.getByRole('button', { name: 'Diseñar nueva tarjeta' }).first().click()
    const preview = page.getByRole('dialog').locator('article').first()
    const box = (await preview.boundingBox())!
    const f = await finger(page)
    await f.down(box.x + box.width / 2, box.y + box.height / 2)
    await expect(overlayCard(page)).toBeVisible()
    await f.up()
    await expect(overlay(page)).toHaveCount(0)
  })

  test('con "reducir movimiento" no hay inspección y el toque funciona normal', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await signInOnMobile(page)
    await page.clock.install()
    const { x, y } = await centreOf(page)
    const f = await finger(page)
    await f.down(x, y)
    await page.clock.runFor(1000)
    await expect(overlay(page)).toHaveCount(0)
    expect(await page.evaluate(() => window.__vibrations)).toBe(0)
    await f.up()
  })
})

test.describe('Escritorio: no cambia nada', () => {
  test('el hover inclina la tarjeta y el clic la abre', async ({ page }) => {
    await signIn(page)
    const hit = openableCard(page)
    const card = hit.locator('xpath=ancestor::article[1]')
    const box = (await hit.boundingBox())!
    await page.mouse.move(box.x + 10, box.y + 10)
    await expect.poll(() => card.evaluate((el) => getComputedStyle(el).transform)).not.toBe('none')
    await hit.click()
    await page.waitForURL(/\/accounts\?accountId=/)
    await expect(overlay(page)).toHaveCount(0)
  })
})
