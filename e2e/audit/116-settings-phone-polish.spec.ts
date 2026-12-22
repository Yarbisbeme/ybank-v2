import { expect, test, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Ajustes, second phone round (owner approved the five points on 2026-12-22, «Arregla los cinco»):
// the main account is a small copy of its card, one selector style across the app, nothing shows
// under the floating navigation, Idioma sits right after the profile fields, and «Opcional» reads
// as a note. Uses the audit user from 01. UI found by data-testid only.

test.use({ viewport: { width: 390, height: 844 } })

test.beforeAll(() => {
  const { email } = auditUser()
  sql(`update profiles set language = 'es' where id = (select id from auth.users where email = '${email}')`)
})

const bgOfChecked = (page: Page, group: string) =>
  page.evaluate((testId) => {
    const el = document.querySelector(`[data-testid="${testId}"] [aria-checked="true"]`)
    return el ? getComputedStyle(el).backgroundColor : null
  }, group)

test('la cuenta principal se ve como su tarjeta y Moneda usa el selector de siempre', async ({ page }) => {
  const errors = watch(page)
  await signIn(page)
  await page.goto('/settings?tab=currency')

  const thumb = page.getByTestId('settings-hero-card').getByTestId('card-thumb')
  await expect(thumb).toBeVisible()
  const [box, photo] = await Promise.all([
    thumb.boundingBox(),
    page.getByTestId('settings-hero-avatar').boundingBox(),
  ])
  // A card's proportion, and as wide as the photo above it.
  expect(box!.width / box!.height).toBeGreaterThan(1.5)
  expect(box!.width / box!.height).toBeLessThan(1.65)
  expect(Math.abs(box!.width - photo!.width)).toBeLessThanOrEqual(1)
  // The two marks every card face has.
  await expect(thumb.getByTestId('card-thumb-bank')).toBeVisible()
  await expect(thumb.getByTestId('card-thumb-number')).toBeVisible()

  // Moneda is the app's Segmented: its chosen option looks like Idioma's.
  await expect(page.getByTestId('preferences-currency-DOP')).toHaveAttribute('role', 'radio')
  const currencyBg = await bgOfChecked(page, 'settings-currency-choice')
  await page.getByTestId('tab-profile').click()
  await expect(page.getByTestId('settings-language')).toBeVisible()
  const languageBg = await bgOfChecked(page, 'settings-language')
  expect(currencyBg).not.toBeNull()
  expect(currencyBg).toBe(languageBg)
  await snap(page, '116-settings-thumb', errors)
})

test('Perfil: Idioma sigue a los campos, «Opcional» es una nota y nada se ve bajo la barra', async ({ page }) => {
  const errors = watch(page)
  await signIn(page)
  await page.goto('/settings?tab=profile')

  const bio = page.getByTestId('settings-profile-bio')
  const language = page.getByTestId('settings-language')
  await expect(language).toBeVisible()
  const [bioBox, languageBox] = await Promise.all([bio.boundingBox(), language.boundingBox()])
  // No empty row between Biografía and Idioma: only the section gap.
  expect(languageBox!.y - (bioBox!.y + bioBox!.height)).toBeLessThan(48)

  // «Opcional» is lighter than its label.
  const weights = await page.getByTestId('pref-bio-optional').evaluate((el) => ({
    note: Number(getComputedStyle(el).fontWeight),
    label: Number(getComputedStyle(el.parentElement!).fontWeight),
  }))
  expect(weights.note).toBeLessThan(weights.label)

  // What scrolls under the navigation fades out: the scrim covers the gap below and beside it.
  const [scrim, nav] = await Promise.all([
    page.getByTestId('bottom-nav-scrim').boundingBox(),
    page.getByTestId('bottom-nav').boundingBox(),
  ])
  expect(scrim!.y).toBeLessThan(nav!.y)
  expect(scrim!.y + scrim!.height).toBeGreaterThanOrEqual(844 - 1)

  // Unsaved changes: the save row sits above the navigation, inside the screen.
  await bio.fill('Pulido QA')
  const row = page.getByTestId('profile-unsaved-row')
  await expect(row).toHaveAttribute('data-dirty', 'true')
  const rowBox = (await row.boundingBox())!
  expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(nav!.y)
  expect(rowBox.y).toBeGreaterThan(0)
  await snap(page, '116-settings-profile', errors)
})
