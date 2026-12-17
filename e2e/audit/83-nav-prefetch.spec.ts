import { expect, test, type Page, type Request } from '@playwright/test'
import { signIn, watch } from './helpers'

// The bottom bar's tabs open without waiting on the server: the bar loads the three tabs ahead
// (prefetch) and a tab already opened comes back from the router's memory (staleTimes.dynamic).
// Uses the shared audit user (01). Runs against the production build, where prefetch is on.

const TABS = ['/dashboard', '/transactions', '/settings']

/** A request for a tab's page that the tap itself had to wait on (not one made ahead of time). */
function isBlockingPageRequest(req: Request): boolean {
  const url = new URL(req.url())
  if (!TABS.includes(url.pathname)) return false
  const h = req.headers()
  if (h['rsc'] !== '1') return false
  return !h['next-router-prefetch'] && !h['next-router-segment-prefetch']
}

async function tapTab(page: Page, key: 'home' | 'movements' | 'settings', path: string) {
  await page.getByTestId(`bottom-nav-${key}`).click()
  await page.waitForURL((url) => url.pathname === path)
}

test('móvil 390px: las pestañas de la barra abren sin esperar al servidor', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await expect(page.getByTestId('bottom-nav')).toBeVisible()
  // Let the bar finish loading the tabs ahead.
  await page.waitForLoadState('networkidle')

  const blocking: string[] = []
  page.on('request', (req) => {
    if (isBlockingPageRequest(req)) blocking.push(new URL(req.url()).pathname)
  })

  await tapTab(page, 'movements', '/transactions')
  await tapTab(page, 'settings', '/settings')
  await tapTab(page, 'home', '/dashboard')
  await tapTab(page, 'movements', '/transactions')

  expect(blocking, 'tab pages fetched on tap instead of ahead').toEqual([])
  expect(errors).toEqual([])
})
