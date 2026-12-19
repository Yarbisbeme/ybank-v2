import { test, expect } from '@playwright/test'
import { snap, watch } from './helpers'
import {
  recordedAnimations as animations,
  resetRecording as reset,
  settled,
  signInRecording,
} from './view-transitions'

// Route changes animate the page content (PageTransition + View Transitions API).
// Each test is one scenario of the agreed behaviour.

test.describe('Transición entre páginas', () => {
  test('al navegar del Inicio a Cuentas, la página sale y la nueva entra', async ({ page }) => {
    const errors = watch(page)
    await signInRecording(page)

    await page.getByTestId('sidebar-accounts').click()
    await page.waitForURL(/\/accounts/)
    await expect
      .poll(async () => (await animations(page)).map((a) => a.name))
      .toEqual(expect.arrayContaining(['y2-page-out', 'y2-page-in']))
    await settled(page)
    await snap(page, '07-accounts-after-transition', errors)
  })

  test('nunca se ven dos páginas a la vez: la nueva entra cuando la vieja ya se fue', async ({ page }) => {
    await signInRecording(page)

    await page.getByTestId('sidebar-accounts').click()
    await page.waitForURL(/\/accounts/)
    await expect.poll(async () => (await animations(page)).length).toBeGreaterThan(0)

    const all = await animations(page)
    const out = all.find((a) => a.name === 'y2-page-out')
    const inn = all.find((a) => a.name === 'y2-page-in')
    expect(out, 'exit animation').toBeDefined()
    expect(inn, 'enter animation').toBeDefined()
    expect(inn!.delay).toBeGreaterThanOrEqual(out!.delay + out!.duration)
  })

  test('en móvil, la barra no queda tapada y su marca viaja a la pestaña nueva durante la transición', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signInRecording(page)
    await page.waitForLoadState('networkidle')
    const nav = page.getByTestId('bottom-nav')
    const mark = nav.getByTestId('bottom-nav-mark')
    const plus = nav.getByTestId('new-transaction-mobile')
    await expect(mark).toHaveAttribute('data-index', '0')

    // Slow the transition down so a frame in the middle of it can be inspected.
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Animation.enable')
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 })

    await nav.getByTestId('bottom-nav-movements').click()
    await page.waitForFunction(() => window.__vtReady > 0 && window.__vtPending > 0, undefined, {
      polling: 50,
    })
    // The page enters from the right, the side of the tab that was tapped.
    expect((await animations(page)).map((a) => a.name)).toContain('y2-page-in-from-right')
    // The tile is already on its way to Movimientos: it slides instead of jumping.
    await expect(mark).toHaveAttribute('data-index', '2')
    expect(await mark.evaluate((el) => el.getAnimations().length)).toBeGreaterThan(0)
    // The + is part of the bar's layer, so the moving page never covers it. Its corners are
    // rounded (16px) and the page shows through them while it slides, so compare the button
    // itself: its full height, without the corner squares.
    const plusClip = async () => {
      const box = (await plus.boundingBox())!
      return { x: box.x + 16, y: box.y, width: box.width - 32, height: box.height }
    }
    const duringTransition = await page.screenshot({ clip: await plusClip() })

    await settled(page)
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 })
    await expect(nav.getByTestId('bottom-nav-movements')).toHaveAttribute('aria-current', 'page')
    const afterTransition = await page.screenshot({ clip: await plusClip() })

    expect(duringTransition.equals(afterTransition)).toBe(true)
  })

  test('en móvil, volver a una pestaña de la izquierda hace entrar la página desde la izquierda', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signInRecording(page)
    const nav = page.getByTestId('bottom-nav')

    await nav.getByTestId('bottom-nav-settings').click()
    await page.waitForURL(/\/settings/)
    await settled(page)
    await reset(page)

    await nav.getByTestId('bottom-nav-home').click()
    await page.waitForURL(/\/dashboard/)
    await expect
      .poll(async () => (await animations(page)).map((a) => a.name))
      .toContain('y2-page-in-from-left')
    await settled(page)
  })

  test('en móvil, Cuentas tiene su pestaña y la barra la marca, también al llegar con "Ver todas"', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signInRecording(page)
    const nav = page.getByTestId('bottom-nav')
    const mark = nav.getByTestId('bottom-nav-mark')
    await expect(nav.getByRole('link')).toHaveCount(4)

    await nav.getByTestId('bottom-nav-accounts').click()
    await page.waitForURL(/\/accounts/)
    await settled(page)
    await expect(nav.getByTestId('bottom-nav-accounts')).toHaveAttribute('aria-current', 'page')
    await expect(nav.getByTestId('bottom-nav-accounts')).toHaveAttribute('data-active', 'true')
    await expect(nav.getByTestId('bottom-nav-home')).not.toHaveAttribute('data-active', 'true')
    await expect(mark).toHaveAttribute('data-index', '1')

    // The tile sits 6px inside the bar's 1px border on every side (7px from its outer edge), with
    // corners 6px tighter than the bar's (16px - 6px = 10px), so the curves run parallel and the
    // tile never seems to touch the edge.
    const bar = nav.getByTestId('bottom-nav-bar')
    const barBox = (await bar.boundingBox())!
    const markBox = (await mark.boundingBox())!
    expect(Math.round(markBox.y - barBox.y)).toBe(7)
    expect(Math.round(barBox.y + barBox.height - (markBox.y + markBox.height))).toBe(7)
    const radius = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius)
    expect((await bar.evaluate(radius)) - (await mark.evaluate(radius))).toBe(6)
    // The first tab leaves the same gap to the bar's side.
    await nav.getByTestId('bottom-nav-home').click()
    await page.waitForURL(/\/dashboard/)
    await settled(page)
    const homeMark = (await mark.boundingBox())!
    expect(Math.round(homeMark.x - barBox.x)).toBe(7)

    await page.getByTestId('home-see-all-cards').click()
    await page.waitForURL(/\/accounts/)
    await settled(page)
    await expect(mark).toHaveAttribute('data-index', '1')
    await expect(nav.getByTestId('bottom-nav-accounts')).toHaveAttribute('data-active', 'true')
    await snap(page, '07-accounts-tab-mobile', errors)
  })

  test('pasar de tarjeta en Cuentas no anima la página', async ({ page }) => {
    await signInRecording(page)
    await page.getByTestId('sidebar-accounts').click()
    await page.waitForURL(/\/accounts/)
    await settled(page)
    await reset(page)

    const urlBefore = page.url()
    const next = page.getByTestId('card-stack-next').first()
    const prev = page.getByTestId('card-stack-previous').first()
    await ((await next.isEnabled()) ? next : prev).click()
    await expect.poll(() => page.url()).not.toBe(urlBefore)
    await settled(page)

    const pageAnimations = (await animations(page)).filter((a) => a.name.startsWith('y2-page'))
    expect(pageAnimations).toEqual([])
  })
})
