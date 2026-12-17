import { test, type Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { OUT, auditUser, signIn, sql, watch } from './helpers'

// Audit-only tour (never merged): every screen of the shared audit user, after the whole suite
// has filled it with data, in desktop and 390 px, light and dark. Each step is best effort so one
// missing control doesn't hide the rest.

const ROUTES: Array<[string, string]> = [
  ['dashboard', '/dashboard'],
  ['accounts', '/accounts'],
  ['transactions', '/transactions'],
  ['emails', '/transactions/emails'],
  ['scheduled', '/transactions/scheduled'],
  ['settings-currency', '/settings?tab=currency'],
  ['settings-appearance', '/settings?tab=appearance'],
  ['settings-profile', '/settings?tab=profile'],
  ['settings-ideas', '/settings?tab=ideas'],
  ['import', '/accounts/import'],
  ['import-accounts', '/accounts/import-accounts'],
]

const VARIANTS = [
  { name: 'desk-light', width: 1280, height: 800, theme: 'light' },
  { name: 'desk-dark', width: 1280, height: 800, theme: 'dark' },
  { name: 'm390-light', width: 390, height: 844, theme: 'light' },
  { name: 'm390-dark', width: 390, height: 844, theme: 'dark' },
] as const

// Own capture with a short network wait: some 390 px screens never go network-idle.
async function snap(page: Page, name: string, errors: string[]) {
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true, timeout: 20_000 })
  const text = (await page.locator('body').innerText()).replace(/\n{2,}/g, '\n').slice(0, 4000)
  writeFileSync(`${OUT}/${name}.txt`, `URL: ${page.url()}\nERRORS:\n${errors.join('\n') || '(none)'}\n\nTEXT:\n${text}`)
}

async function step(page: Page, name: string, errors: string[], run: () => Promise<void>) {
  try {
    await run()
    await page.waitForTimeout(600)
    await snap(page, `zz-${name}`, errors)
  } catch (error) {
    errors.push(`step ${name}: ${(error as Error).message.split('\n')[0]}`)
  }
}

for (const variant of VARIANTS) {
  test(`tour ${variant.name}`, async ({ page }) => {
    test.setTimeout(600_000)
    const { email } = auditUser()
    const userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`update profiles set theme_preference = '${variant.theme}', tour_completed = true where id = '${userId}'`)
    await page.setViewportSize({ width: variant.width, height: variant.height })
    await page.addInitScript((theme) => window.localStorage.setItem('theme', theme), variant.theme)
    const errors = watch(page)
    await signIn(page)
    const mobile = variant.width < 768

    for (const [name, url] of ROUTES) {
      await step(page, `${variant.name}-${name}`, errors, async () => {
        await page.goto(url)
        await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
      })
    }

    await step(page, `${variant.name}-inbox`, errors, async () => {
      await page.goto('/dashboard')
      await page.getByTestId('inbox-trigger').first().click()
      await page.getByTestId('sheet-panel').first().waitFor()
    })
    await step(page, `${variant.name}-new-movement`, errors, async () => {
      await page.goto('/transactions')
      await page.getByTestId(mobile ? 'new-transaction-mobile' : 'new-transaction').first().click()
      await page.locator('#tx-form').waitFor()
    })
    await step(page, `${variant.name}-receipt`, errors, async () => {
      await page.goto('/transactions')
      await page.getByTestId('move-row').first().waitFor()
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
      await page.getByTestId('move-row').first().click()
      await page.getByTestId('receipt-edit').first().waitFor()
    })
    if (mobile) {
      await step(page, `${variant.name}-account-detail`, errors, async () => {
        await page.goto('/accounts')
        await page.getByTestId('account-panel').first().waitFor()
      })
    }
    writeFileSync(`${OUT}/zz-${variant.name}-errors.txt`, errors.join('\n') || '(none)')
  })
}
