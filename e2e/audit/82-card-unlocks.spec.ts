import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// Plan step 8: Metálico, Holográfico and the free color are earned with achievements. One not yet
// earned can be previewed but the card keeps what it had. Uses the shared audit user (01) and
// its "Nómina" account (06), and puts everything back at the end.

let userId = ''
let accountId = ''
let originalGoal = ''
let originalFinish = ''
let originalColor = ''

const account = () => sql(`select concat_ws('|', card_finish, color) from accounts where id = '${accountId}'`)
const setUnlocks = (json: string) => sql(`update profiles set card_unlocks = '${json}'::jsonb where id = '${userId}'`)

async function openFinishes(page: Page) {
  await page.goto(`/accounts?accountId=${accountId}`)
  await page.getByRole('button', { name: 'Abrir cuenta Nómina' }).click()
  const editor = page.getByRole('dialog', { name: /editar cuenta/i })
  await expect(editor).toBeVisible()
  await editor.getByTestId('editor-tab-acabado').click()
  return editor
}

test.describe.serial('Paso 8: acabados que se ganan', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    accountId = sql(`select id from accounts where user_id = '${userId}' and name = 'Nómina'`)
    originalGoal = sql(`select coalesce(monthly_savings_goal::text, 'null') from profiles where id = '${userId}'`)
    // As SQL literals, so a card with no color goes back to null (concat_ws would drop it and the
    // restore would write the text 'undefined', which the color check refuses).
    originalFinish = sql(`select coalesce(quote_literal(card_finish), 'null') from accounts where id = '${accountId}'`)
    originalColor = sql(`select coalesce(quote_literal(color), 'null') from accounts where id = '${accountId}'`)
    // A goal no month reaches: Holográfico cannot be earned while this spec checks the lock.
    sql(`update profiles set monthly_savings_goal = 999999999 where id = '${userId}'`)
    sql(`update accounts set card_finish = 'matte' where id = '${accountId}'`)
    setUnlocks('{}')
  })

  test.afterAll(() => {
    sql(`update accounts set card_finish = ${originalFinish}, color = ${originalColor} where id = '${accountId}'`)
    sql(`update profiles set monthly_savings_goal = ${originalGoal} where id = '${userId}'`)
    setUnlocks('{}')
  })

  test('Holográfico sin ganar: se ve, dice cómo ganarlo y no se guarda', async ({ page }) => {
    await signIn(page)
    const editor = await openFinishes(page)
    const holo = editor.getByTestId('finish-holo')
    await expect(holo).toHaveAttribute('data-locked', 'true')
    await expect(editor.getByTestId('finish-status-holo')).toHaveText('Cumple tu meta de ahorro un mes')
    await holo.click()
    await expect(holo).toHaveAttribute('aria-pressed', 'true')
    await expect(editor.getByTestId('finish-preview-note')).toBeVisible()
    await editor.getByRole('button', { name: /guardar cambios/i }).click()
    await expect(editor).toBeHidden()
    await expect.poll(() => account().split('|')[0]).toBe('matte')
  })

  test('Holográfico ganado: dice Nuevo una vez y se guarda', async ({ page }) => {
    setUnlocks(JSON.stringify({ holo: new Date().toISOString() }))
    await signIn(page)
    let editor = await openFinishes(page)
    await expect(editor.getByTestId('finish-holo')).toHaveAttribute('data-locked', 'false')
    await expect(editor.getByTestId('finish-status-holo')).toHaveText('Ganado')
    await expect(editor.getByTestId('unlock-new-holo')).toBeVisible()
    await editor.getByTestId('finish-holo').click()
    await editor.getByRole('button', { name: /guardar cambios/i }).click()
    await expect(editor).toBeHidden()
    await expect.poll(() => account().split('|')[0]).toBe('holo')

    // Seen once: the next visit has no "Nuevo".
    editor = await openFinishes(page)
    await expect(editor.getByTestId('finish-status-holo')).toHaveText('Ganado')
    await expect(editor.getByTestId('unlock-new-holo')).toHaveCount(0)
  })

  // Two tests, so each one starts with an empty browser: the app keeps the unlocks it read for a
  // minute (also across reloads), and a color earned meanwhile would not show in the same one.
  test('el color libre sin ganar: no hay campo, solo cómo ganarlo', async ({ page }) => {
    // With no movement from an email the achievement cannot be met, whatever the other specs left.
    test.skip(
      Number(sql(`select count(*) from transactions where user_id = '${userId}' and origin in ('email_auto', 'email_reviewed')`)) >= 20,
      'this user already earned it',
    )
    setUnlocks('{}')
    await signIn(page)
    const editor = await openFinishes(page)
    await editor.getByTestId('editor-tab-color').click()
    await expect(editor.getByTestId('free-color-locked')).toBeVisible()
    await expect(editor.locator('#free-color-input')).toHaveCount(0)
  })

  test('el color libre ganado se guarda tal cual', async ({ page }) => {
    setUnlocks(JSON.stringify({ free_color: new Date().toISOString() }))
    await signIn(page)
    const editor = await openFinishes(page)
    await editor.getByTestId('editor-tab-color').click()
    // The code is the small way in now; the sliders come first (audit M13).
    await editor.getByTestId('free-color-hex-toggle').click()
    await editor.locator('#free-color-input').fill('#2B6F6A')
    await editor.getByTestId('free-color-apply').click()
    await editor.getByRole('button', { name: /guardar cambios/i }).click()
    await expect(editor).toBeHidden()
    await expect.poll(() => account().split('|')[1]).toBe('#2b6f6a')
  })
})
