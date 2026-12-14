import { test, expect } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// PWA chrome integration & crisp PNG-only launch icons:
// - manifest.json omits theme_color (so Android doesn't lock bottom system bar to #f4f3ef),
//   keeps #f4f3ef background_color for splash, and serves cache-busted PNG-only icons
//   (512 any, 512 maskable, 192 any) with zero SVG/'any' fallback.
// - viewport includes viewport-fit=cover and <meta name="color-scheme" content="light dark">
// - <meta name="theme-color"> & style.colorScheme switch dynamically (#f4f3ef light vs #0e0e10 dark)
// - BottomNav (floating, surface-raised) background matches #ffffff (light) and #202024 (dark)
// Requires 01.

let userId = ''
let originalTheme = ''

test.describe.serial('PWA: barra inferior libre, color-scheme e iconos PNG nítidos', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    originalTheme = sql(`select coalesce(theme_preference, '') from profiles where id = '${userId}'`)
    sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)
  })

  test.afterAll(() => {
    sql(`update profiles set theme_preference = ${originalTheme ? `'${originalTheme}'` : 'null'} where id = '${userId}'`)
  })

  test('manifest.json omite theme_color y declara solo iconos PNG cache-busted', async ({
    request,
  }) => {
    const res = await request.get('/manifest.json')
    expect(res.status()).toBe(200)
    const manifest = (await res.json()) as {
      theme_color?: string
      background_color?: string
      icons: { src: string; sizes?: string; type?: string; purpose?: string }[]
    }

    expect(manifest.theme_color).toBeUndefined()
    expect(manifest.background_color).toBe('#f4f3ef')

    expect(manifest.icons.map((i) => i.src)).toEqual([
      '/icons/ybank-512.png',
      '/icons/ybank-512-maskable.png',
      '/icons/ybank-192.png',
    ])

    for (const icon of manifest.icons) {
      expect(icon.type).toBe('image/png')
      expect(icon.sizes).not.toBe('any')

      const iconRes = await request.get(icon.src)
      expect(iconRes.status(), `Icon ${icon.src} returned ${iconRes.status()}`).toBe(200)
      expect(iconRes.headers()['content-type']).toContain('image/png')
    }
  })

  test('viewport-fit=cover, color-scheme, theme-color y BottomNav siguen al tema activo', async ({
    page,
  }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
    await signIn(page)

    const viewportContent = await page.locator('meta[name="viewport"]').getAttribute('content')
    expect(viewportContent).toContain('viewport-fit=cover')

    const colorSchemeMeta = await page.locator('meta[name="color-scheme"]').getAttribute('content')
    expect(colorSchemeMeta).toBe('light dark')

    await expect
      .poll(() =>
        page.evaluate(() => {
          const metas = Array.from(document.querySelectorAll('meta[name="theme-color"]'))
          return (
            metas.length > 0 &&
            metas.every((m) => m.getAttribute('content') === '#f4f3ef' && !m.hasAttribute('media')) &&
            document.documentElement.style.colorScheme === 'light'
          )
        }),
      )
      .toBe(true)

    const lightBottomNavBg = await page
      .locator('nav.y2-vt-bottom-nav')
      .evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(lightBottomNavBg).toBe('rgb(255, 255, 255)')

    await snap(page, '117-pwa-mobile-light', errors)

    // Switch to dark theme in Ajustes -> Apariencia: theme-color, colorScheme and BottomNav update.
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Apariencia' }).click()
    await page.getByRole('radio', { name: 'Tinta' }).click()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(page.locator('html')).not.toHaveClass(/y2-theme-transition/)

    await expect
      .poll(() =>
        page.evaluate(() => {
          const metas = Array.from(document.querySelectorAll('meta[name="theme-color"]'))
          return (
            metas.length > 0 &&
            metas.every((m) => m.getAttribute('content') === '#0e0e10' && !m.hasAttribute('media')) &&
            document.documentElement.style.colorScheme === 'dark'
          )
        }),
      )
      .toBe(true)

    const darkBottomNavBg = await page
      .locator('nav.y2-vt-bottom-nav')
      .evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(darkBottomNavBg).toBe('rgb(32, 32, 36)')

    await page.goto('/dashboard')
    await snap(page, '118-pwa-mobile-dark', errors)

    // Reloading preserves #0e0e10 on theme-color, dark colorScheme, and dark BottomNav surface.
    await page.reload()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const metas = Array.from(document.querySelectorAll('meta[name="theme-color"]'))
          return (
            metas.length > 0 &&
            metas.every((m) => m.getAttribute('content') === '#0e0e10' && !m.hasAttribute('media')) &&
            document.documentElement.style.colorScheme === 'dark'
          )
        }),
      )
      .toBe(true)

    const reloadedBottomNavBg = await page
      .locator('nav.y2-vt-bottom-nav')
      .evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(reloadedBottomNavBg).toBe('rgb(32, 32, 36)')

    expect(errors).toEqual([])
  })
})
