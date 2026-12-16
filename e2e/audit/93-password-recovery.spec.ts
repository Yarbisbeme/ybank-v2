import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'
import { auditUser, E2E_NAMESPACE, snap, sql, watch } from './helpers'

/**
 * Audit A9: recovering a forgotten password. The recovery link is asked from the LOCAL Supabase
 * admin API, so no email is sent; it is opened in a fresh browser (no session, no PKCE cookie),
 * the way a person opens it on another phone. Elements are located by test id only.
 */

const NEW_PASSWORD = `Recupera-${Date.now()}`

/** Local stack keys, as `supabase status` reports them (local only, never a real project). */
function localStack(): { url: string; adminKey: string; publicKey: string } {
  const out = execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const status = JSON.parse(out.slice(out.indexOf('{'))) as Record<string, string>
  return {
    url: process.env.E2E_SUPABASE_URL ?? status.API_URL,
    adminKey: status.SERVICE_ROLE_KEY ?? status.SECRET_KEY,
    publicKey: process.env.E2E_SUPABASE_PUBLISHABLE_KEY ?? status.PUBLISHABLE_KEY ?? status.ANON_KEY,
  }
}

async function admin(path: string, method: string, body: unknown): Promise<Record<string, unknown>> {
  const { url, adminKey } = localStack()
  const res = await fetch(`${url}/auth/v1/admin/${path}`, {
    method,
    headers: { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`admin ${path}: ${res.status} ${await res.text()}`)
  return res.json()
}

/** A recovery token hash for an email, as the template's {{ .TokenHash }} would carry it. */
async function recoveryTokenHash(email: string): Promise<string> {
  const link = await admin('generate_link', 'POST', { type: 'recovery', email })
  const hash = (link.hashed_token ?? (link.properties as Record<string, unknown> | undefined)?.hashed_token) as string | undefined
  if (!hash) throw new Error('generate_link returned no hashed_token')
  return hash
}

async function canSignIn(email: string, password: string): Promise<boolean> {
  const { url, publicKey } = localStack()
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: publicKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  return res.ok
}

test.describe.serial('A9: recover a forgotten password', () => {
  let usedTokenHash = ''

  test.afterAll(async () => {
    // Later runs and specs sign in with the audit user's original password.
    const { email, password } = auditUser()
    const id = sql(`select id from auth.users where email = '${email}'`)
    if (id) await admin(`users/${id}`, 'PUT', { password })
  })

  test('the way out sits under the password, and asking never says who has an account', async ({ page }) => {
    const errors = watch(page)
    await page.goto('/sign-in')
    await page.getByTestId('signin-forgot').click()
    await expect(page).toHaveURL(/\/forgot-password$/)

    const nobody = `nobody+${E2E_NAMESPACE}-${Date.now()}@ybank.test`
    await page.getByTestId('forgot-email').fill(nobody)
    await page.getByTestId('forgot-submit').click()
    await expect(page.getByTestId('forgot-sent')).toBeVisible()
    // The email stays typed, so asking again is one tap.
    await expect(page.getByTestId('forgot-email')).toHaveValue(nobody)
    await snap(page, '93-forgot-sent', errors)

    await page.getByTestId('forgot-back').click()
    await expect(page).toHaveURL(/\/sign-in$/)
  })

  test('a broken link says so and offers another, never a form that fails', async ({ page }) => {
    await page.goto('/auth/confirm?token_hash=not-a-real-token&type=recovery')
    await expect(page).toHaveURL(/\/reset-password\?error=expired$/)
    await expect(page.getByTestId('reset-password-input')).toHaveCount(0)
    await page.getByTestId('reset-request-another').click()
    await expect(page).toHaveURL(/\/forgot-password$/)
    await expect(page.getByTestId('forgot-email')).toBeVisible()
  })

  test('the link works in a browser that never asked for it, and the new password signs in', async ({ browser }) => {
    const { email } = auditUser()
    usedTokenHash = await recoveryTokenHash(email)

    const context = await browser.newContext({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })
    const page = await context.newPage()
    const errors = watch(page)
    await page.goto(`/auth/confirm?token_hash=${usedTokenHash}&type=recovery`)
    await expect(page).toHaveURL(/\/reset-password$/)

    const input = page.getByTestId('reset-password-input')
    await expect(input).toHaveAttribute('type', 'password')
    await page.getByTestId('reset-password-toggle').click()
    await expect(input).toHaveAttribute('type', 'text')
    await input.fill(NEW_PASSWORD)
    await snap(page, '93-reset-form', errors)
    await page.getByTestId('reset-submit').click()

    await page.waitForURL(/\/dashboard/)
    await expect(page.getByTestId('password-reset-toast')).toBeVisible()
    await expect.poll(() => canSignIn(email, NEW_PASSWORD)).toBe(true)
    await context.close()
  })

  test('the same link a second time no longer works', async ({ browser }) => {
    const context = await browser.newContext({ locale: 'es-DO', timezoneId: 'America/Santo_Domingo' })
    const page = await context.newPage()
    await page.goto(`/auth/confirm?token_hash=${usedTokenHash}&type=recovery`)
    await expect(page).toHaveURL(/\/reset-password\?error=expired$/)
    await expect(page.getByTestId('reset-request-another')).toBeVisible()
    await context.close()
  })
})
