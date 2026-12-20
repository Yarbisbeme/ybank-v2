import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Los logros se anuncian (auditoría UI/UX, M13; escenarios aprobados por el dueño el 2026-12-17):
//
//   Escenario: gano el acabado Metálico → un aviso «Ganaste el acabado Metálico» con «Probar»
//   Escenario: toco «Probar» → se abre el editor de la tarjeta directo en Acabado, con «Nuevo»
//   Escenario: ya lo vi → no vuelve a salir en este dispositivo
//   Escenario: gano dos a la vez → un solo aviso que nombra los dos
//   Escenario: gano el color libre → «Probar» abre Color en Libre; el selector cambia la tarjeta en
//              vivo y su texto sigue legible
//   (Sin tarjetas el aviso no tiene «Probar»: lo cubre card-unlocks.test.ts, tryTargetAccount.)
//
// UI found by data-testid only; the notice's words are checked only where they are the requirement.
// Requires 01 (audit user). Puts card_unlocks and the savings goal back at the end.

let userId = ''
let originalUnlocks = ''
let originalGoal = ''

const setUnlocks = (json: object) =>
  sql(`update profiles set card_unlocks = '${JSON.stringify(json)}'::jsonb where id = '${userId}'`)
const notice = (page: Page) => page.getByTestId('unlock-notice')
const editor = (page: Page) => page.getByTestId('sheet-panel')

async function tryIt(page: Page) {
  await notice(page).getByRole('button').click()
  await expect(editor(page)).toHaveAttribute('data-motion', 'open')
}

test.describe.serial('Los logros se anuncian una vez, con «Probar»', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    originalUnlocks = sql(`select coalesce(card_unlocks, '{}'::jsonb)::text from profiles where id = '${userId}'`)
    originalGoal = sql(`select coalesce(monthly_savings_goal::text, 'null') from profiles where id = '${userId}'`)
    // A goal no month reaches, so Holográfico is earned only when this spec says so.
    sql(`update profiles set monthly_savings_goal = 999999999 where id = '${userId}'`)
  })

  test.afterAll(() => {
    sql(`update profiles set card_unlocks = '${originalUnlocks}'::jsonb, monthly_savings_goal = ${originalGoal} where id = '${userId}'`)
  })

  test('Metálico: un aviso con «Probar» que abre Acabado con «Nuevo», y no vuelve a salir', async ({ page }) => {
    setUnlocks({ metal: new Date().toISOString() })
    await signIn(page, { announceUnlocks: true })

    await expect(notice(page)).toHaveCount(1)
    await expect(notice(page)).toContainText('el acabado Metálico')

    await tryIt(page)
    await expect(editor(page).getByTestId('editor-tab-acabado')).toHaveAttribute('aria-selected', 'true')
    await expect(editor(page).getByTestId('unlock-new-metal')).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(editor(page)).toHaveCount(0)

    // Told once on this device: the app remembers it, and a reload shows the cards without it.
    await page.reload()
    await expect(page.getByTestId('card-stack').first()).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem('ybank.cardUnlocks.announced')))
      .toContain('metal')
    await expect(notice(page)).toHaveCount(0)
  })

  test('dos logros a la vez: un solo aviso que nombra los dos', async ({ page }) => {
    const now = new Date().toISOString()
    setUnlocks({ metal: now, holo: now })
    await signIn(page, { announceUnlocks: true })

    await expect(notice(page)).toHaveCount(1)
    await expect(notice(page)).toContainText('el acabado Metálico')
    await expect(notice(page)).toContainText('el acabado Holográfico')

    // «Probar» opens the first one: both finishes live on Acabado.
    await tryIt(page)
    await expect(editor(page).getByTestId('editor-tab-acabado')).toHaveAttribute('aria-selected', 'true')
  })

  test('color libre: «Probar» abre Color en Libre y el selector cambia la tarjeta con texto legible', async ({ page }) => {
    setUnlocks({ free_color: new Date().toISOString() })
    await signIn(page, { announceUnlocks: true })
    await expect(notice(page)).toContainText('el color libre')

    await tryIt(page)
    await expect(editor(page).getByTestId('editor-tab-color')).toHaveAttribute('aria-selected', 'true')
    // «Probar» opens the free picker itself, not the swatches.
    await expect(editor(page).getByTestId('main-color')).toHaveAttribute('data-mode', 'free')
    const preview = editor(page).getByTestId('account-form-preview')
    const before = await preview.getAttribute('data-color')

    // The lightest corner takes the dark ink and the darkest row the light ink, so the text always reads.
    // Clicks stay 4 px inside: the field's corners are rounded, and the very corner pixel is
    // outside it (the click would land on the picker around it).
    const field = editor(page).getByTestId('main-color-field')
    await field.click({ position: { x: 4, y: 4 } })
    await expect(preview).not.toHaveAttribute('data-color', before ?? '')
    await expect(preview).toHaveAttribute('data-text-tone', 'dark')
    const box = await field.boundingBox()
    await field.click({ position: { x: (box?.width ?? 8) - 4, y: (box?.height ?? 8) - 4 } })
    await expect(preview).toHaveAttribute('data-text-tone', 'light')

    // No code field anywhere: the hex is gone from the app.
    await expect(editor(page).locator('#free-color-input')).toHaveCount(0)
  })
})
