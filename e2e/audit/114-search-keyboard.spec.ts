import { expect, test, type Page } from '@playwright/test'
import { signIn, snap, watch } from './helpers'

// The search sheet on a phone (owner's Android capture, 2026-12-21): it opened low and the
// keyboard covered its field. Now it is as tall as the screen and, while a keyboard is up, rises
// above it and fits the room left. Playwright has no on-screen keyboard, so the test stands in a
// visual viewport that the keyboard has shrunk, as Android Chrome reports it. Uses the audit user
// from 01. UI found by data-testid only.

const W = 390
const H = 844
const KEYBOARD = 336

/** A visual viewport the page can shrink, in place of the browser's (read-only) one. */
async function fakeViewport(page: Page) {
  await page.addInitScript(() => {
    const target = new EventTarget() as EventTarget & { height: number; width: number; offsetTop: number; offsetLeft: number; scale: number }
    target.height = window.innerHeight
    target.width = window.innerWidth
    target.offsetTop = 0
    target.offsetLeft = 0
    target.scale = 1
    Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => target })
    ;(window as unknown as { __keyboard: (px: number) => void }).__keyboard = (px: number) => {
      target.height = window.innerHeight - px
      target.dispatchEvent(new Event('resize'))
    }
  })
}

const keyboard = (page: Page, px: number) =>
  page.evaluate((value) => (window as unknown as { __keyboard: (px: number) => void }).__keyboard(value), px)

test('la hoja de buscar ocupa la pantalla y sube sobre el teclado, con su campo a la vista', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: W, height: H })
  await fakeViewport(page)
  await signIn(page)
  await page.getByTestId('header-search').click()
  const panel = page.getByTestId('sheet-panel')
  const input = page.getByTestId('search-input')
  await expect(input).toBeVisible()

  // Without a keyboard: as tall as most of the screen, not as short as its empty state.
  await expect.poll(async () => (await panel.boundingBox())!.height).toBeGreaterThan(H * 0.8)

  // The keyboard comes up: the sheet ends above it and the field is in the room left.
  await keyboard(page, KEYBOARD)
  await expect.poll(async () => {
    const box = (await panel.boundingBox())!
    return Math.round(box.y + box.height)
  }).toBeLessThanOrEqual(H - KEYBOARD)
  const field = (await input.boundingBox())!
  expect(field.y).toBeGreaterThanOrEqual(0)
  expect(field.y + field.height).toBeLessThanOrEqual(H - KEYBOARD)
  await snap(page, '114-search-keyboard', errors)

  // The keyboard goes down: the sheet is back to the screen's height.
  await keyboard(page, 0)
  await expect.poll(async () => {
    const box = (await panel.boundingBox())!
    return Math.round(box.y + box.height)
  }).toBeGreaterThan(H - KEYBOARD)
})
