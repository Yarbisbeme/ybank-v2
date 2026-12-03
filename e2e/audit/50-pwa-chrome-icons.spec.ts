import { test, expect } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// PWA chrome integration & crisp launch icons:
// - manifest.json declares bone (#f4f3ef) theme_color/background_color and high-res icons (SVG + 1024/512/192)
// - viewport includes viewport-fit=cover
// - <meta name="theme-color"> switches dynamically with the active theme (#f4f3ef bone vs #0e0e10 ink)
// Requires 01.

let userId = ''
let originalTheme = ''

test.describe.serial('PWA: barras integradas con el fondo e iconos nítidos', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    originalTheme = sql(`select coalesce(theme_preference, '') from profiles where id = '${userId}'`)
    sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)
  })

  test.afterAll(() => {
    sql(`update profiles set theme_preference = ${originalTheme ? `'${originalTheme}'` : 'null'} where id = '${userId}'`)
  })

  test('manifest.json y todos los iconos declarados responden 200 sin azul de barra', async ({ request }) => {
    const res = await request.get('/manifest.json')
    expect(res.status()).toBe(200)
    const manifest = await res.json()

    expect(manifest.theme_color).toBe('#f4f3ef')
    expect(manifest.background_color).toBe('#f4f3ef')

    const srcs = (manifest.icons as { src: string }[]).map((i) => i.src)
    expect(srcs).toEqual(
      expect.arrayContaining([
        '/icons/icon.svg',
        '/icons/icon-192.png',
        '/icons/icon-512.png',
        '/icons/icon-512-maskable.png',
        '/icons/icon-1024.png',
        '/icons/icon-1024-maskable.png',
      ]),
    )

    for (const src of srcs) {
      const iconRes = await request.get(src)
      expect(iconRes.status(), `Icon ${src} returned ${iconRes.status()}`).toBe(200)
    }
  })

  test('viewport-fit=cover y theme-color sigue al tema activo (#f4f3ef claro y #0e0e10 oscuro)', async ({
    page,
  }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
    await signIn(page)

    const viewportContent = await page.locator('meta[name="viewport"]').getAttribute('content')
    expect(viewportContent).toContain('viewport-fit=cover')

    await expect
      .poll(() =>
        page.evaluate(() => {
          const metas = Array.from(document.querySelectorAll('meta[name="theme-color"]'))
          return metas.length > 0 && metas.every((m) => m.getAttribute('content') === '#f4f3ef' && !m.hasAttribute('media'))
        }),
      )
      .toBe(true)

    await snap(page, '117-pwa-mobile-light', errors)

    // Switch to dark theme in Ajustes -> Apariencia: theme-color immediately tracks #0e0e10.
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Apariencia' }).click()
    await page.getByRole('radio', { name: 'Tinta' }).click()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(page.locator('html')).not.toHaveClass(/y2-theme-transition/)

    await expect
      .poll(() =>
        page.evaluate(() => {
          const metas = Array.from(document.querySelectorAll('meta[name="theme-color"]'))
          return metas.length > 0 && metas.every((m) => m.getAttribute('content') === '#0e0e10' && !m.hasAttribute('media'))
        }),
      )
      .toBe(true)

    await page.goto('/dashboard')
    await snap(page, '118-pwa-mobile-dark', errors)

    // Reloading preserves #0e0e10 on theme-color.
    await page.reload()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const metas = Array.from(document.querySelectorAll('meta[name="theme-color"]'))
          return metas.length > 0 && metas.every((m) => m.getAttribute('content') === '#0e0e10' && !m.hasAttribute('media'))
        }),
      )
      .toBe(true)

    expect(errors).toEqual([])
  })
})
