import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

// Changing the theme: the new one rises over the old as ink, the liquid of the cards (owner-approved
// 2026-12-02, "siempre Tinta"; its shape: src/lib/card-liquid.test.ts). It replaced a scalloped mask.
//
//   Escenario: cambio el tema en Apariencia → sube la tinta y el tema queda guardado
//   Escenario: con "reducir movimiento" → cambia sin movimiento
//   Escenario: abro Apariencia o recargo → nada se mueve
// Requires 01.

declare global {
  interface Window {
    __ink: { pseudo: string; frames: number; clip: string }[]
  }
}

let userId = ''
let original = ''
const saved = () => sql(`select coalesce(theme_preference, '') from profiles where id = '${userId}'`)

/** Records every animation played on a view-transition picture. */
async function recordInk(page: Page) {
  await page.addInitScript(() => {
    window.__ink = []
    const animate = Element.prototype.animate
    Element.prototype.animate = function (keyframes, options) {
      const pseudo = typeof options === 'object' ? (options.pseudoElement ?? '') : ''
      if (pseudo.startsWith('::view-transition')) {
        const clip = (keyframes as { clipPath?: string[] }).clipPath ?? []
        window.__ink.push({ pseudo, frames: clip.length, clip: clip[Math.floor(clip.length / 2)] ?? '' })
      }
      return animate.call(this, keyframes, options)
    }
  })
}

async function openAppearance(page: Page) {
  await page.goto('/settings')
  await page.getByRole('tab', { name: 'Apariencia' }).click()
  return page.getByRole('button', { name: /Cambiar apariencia/ }).first()
}

test.describe.serial('El tema sube como tinta', () => {
  test.beforeAll(() => {
    userId = sql(`select id from auth.users where email = '${auditUser().email}'`)
    original = saved()
  })
  test.beforeEach(() => {
    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
  })
  test.afterAll(() => {
    sql(`update profiles set theme_preference = ${original ? `'${original}'` : 'null'} where id = '${userId}'`)
  })

  test('al cambiarlo, el tema nuevo sube como tinta y queda guardado', async ({ page }) => {
    const errors = watch(page)
    await recordInk(page)
    await signIn(page)
    const cycle = await openAppearance(page)
    await cycle.click()

    await expect.poll(() => page.evaluate(() => window.__ink)).toHaveLength(1)
    const [ink] = await page.evaluate(() => window.__ink)
    expect(ink.pseudo).toBe('::view-transition-new(root)')
    expect(ink.frames).toBeGreaterThan(30)
    expect(ink.clip).toMatch(/^path\('M .* C /)
    // One picture: the header is not crossfaded on its own above the ink.
    const named = await page.evaluate(() =>
      [...document.querySelectorAll('body *')].filter((el) => getComputedStyle(el).viewTransitionName !== 'none').length,
    )
    expect(named).toBe(0)

    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(page.locator('html')).not.toHaveClass(/y2-theme-transition/)
    await expect.poll(saved).toBe('dark')
    expect(errors).toEqual([])
  })

  test('con "reducir movimiento" cambia sin movimiento', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await recordInk(page)
    await signIn(page)
    const cycle = await openAppearance(page)
    await cycle.click()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect.poll(saved).toBe('dark')
    expect(await page.evaluate(() => window.__ink)).toEqual([])
  })

  test('abrir Apariencia o recargar no mueve nada', async ({ page }) => {
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await recordInk(page)
    await signIn(page)
    await openAppearance(page)
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(page.getByRole('tab', { name: 'Apariencia' })).toBeVisible()
    expect(await page.evaluate(() => window.__ink)).toEqual([])
  })
})
