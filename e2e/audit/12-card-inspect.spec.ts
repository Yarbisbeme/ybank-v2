import { test, expect, type Page } from '@playwright/test'
import { signIn } from './helpers'

// "Inspect" gesture on touch screens: holding a card lifts it to the centre, where
// it stays; dragging a finger tilts it in 3D and a tap anywhere puts it back. A
// short tap on the card stays a tap. Requires 01.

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
  const api = {
    down: (x: number, y: number) => send('touchStart', x, y),
    move: async (fromX: number, fromY: number, toX: number, toY: number, steps = 6) => {
      for (let i = 1; i <= steps; i++) {
        await send('touchMove', fromX + ((toX - fromX) * i) / steps, fromY + ((toY - fromY) * i) / steps)
      }
    },
    up: () => send('touchEnd'),
    tap: async (x: number, y: number) => {
      await api.down(x, y)
      await api.up()
    },
  }
  return api
}

const overlay = (page: Page) => page.locator('[data-card-inspect]')
/** Lifted and staying (not travelling back). */
const expectOpen = (page: Page) => expect(overlay(page)).toHaveAttribute('data-card-inspect', 'open')
const tiltX = async (page: Page) => Number((await overlay(page).getAttribute('data-tilt'))!.split(',')[0])
const overlayCard = (page: Page) => overlay(page).locator('article')
const overlayTransform = (page: Page) => overlayCard(page).evaluate((el) => getComputedStyle(el).transform)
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

/** Holds the card until it lifts, then releases: it should stay up. */
async function liftAndRelease(page: Page) {
  const { x, y } = await centreOf(page)
  const f = await finger(page)
  await f.down(x, y)
  await expect(overlayCard(page)).toBeVisible()
  await f.up()
  return f
}

/** Phones open the card editor from Cuentas: Inicio shows the cards alone, without "Nueva". */
async function openCardEditorOnMobile(page: Page) {
  await page.getByTestId('bottom-nav-accounts').click()
  await page.waitForURL(/\/accounts/)
  await page.getByTestId('accounts-new').click()
}

test.describe('Inspeccionar una tarjeta en el móvil', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('un toque corto funciona como hoy: abre la cuenta', async ({ page }) => {
    await signInOnMobile(page)
    const { x, y } = await centreOf(page)
    await (await finger(page)).tap(x, y)
    await page.waitForURL(/\/accounts\?accountId=/)
    expect(await page.evaluate(() => window.__vibrations)).toBe(0)
  })

  test('un toque con el dedo un poco corrido también abre la cuenta al primer intento', async ({ page }) => {
    // Fingers drift a few pixels while tapping. The stack used to take 7px sideways as a swipe
    // and swallow the tap, so the card needed a second try to open.
    await signInOnMobile(page)
    const { x, y } = await centreOf(page)
    const f = await finger(page)
    await f.down(x, y)
    await f.move(x, y, x + 8, y, 2)
    await f.up()
    await page.waitForURL(/\/accounts\?accountId=/)
  })

  test('mantener presionado la levanta al centro, vibra y un arrastre corto la inclina', async ({ page }) => {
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

    // Tilt is proportional to the drag: 70px (well inside the card) gives 3/4 of it.
    await f.move(x, y, x + 70, y)
    await expect.poll(() => tiltX(page)).toBeGreaterThanOrEqual(0.75)
    await expect.poll(() => overlayTransform(page)).not.toBe('none')
    await f.up()
  })

  test('la tarjeta levantada es la misma, solo más grande: todo crece en proporción', async ({ page }) => {
    await signInOnMobile(page)
    const sourceLayoutWidth = await openableCard(page).evaluate(
      (el) => (el.closest('article') as HTMLElement).offsetWidth,
    )
    await liftAndRelease(page)
    // Same layout width as the original (so the same composition), only scaled.
    expect(await overlayCard(page).evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(sourceLayoutWidth)
    await expect
      .poll(async () => (await overlayCard(page).boundingBox())!.width)
      .toBeGreaterThan(sourceLayoutWidth * 1.05)
  })

  test('la tarjeta levantada es idéntica: misma estrella y nada se desplaza', async ({ page }) => {
    await signInOnMobile(page)
    // Where the type label sits across the card, as a fraction of its width.
    const labelPosition = async (article: ReturnType<Page['locator']>) => {
      const card = (await article.boundingBox())!
      const label = (await article.getByTestId('card-type').boundingBox())!
      return (label.x - card.x) / card.width
    }
    const source = openableCard(page).locator('xpath=ancestor::article[1]')
    const before = await labelPosition(source)

    await liftAndRelease(page)
    // Same star as the source: on Inicio's phone neither shows it (owner, 2026-12-19).
    await expect(overlay(page).getByTestId('card-favorite')).toHaveCount(1)
    await expect(overlay(page).getByTestId('card-favorite')).toBeHidden()
    // Measured flat, once the trip to the centre has ended.
    await expect(overlay(page)).toHaveAttribute('data-shown-tilt', '0.50,0.50')
    await expect.poll(() => labelPosition(overlayCard(page))).toBeCloseTo(before, 2)
  })

  test('la inclinación sigue al dedo de forma continua, sin transición que la entrecorte', async ({ page }) => {
    await signInOnMobile(page)
    const { x, y } = await centreOf(page)
    const f = await finger(page)
    await f.down(x, y)
    await expect(overlayCard(page)).toBeVisible()
    // A CSS transition restarting on each touch event is what made it jerky.
    expect(await overlayCard(page).evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0s')

    await f.move(x, y, x + 140, y, 1)
    // The card eases into the finger's tilt and settles exactly on it.
    await expect.poll(() => overlay(page).getAttribute('data-shown-tilt')).toBe('1.00,0.50')
    await f.up()
  })

  test('al soltar se queda levantada; un toque sobre ella la devuelve sin abrir nada', async ({ page }) => {
    await signInOnMobile(page)
    const before = await openableCard(page).getAttribute('aria-label')
    const f = await liftAndRelease(page)
    await expectOpen(page)

    const card = (await overlayCard(page).boundingBox())!
    await f.tap(card.x + card.width / 2, card.y + card.height / 2)
    await expect(overlay(page)).toHaveCount(0)
    expect(page.url()).toMatch(/\/dashboard/)
    await expect(openableCard(page)).toHaveAttribute('aria-label', before!)
  })

  test('un toque fuera de la tarjeta también la devuelve', async ({ page }) => {
    await signInOnMobile(page)
    const f = await liftAndRelease(page)
    await f.tap(195, 80)
    await expect(overlay(page)).toHaveCount(0)
    expect(page.url()).toMatch(/\/dashboard/)
  })

  test('con la tarjeta levantada, arrastrar el dedo la inclina sin cerrarla', async ({ page }) => {
    await signInOnMobile(page)
    const f = await liftAndRelease(page)
    const flat = await overlayTransform(page)
    await f.down(195, 650)
    await f.move(195, 650, 140, 600)
    await f.up()
    await expectOpen(page)
    await expect.poll(() => overlayTransform(page)).not.toBe(flat)
  })

  test('mientras está levantada, la pantalla no hace scroll', async ({ page }) => {
    await signInOnMobile(page)
    const scroller = page.locator('main')
    const before = await scroller.evaluate((el) => el.scrollTop)
    const f = await liftAndRelease(page)
    await f.down(195, 700)
    await f.move(195, 700, 195, 300, 10)
    await f.up()
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(before)
    await expectOpen(page)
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
    await openCardEditorOnMobile(page)
    const preview = page.getByRole('dialog').locator('article').first()
    await expect(preview).toBeVisible()
    const box = (await preview.boundingBox())!
    // A tap near the edge used to leave the card tilted towards it.
    await page.touchscreen.tap(box.x + 8, box.y + 8)
    await expect.poll(() => preview.evaluate((el) => getComputedStyle(el).transform)).toBe('none')
  })

  test('la vista previa del editor también se puede inspeccionar', async ({ page }) => {
    await signInOnMobile(page)
    await openCardEditorOnMobile(page)
    // Measured once the sheet has risen to its place, not while it is still moving.
    await expect(page.getByTestId('sheet-panel')).toHaveAttribute('data-motion', 'open')
    const preview = page.getByRole('dialog').locator('article').first()
    const box = (await preview.boundingBox())!
    const f = await finger(page)
    await f.down(box.x + box.width / 2, box.y + box.height / 2)
    await expect(overlayCard(page)).toBeVisible()
    await f.up()
    await expectOpen(page)
    await f.tap(195, 80)
    await expect(overlay(page)).toHaveCount(0)
    // The editor is still open underneath.
    await expect(preview).toBeVisible()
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
