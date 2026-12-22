import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// El marco de la app, pulido (auditoría UI/UX, grupo «Pulido», PR 2; escenarios aprobados por el
// dueño el 2026-12-17):
//
//   6  En la computadora el cambio de tema está al pie de la barra lateral, con su lugar guardado.
//   7  En la tableta el menú entra y sale deslizándose y el velo se funde; con movimiento reducido,
//      solo se funde.
//   8  Movimientos filtra una vez, al terminar de escribir.
//   9  Cada monto de ejemplo de la portada y del acceso lleva «Ejemplo».
//   10 Con los correos llegando, el pase va en azul con un check; la lima queda en la insignia.
//   11 Importar tiene «Cuentas» para volver.
//
// UI found by data-testid only; the word «Ejemplo» is checked once, where it is the requirement.
// Requires 01 (audit user). Puts the theme back and removes the emails it adds.

let userId = ''
let originalTheme = ''
const EMAIL_KEY = `e2e-polish-${Date.now()}`

const savedTheme = () => sql(`select coalesce(theme_preference, '') from profiles where id = '${userId}'`)

async function animationName(page: Page, testId: string) {
  return page.getByTestId(testId).evaluate((el) => getComputedStyle(el).animationName)
}

test.describe.serial('El marco de la app, pulido', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    originalTheme = savedTheme()
    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
  })

  test.afterAll(() => {
    sql(`update profiles set theme_preference = ${originalTheme ? `'${originalTheme}'` : 'null'} where id = '${userId}'`)
    sql(`delete from inbound_emails where user_id = '${userId}' and dedupe_key like '${EMAIL_KEY}%'`)
  })

  test('6: el cambio de tema vive al pie de la barra lateral, en cualquier pantalla', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await page.goto('/transactions')

    // The slot is there and keeps its size, so the row does not move when the button arrives.
    const slot = page.getByTestId('sidebar-theme-slot')
    await expect(slot).toBeVisible()
    const box = await slot.boundingBox()
    expect(box?.width).toBe(32)
    expect(box?.height).toBe(32)

    const toggle = slot.getByTestId('sidebar-theme')
    await expect(toggle).toBeVisible()
    await toggle.click()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(toggle).toHaveAttribute('data-theme', 'dark')
    await snap(page, '100-sidebar-theme-dark', errors)
    await toggle.click()
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
    expect(errors).toEqual([])
  })

  test('7: el menú de tableta entra y sale deslizándose', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 1180 })
    await signIn(page)
    await page.goto('/transactions')

    await page.getByTestId('tablet-menu').click()
    await expect(page.getByTestId('nav-drawer-panel')).toHaveAttribute('data-motion', 'open')
    expect(await animationName(page, 'nav-drawer-panel')).toBe('y2-drawer-in')

    // The way out lasts a quarter of a second: the page notes what it showed meanwhile, so the
    // check does not race the slide.
    await page.evaluate(() => {
      const seen: string[] = []
      ;(window as unknown as { __drawerOut: string[] }).__drawerOut = seen
      const panel = document.querySelector('[data-testid="nav-drawer-panel"]')
      if (!panel) return
      new MutationObserver(() => {
        if (panel.getAttribute('data-motion') === 'closing') seen.push(getComputedStyle(panel).animationName)
      }).observe(panel, { attributes: true, attributeFilter: ['data-motion'] })
    })
    await page.keyboard.press('Escape')
    // It is still drawn while it slides out, then it is gone.
    await expect(page.getByTestId('nav-drawer')).toHaveCount(0)
    const out = await page.evaluate(() => (window as unknown as { __drawerOut: string[] }).__drawerOut)
    expect(out).toEqual(['y2-drawer-out'])
  })

  test('7: con movimiento reducido el menú solo se funde', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 900, height: 1180 })
    await signIn(page)
    await page.goto('/transactions')

    await page.getByTestId('tablet-menu').click()
    await expect(page.getByTestId('nav-drawer-panel')).toHaveAttribute('data-motion', 'open')
    expect(await animationName(page, 'nav-drawer-panel')).toBe('y2-fade-in')
  })

  test('8: Movimientos filtra una vez, al terminar de escribir', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await page.goto('/transactions')
    await expect(page.getByTestId('filter-search')).toBeVisible()

    const searched: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'POST' || !request.url().includes('/rest/v1/rpc/')) return
      let body: { p_search?: string } | null = null
      try {
        body = request.postDataJSON() as { p_search?: string } | null
      } catch {
        return
      }
      if (body?.p_search) searched.push(body.p_search)
    })

    await page.getByTestId('filter-search').pressSequentially('zqxw', { delay: 60 })
    await expect(page.getByTestId('filter-search')).toHaveValue('zqxw')
    await expect.poll(() => searched).toContain('zqxw')
    expect(searched.filter((q) => q !== 'zqxw')).toEqual([])

    // Emptying the box brings the whole list back without waiting.
    await page.getByTestId('filter-search').fill('')
    await expect(page.getByTestId('filter-search')).toHaveValue('')
  })

  test('9: cada monto de ejemplo lleva «Ejemplo»', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    // The hero's cards and «Tu mes, al centavo».
    await expect(page.getByTestId('sample-tag')).toHaveCount(2)
    await expect(page.getByTestId('sample-tag').first()).toHaveText('Ejemplo')

    await page.goto('/sign-in')
    await expect(page.getByTestId('sample-tag')).toHaveCount(1)
  })

  test('10: con los correos llegando, el pase es azul con un check', async ({ page }) => {
    const errors = watch(page)
    sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, subject)
         values ('${userId}', '${EMAIL_KEY}-1', 'e2e/${EMAIL_KEY}-1.eml', 'recorded', 'Prueba')`)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)
    await page.goto('/transactions/emails')

    const pass = page.getByTestId('bank-email-pass')
    await expect(pass.getByTestId('bank-email-status')).toHaveAttribute('data-state', 'receiving')
    await expect(pass).toHaveAttribute('data-state', 'receiving')
    // Same calm blue as the pass before it receives: the action colour, not lime.
    const colours = await page.evaluate(() => {
      const probe = (cls: string) => {
        const el = document.createElement('span')
        el.className = cls
        document.body.appendChild(el)
        const value = getComputedStyle(el).backgroundColor
        el.remove()
        return value
      }
      return { action: probe('bg-action'), lime: probe('bg-lime') }
    })
    const mark = await pass.getByTestId('bank-email-pass-mark').evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(mark).toBe(colours.action)
    expect(mark).not.toBe(colours.lime)
    await snap(page, '100-bank-emails-receiving-blue', errors)
    expect(errors).toEqual([])
  })

  test('11: Importar tiene «Cuentas» para volver', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    await page.goto('/accounts/import')
    await page.getByTestId('import-back').click()
    await expect(page).toHaveURL(/\/accounts$/)
  })
})
