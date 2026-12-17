import { test, expect } from '@playwright/test'
import { snap, watch } from './helpers'

// Track 2B (2026-12-02). Since 2026-12-17 the owner asked for an «Ejemplo» tag on sample
// amounts («Pulido» scenario 9), so the landing shows two and each auth screen one.
// - Landing: solid header (no backdrop-blur), zero rounded-full, --action Hero CTA,
//   zero "Próximamente" badges, unclipped CardStack in desktop & full-bleed mobile,
//   dark-safe .ink-band, no black/* or white/* leaks.
// - Auth (/sign-in, /sign-up): "Tu banco" without "YBank Personal", visible
//   card showcase at 390px, inline role="alert" error decoupled from password field (no duplicate toast),
//   and show/hide password + realistic example placeholders on /sign-up.

test.describe('Track 2B: Portada y Acceso', () => {
  test('Portada en claro y oscuro (escritorio y 390 px): cero plantilla SaaS ni banda blanca en oscuro', async ({ page, browser }) => {
    const errors = watch(page)
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: 'Tu dinero, claro.' })).toBeVisible()

    // 1) Solid header without backdrop-blur
    const headerBackdrop = await page.locator('header').first().evaluate((el) => {
      const s = getComputedStyle(el)
      return s.backdropFilter || s.getPropertyValue('-webkit-backdrop-filter') || 'none'
    })
    expect(headerBackdrop).toBe('none')

    // 2) Zero rounded-full elements anywhere on Landing
    await expect(page.locator('.rounded-full')).toHaveCount(0)

    // 3) Hero CTA uses --action, and zero "Próximamente" chips anywhere on Landing
    const heroCtaBg = await page.getByRole('link', { name: /crear cuenta gratis/i }).first().evaluate((el) => getComputedStyle(el).backgroundColor)
    const actionColor = await page.evaluate(() => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--action)'
      document.body.appendChild(probe)
      const rgb = getComputedStyle(probe).color
      probe.remove()
      return rgb
    })
    expect(heroCtaBg).toBe(actionColor)

    // Sample amounts carry their «Ejemplo» tag (owner, 2026-12-17, «Pulido» scenario 9).
    await expect(page.getByTestId('sample-tag')).toHaveCount(2)
    await expect(page.getByText('Próximamente', { exact: true })).toHaveCount(0)

    // 4) Desktop Hero CardStack fits all visible cards cleanly inside .stage without clipping
    const desktopClipping = await page.getByRole('region', { name: 'Presentación' }).evaluate((region) => {
      const visibleStages = Array.from(region.querySelectorAll('.y2-stack .stage')).filter(
        (el) => (el as HTMLElement).offsetParent !== null,
      )
      if (visibleStages.length !== 1) return { stageCount: visibleStages.length, clipped: [] as string[] }
      const stageRect = visibleStages[0].getBoundingClientRect()
      const slots = Array.from(visibleStages[0].querySelectorAll('.slot'))
      const clipped: string[] = []
      for (const slot of slots) {
        if (parseFloat(getComputedStyle(slot).opacity) <= 0) continue
        const r = slot.getBoundingClientRect()
        if (r.left < stageRect.left - 1 || r.right > stageRect.right + 1) {
          clipped.push(`slot(${r.left.toFixed(1)}..${r.right.toFixed(1)}) vs stage(${stageRect.left.toFixed(1)}..${stageRect.right.toFixed(1)})`)
        }
      }
      return { stageCount: visibleStages.length, clipped }
    })
    expect(desktopClipping).toEqual({ stageCount: 1, clipped: [] })

    // 4b) Features receipt breakdown (DGII 0.15%) and numbered 01-04 index
    const featuresRegion = page.getByRole('region', { name: 'Qué hace YBank hoy' })
    await expect(featuresRegion.getByText('Impuesto DGII (0.15%)')).toBeVisible()
    await expect(featuresRegion.getByText(/DOP 20,030\.00/)).toBeVisible()
    await expect(featuresRegion.getByText('01', { exact: true })).toBeVisible()
    await expect(featuresRegion.getByText('04', { exact: true })).toBeVisible()

    await snap(page, '45-landing-desktop-light', errors)

    // 5) Mobile 390px light: full-bleed CardStack, 2x2 Trust grid on same first row, without horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 })
    const mobileMetrics = await page.getByRole('region', { name: 'Presentación' }).evaluate((region) => {
      const visibleStages = Array.from(region.querySelectorAll('.y2-stack .stage')).filter(
        (el) => (el as HTMLElement).offsetParent !== null,
      )
      return {
        stageCount: visibleStages.length,
        stageWidth: visibleStages[0]?.getBoundingClientRect().width ?? 0,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      }
    })
    expect(mobileMetrics.stageCount).toBe(1)
    expect(mobileMetrics.stageWidth).toBeGreaterThanOrEqual(389)
    expect(mobileMetrics.overflow).toBeLessThanOrEqual(0)

    const trustFirstTwoY = await page.getByRole('region', { name: 'Por qué puedes confiar' }).locator('ul li').evaluateAll((items) => {
      const first = items[0]?.getBoundingClientRect()
      const second = items[1]?.getBoundingClientRect()
      return first && second ? Math.abs(first.y - second.y) : 999
    })
    expect(trustFirstTwoY).toBeLessThan(12)

    await snap(page, '45-landing-mobile-light', errors)

    // 6) Dark mode: .ink-band must settle on --surface (#17171a -> rgb(23, 23, 26)), never light bone (#f4f3ef)
    const darkContext = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await darkContext.addInitScript(() => localStorage.setItem('theme', 'dark'))
    const darkPage = await darkContext.newPage()
    const darkErrors = watch(darkPage)
    await darkPage.goto('/')
    await expect(darkPage.locator('html')).toHaveClass(/\bdark\b/)
    const inkBandBg = await darkPage.getByRole('region', { name: 'Por qué puedes confiar' }).evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(inkBandBg).toBe('rgb(23, 23, 26)')
    await snap(darkPage, '45-landing-desktop-dark', darkErrors)
    expect(darkErrors).toEqual([])
    await darkContext.close()

    expect(errors).toEqual([])
  })

  test('Iniciar sesión (/sign-in): sin señal bancaria falsa, tarjeta visible en 390 px y error global desacoplado', async ({ page, browser }) => {
    const errors = watch(page)
    await page.goto('/sign-in')

    await expect(page.getByText('YBank Personal')).toHaveCount(0)
    await expect(page.getByText('Tu banco')).toBeVisible()
    await expect(page.getByTestId('sample-tag')).toHaveCount(1)

    // Submit invalid credentials -> single inline alert, password input NOT aria-invalid, zero duplicate toast
    await page.locator('#signin-email').fill('nobody-track2b@ybank.test')
    await page.locator('#signin-password').fill('wrong-pass-123')
    await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click()

    const alert = page.locator('form [role="alert"]').first()
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('Credenciales incorrectas')
    await expect(page.locator('#signin-password')).not.toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)

    await snap(page, '45-signin-desktop-light', errors)

    // Mobile 390px keeps card showcase visible
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByText('Cuenta principal')).toBeVisible()
    await expect(page.getByTestId('sample-tag')).toHaveCount(1)
    await snap(page, '45-signin-mobile-light', errors)

    // Dark desktop
    const darkContext = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await darkContext.addInitScript(() => localStorage.setItem('theme', 'dark'))
    const darkPage = await darkContext.newPage()
    const darkErrors = watch(darkPage)
    await darkPage.goto('/sign-in')
    await expect(darkPage.locator('html')).toHaveClass(/\bdark\b/)
    await snap(darkPage, '45-signin-desktop-dark', darkErrors)
    expect(darkErrors).toEqual([])
    await darkContext.close()

    expect(errors).toEqual([])
  })

  test('Crear cuenta (/sign-up): toggle ver contraseña, placeholders de ejemplo y móvil oscuro', async ({ page, browser }) => {
    const errors = watch(page)
    await page.goto('/sign-up')

    await expect(page.getByText('YBank Personal')).toHaveCount(0)
    await expect(page.getByText('Tu banco')).toBeVisible()
    await expect(page.getByTestId('sample-tag')).toHaveCount(1)

    await expect(page.locator('#signup-name')).toHaveAttribute('placeholder', 'Ej. María Pérez')
    await expect(page.locator('#signup-email')).toHaveAttribute('placeholder', 'tu@correo.com')

    const pwInput = page.locator('#signup-password')
    await expect(pwInput).toHaveAttribute('type', 'password')
    await page.getByRole('button', { name: 'Mostrar contraseña' }).click()
    await expect(pwInput).toHaveAttribute('type', 'text')
    await page.getByRole('button', { name: 'Ocultar contraseña' }).click()
    await expect(pwInput).toHaveAttribute('type', 'password')

    await snap(page, '45-signup-desktop-light', errors)

    const darkContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await darkContext.addInitScript(() => localStorage.setItem('theme', 'dark'))
    const darkPage = await darkContext.newPage()
    const darkErrors = watch(darkPage)
    await darkPage.goto('/sign-up')
    await expect(darkPage.locator('html')).toHaveClass(/\bdark\b/)
    await expect(darkPage.getByText('Cuenta principal')).toBeVisible()
    await snap(darkPage, '45-signup-mobile-dark', darkErrors)
    expect(darkErrors).toEqual([])
    await darkContext.close()

    expect(errors).toEqual([])
  })
})
