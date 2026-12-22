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
  test('el color libre sin ganar: Libre con candado y cómo ganarlo', async ({ page }) => {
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
    await expect(editor.getByTestId('main-color-mode-free')).toBeDisabled()
    await expect(editor.getByTestId('main-color')).toHaveAttribute('data-mode', 'swatches')
    await expect(editor.getByTestId('main-color-picker')).toHaveCount(0)
  })

  test('el color libre ganado: el selector ocupa el sitio de las muestras y se guarda', async ({ page }) => {
    setUnlocks(JSON.stringify({ free_color: new Date().toISOString() }))
    await signIn(page)
    const editor = await openFinishes(page)
    await editor.getByTestId('editor-tab-color').click()
    const main = editor.getByTestId('main-color')
    // A card saved with a free color opens in Libre: start from the swatches.
    await main.getByTestId('main-color-mode-swatches').click()
    await main.getByTestId('main-color-swatch-vino').click()
    const swatchesBox = await main.getByTestId('main-color-swatches').boundingBox()

    await main.getByTestId('main-color-mode-free').click()
    await expect(main).toHaveAttribute('data-mode', 'free')
    const picker = main.getByTestId('main-color-picker')
    await expect(picker).toBeVisible()
    // Same place and height as the swatches: the sheet does not move (owner 2026-12-20).
    const pickerBox = await picker.boundingBox()
    expect(Math.abs((pickerBox?.height ?? 0) - (swatchesBox?.height ?? 0))).toBeLessThanOrEqual(1)
    expect(Math.abs((pickerBox?.y ?? 0) - (swatchesBox?.y ?? 0))).toBeLessThanOrEqual(1)
    // The hex code is gone from the app.
    await expect(editor.locator('#free-color-input')).toHaveCount(0)

    // It opens on the color the card had, then moves with the keyboard.
    const preview = editor.getByTestId('account-form-preview')
    await expect(preview).toHaveAttribute('data-color', '#7a1f2b')
    await main.getByTestId('main-color-hue').focus()
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+ArrowDown')
    await expect(preview).not.toHaveAttribute('data-color', '#7a1f2b')
    const picked = await preview.getAttribute('data-color')
    expect(picked).toMatch(/^#[0-9a-f]{6}$/)

    await editor.getByTestId('account-form-submit').click()
    await expect(editor).toBeHidden()
    await expect.poll(() => account().split('|')[1]).toBe(picked)
  })

  test('en degradado cada color tiene su propio Libre', async ({ page }) => {
    setUnlocks(JSON.stringify({ free_color: new Date().toISOString() }))
    await signIn(page)
    const editor = await openFinishes(page)
    await editor.getByTestId('editor-tab-base').click()
    await editor.getByTestId('base-option-degradado').click()
    await editor.getByTestId('editor-tab-color').click()
    const second = editor.getByTestId('second-color')
    await expect(second).toBeVisible()
    const mainMode = await editor.getByTestId('main-color').getAttribute('data-mode')
    await second.getByTestId('second-color-mode-free').click()
    await expect(second).toHaveAttribute('data-mode', 'free')
    await expect(second.getByTestId('second-color-picker')).toBeVisible()
    // The main color keeps its own choice.
    await expect(editor.getByTestId('main-color')).toHaveAttribute('data-mode', mainMode ?? '')
  })
})
