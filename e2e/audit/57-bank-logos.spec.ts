import { expect, test } from '@playwright/test'
import { signIn } from './helpers'

// Bank logos come from the app (public/logos/banks), never from Supabase Storage: downloading
// them from the prod bucket in every environment and E2E run used up the free egress quota
// (2026-12-07). Requires 01 (the audit user has a Banco Popular account).

test('los logos de banco salen de la app y ninguno se pide al Storage de Supabase',async ({ page }) => {
  const storageRequests: string[] = []
  page.on('request', (req) => {
    // Avatars may still come from Storage; the old logo bucket must never be asked.
    if (/\/storage\/v1\/object\/public\/static\//.test(req.url())) storageRequests.push(req.url())
  })

  await signIn(page)
  await page.goto('/dashboard')

  const logo = page.getByTestId('card-bank-logo').filter({ visible: true }).first()
  await expect(logo).toBeVisible()
  await expect(logo).toHaveAttribute('src', /^\/logos\/banks\/[a-z-]+\.webp$/)
  // It really loaded: a broken image has no natural width.
  await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)

  const response = await page.request.get((await logo.getAttribute('src'))!)
  expect(response.status()).toBe(200)
  expect(response.headers()['cache-control']).toContain('immutable')

  await page.goto('/accounts')
  await expect(page.getByTestId('card-bank-logo').filter({ visible: true }).first()).toBeVisible()
  expect(storageRequests).toEqual([])
})
