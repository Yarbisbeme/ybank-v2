import { test, expect } from '@playwright/test'
import { signIn } from './helpers'

// A screen that fails to render shows YBank's own error state, with the detail the person can
// send, instead of Next.js's generic "This page couldn't load" (Cuentas on staging, 2026-12-02).
//
// Pantalla: cualquier pantalla con sesión que falla al dibujarse
//   Escenario: falla → "No pudimos abrir esta pantalla", "Reintentar", "Ir al Inicio" y el detalle
// The failure is real but induced only in this test's browser: money formatting throws.
// Requires 01.

test('si una pantalla falla al dibujarse, YBank lo dice con el detalle y ofrece reintentar', async ({ page }) => {
  await signIn(page)
  await page.addInitScript(() => {
    if (location.pathname.startsWith('/accounts')) {
      const Original = Intl.NumberFormat
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(Intl as any).NumberFormat = function (...args: ConstructorParameters<typeof Intl.NumberFormat>) {
        const f = new Original(...args)
        return { ...f, format: () => { throw new Error('QA formato roto') }, formatToParts: f.formatToParts.bind(f), resolvedOptions: f.resolvedOptions.bind(f) }
      }
    }
  })
  await page.goto('/accounts')

  await expect(page.getByRole('heading', { name: 'No pudimos abrir esta pantalla' })).toBeVisible()
  await expect(page.getByTestId('error-detail')).toContainText('QA formato roto')
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ir al Inicio' })).toHaveAttribute('href', '/dashboard')
  await expect(page.getByText("This page couldn't load")).toHaveCount(0)
})
