import { test, expect } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Bug (2026-12-01): changing the language in Ajustes → Perfil changed the app, then the page
// reloaded twice (a flash) and Ajustes went back to its first tab. router.refresh() re-rendered
// the layout before the profile was saved, and LocaleSync took that stale profile for "another
// device": it put the old language back in the cookie and reloaded, then corrected it again.
//
// Pantalla: Ajustes → Perfil → Idioma
// Regla: cambiar el idioma cambia los textos en el sitio, sin recargar
//   Escenario: elijo English → la app cambia, sin recargas, sigo en Perfil, el perfil queda en inglés
//   Escenario: vuelvo a Español → igual
// Requires 01.

let userId = ''

async function switchTo(page: import('@playwright/test').Page, option: string, lang: string, profileTab: string) {
  const documents: string[] = []
  const onRequest = (r: import('@playwright/test').Request) => {
    if (r.resourceType() === 'document') documents.push(r.url())
  }
  page.on('request', onRequest)

  await page.getByRole('radio', { name: option }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', lang)
  await expect.poll(() => sql(`select language from profiles where id = '${userId}'`)).toBe(lang)
  // The profile is saved: a reload caused by it would already have started.
  await expect(page.getByRole('tab', { name: profileTab })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('radio', { name: option })).toBeChecked()

  page.off('request', onRequest)
  expect(documents, 'the page must not reload').toEqual([])
}

test.describe.serial('Cambiar el idioma desde Ajustes', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`update profiles set language = 'es' where id = '${userId}'`)
  })

  test.afterAll(() => {
    sql(`update profiles set language = 'es' where id = '${userId}'`)
  })

  test('elijo English y vuelvo a Español: sin recargas y sigo en la pestaña Perfil', async ({ page }) => {
    await signIn(page)
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Perfil' }).click()
    await expect(page.getByRole('tab', { name: 'Perfil' })).toHaveAttribute('aria-selected', 'true')

    await switchTo(page, 'English', 'en', 'Profile')
    await switchTo(page, 'Español', 'es', 'Perfil')
  })
})
