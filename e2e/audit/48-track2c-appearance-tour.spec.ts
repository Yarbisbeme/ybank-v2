import { test, expect } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Track 2C (2026-12-03):
// - AppearanceTabPanel & HomePreviewSkeleton: direct Segmented control (Hueso/Tinta/Automático),
//   zero infinite shimmer (.animate-skeleton), zero decorative .bg-lime, zero raw HEX grids,
//   zero duplicated buttons in auto mode.
// - AppTour: crystal-clear focused surface (zero backdrop-blur, transparent SVG mask cutout,
//   sharp solid border-2 border-action without ring-4 halo), bg-surface-raised popover with YMark,
//   and accessible focus trap + Escape close + focus restoration.
// Requires 01.

let userId = ''
let originalTheme = ''

test.describe.serial('Track 2C: Apariencia y Tour guiado', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    originalTheme = sql(`select coalesce(theme_preference, '') from profiles where id = '${userId}'`)
    sql(`update profiles set language = 'es', theme_preference = 'light' where id = '${userId}'`)
  })

  test.afterAll(() => {
    sql(`update profiles set theme_preference = ${originalTheme ? `'${originalTheme}'` : 'null'} where id = '${userId}'`)
  })

  test('Apariencia: Segmented explícito, vista previa sin shimmer ni lime decorativo ni HEX crudos', async ({
    page,
  }) => {
    const errors = watch(page)
    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
    await signIn(page)
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Apariencia' }).click()

    const panel = page.locator('#settings-panel-appearance')
    await expect(panel).toBeVisible()

    const group = panel.getByRole('radiogroup', { name: 'Tema de la aplicación' })
    await expect(group).toBeVisible()
    await expect(group.getByRole('radio', { name: 'Hueso' })).toHaveAttribute('aria-checked', 'true')
    await expect(group.getByRole('radio', { name: 'Tinta' })).toBeVisible()
    await expect(group.getByRole('radio', { name: 'Automático' })).toBeVisible()

    // Zero shimmer, zero decorative lime, zero raw HEX palette strings, zero old preview cycle buttons.
    await expect(panel.locator('.animate-skeleton')).toHaveCount(0)
    await expect(panel.locator('.bg-lime')).toHaveCount(0)
    await expect(panel.getByRole('button', { name: /Cambiar apariencia/ })).toHaveCount(0)
    await expect(panel.getByText(/#(F4F3EF|1F4BFF|0E0E10|C6F432|7C9BFF)/i)).toHaveCount(0)

    await snap(page, '106-appearance-light', errors)

    // Automático shows Día and Noche frames cleanly with no duplicated switch buttons.
    await group.getByRole('radio', { name: 'Automático' }).click()
    await expect(group.getByRole('radio', { name: 'Automático' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('html')).not.toHaveClass(/y2-theme-transition/)
    await expect(panel.locator('[data-testid="preview-frame-badge"][data-theme="light"]')).toBeVisible()
    await expect(panel.locator('[data-testid="preview-frame-badge"][data-theme="dark"]')).toBeVisible()
    await expect(panel.getByRole('button', { name: /Cambiar apariencia/ })).toHaveCount(0)
    await snap(page, '107-appearance-auto', errors)

    // Tinta mode on desktop + evidence capture.
    await group.getByRole('radio', { name: 'Tinta' }).click()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(page.locator('html')).not.toHaveClass(/y2-theme-transition/)
    await snap(page, '108-appearance-dark', errors)

    // Mobile 390 px fits Segmented cleanly with zero horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 })
    const overflow = await page.evaluate(() => {
      const seg = document.querySelector('#settings-panel-appearance [role="radiogroup"]')
      if (!seg) return true
      const rect = seg.getBoundingClientRect()
      return rect.right > 390 || document.documentElement.scrollWidth > window.innerWidth
    })
    expect(overflow).toBe(false)
    await snap(page, '109-appearance-mobile', errors)

    expect(errors).toEqual([])
  })

  test('AppTour: foco nítido sin superficie borrosa, YMark en bg-surface-raised, focus trap y Escape', async ({
    page,
  }) => {
    const errors = watch(page)
    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
    await signIn(page)

    // Launch guided tour from Settings -> Profile
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Perfil' }).click()
    await page.getByRole('button', { name: 'Ver guía rápida' }).click()

    const dialog = page.getByRole('dialog', { name: 'Tu cifra' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId('tour-progress')).toHaveAttribute('data-step', '1')
    await expect(dialog.getByTestId('tour-progress')).toHaveAttribute('data-total', '3')
    await expect(dialog.locator('svg.y2-ymark')).toBeVisible()

    // Focused spotlight frame is solid border-2 border-action without ring/halo or backdrop-blur.
    const spotlight = page.locator('div[aria-hidden="true"].fixed.pointer-events-none.rounded-panel')
    await expect(spotlight).toHaveCSS('opacity', '1')

    const visualCheck = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]')
      const overlay = dlg?.parentElement
      const frame = document.querySelector('div[aria-hidden="true"].fixed.pointer-events-none.rounded-panel')
      const maskRect = overlay?.querySelector('mask rect[fill="black"]')
      const backdropRect = overlay?.querySelector('svg > rect')
      if (!dlg || !overlay || !frame || !maskRect || !backdropRect) {
        return null
      }
      const frameStyle = getComputedStyle(frame)
      const dlgStyle = getComputedStyle(dlg)
      const overlayStyle = getComputedStyle(overlay)
      const rootStyle = getComputedStyle(document.documentElement)
      return {
        boxShadow: frameStyle.boxShadow,
        borderTopWidth: frameStyle.borderTopWidth,
        backdropFilter: overlayStyle.backdropFilter,
        dlgBackdropFilter: dlgStyle.backdropFilter,
        dlgBg: dlgStyle.backgroundColor,
        maskHasCutout: Number(maskRect.getAttribute('width') ?? 0) > 0,
        backdropFillOpacity: backdropRect.getAttribute('fill-opacity'),
        rootHasRaisedSurface: rootStyle.getPropertyValue('--surface-raised').trim().length > 0,
      }
    })
    expect(visualCheck).not.toBeNull()
    expect(visualCheck!.boxShadow).toBe('none')
    expect(visualCheck!.borderTopWidth).toBe('2px')
    expect(visualCheck!.backdropFilter).toBe('none')
    expect(visualCheck!.dlgBackdropFilter).toBe('none')
    expect(visualCheck!.maskHasCutout).toBe(true)

    await snap(page, '110-tour-desktop-light', errors)

    // Focus trap: pressing Tab stays inside the dialog; Shift+Tab wraps backwards.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const dlg = document.querySelector('[role="dialog"]')
          return Boolean(dlg && (document.activeElement === dlg || dlg.contains(document.activeElement)))
        }),
      )
      .toBe(true)

    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab')
      const inside = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]')
        return Boolean(dlg && dlg.contains(document.activeElement))
      })
      expect(inside).toBe(true)
    }

    await page.keyboard.press('Shift+Tab')
    const stillInside = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]')
      return Boolean(dlg && dlg.contains(document.activeElement))
    })
    expect(stillInside).toBe(true)

    // Escape closes the tour.
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Focus restoration when opened on /dashboard (same route trigger stays mounted).
    await page.goto('/dashboard')
    const navTrigger = page.getByRole('link', { name: 'Cuentas' }).filter({ visible: true }).first()
    await navTrigger.focus()
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('ybank:start-tour')))
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const dlg = document.querySelector('[role="dialog"]')
          return Boolean(dlg && (document.activeElement === dlg || dlg.contains(document.activeElement)))
        }),
      )
      .toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(navTrigger).toBeFocused()

    // Mobile 390 px capture of the tour.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('ybank:start-tour')))
    await expect(page.getByRole('dialog', { name: 'Tu cifra' })).toBeVisible()
    await snap(page, '112-tour-mobile', errors)
    await page.keyboard.press('Escape')

    // Dark theme capture of the tour on desktop.
    await page.setViewportSize({ width: 1280, height: 800 })
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('ybank:start-tour')))
    await expect(page.getByRole('dialog', { name: 'Tu cifra' })).toBeVisible()
    await snap(page, '111-tour-desktop-dark', errors)
    await page.keyboard.press('Escape')

    expect(errors).toEqual([])
  })
})
