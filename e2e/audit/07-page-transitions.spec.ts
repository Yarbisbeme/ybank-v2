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

    await page.getByRole('link', { name: 'Cuentas' }).first().click()
    await page.waitForURL(/\/accounts/)
    await expect
      .poll(async () => (await animations(page)).map((a) => a.name))
      .toEqual(expect.arrayContaining(['y2-page-out', 'y2-page-in']))
    await settled(page)
    await snap(page, '07-accounts-after-transition', errors)
  })

  test('nunca se ven dos páginas a la vez: la nueva entra cuando la vieja ya se fue', async ({ page }) => {
    await signInRecording(page)

    await page.getByRole('link', { name: 'Cuentas' }).first().click()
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
    const nav = page.getByRole('navigation', { name: 'Navegación móvil' })
    const mark = nav.getByTestId('bottom-nav-mark')
    const plus = nav.getByRole('button', { name: 'Registrar movimiento' })
    await expect(mark).toHaveAttribute('data-index', '0')

    // Slow the transition down so a frame in the middle of it can be inspected.
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Animation.enable')
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 })

    await nav.getByRole('link', { name: 'Movimientos' }).click()
    await page.waitForFunction(() => window.__vtReady > 0 && window.__vtPending > 0, undefined, {
      polling: 50,
    })
    // The page enters from the right, the side of the tab that was tapped.
    expect((await animations(page)).map((a) => a.name)).toContain('y2-page-in-from-right')
    // The tile is already on its way to Movimientos: it slides instead of jumping.
    await expect(mark).toHaveAttribute('data-index', '1')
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
    await expect(nav.getByRole('link', { name: 'Movimientos' })).toHaveAttribute('aria-current', 'page')
    const afterTransition = await page.screenshot({ clip: await plusClip() })

    expect(duringTransition.equals(afterTransition)).toBe(true)
  })

  test('en móvil, volver a una pestaña de la izquierda hace entrar la página desde la izquierda', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signInRecording(page)
    const nav = page.getByRole('navigation', { name: 'Navegación móvil' })

    await nav.getByRole('link', { name: 'Ajustes' }).click()
    await page.waitForURL(/\/settings/)
    await settled(page)
    await reset(page)

    await nav.getByRole('link', { name: 'Inicio' }).click()
    await page.waitForURL(/\/dashboard/)
    await expect
      .poll(async () => (await animations(page)).map((a) => a.name))
      .toContain('y2-page-in-from-left')
    await settled(page)
  })

  test('en móvil, Cuentas no tiene pestaña: se abre con "Ver todas" y deja Inicio marcado', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await signInRecording(page)
    const nav = page.getByRole('navigation', { name: 'Navegación móvil' })
    await expect(nav.getByRole('link')).toHaveCount(3)
    await expect(nav.getByRole('link', { name: 'Cuentas' })).toHaveCount(0)

    await page.getByRole('link', { name: 'Ver todas' }).click()
    await page.waitForURL(/\/accounts/)
    await settled(page)
    await expect(nav.getByTestId('bottom-nav-mark')).toHaveAttribute('data-index', '0')
    await expect(nav.getByRole('link', { name: 'Inicio' })).toHaveAttribute('data-active', 'true')
    await snap(page, '07-accounts-from-see-all-mobile', errors)
  })

  test('pasar de tarjeta en Cuentas no anima la página', async ({ page }) => {
    await signInRecording(page)
    await page.getByRole('link', { name: 'Cuentas' }).first().click()
    await page.waitForURL(/\/accounts/)
    await settled(page)
    await reset(page)

    const urlBefore = page.url()
    const next = page.getByRole('button', { name: 'Tarjeta siguiente' }).first()
    const prev = page.getByRole('button', { name: 'Tarjeta anterior' }).first()
    await ((await next.isEnabled()) ? next : prev).click()
    await expect.poll(() => page.url()).not.toBe(urlBefore)
    await settled(page)

    const pageAnimations = (await animations(page)).filter((a) => a.name.startsWith('y2-page'))
    expect(pageAnimations).toEqual([])
  })
})
