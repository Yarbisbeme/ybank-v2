import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect, type Locator, type Page } from '@playwright/test'

export const OUT = 'e2e/.audit'
mkdirSync(OUT, { recursive: true })

/**
 * Test users are namespaced per agent/worktree (folder name, or E2E_NAMESPACE), so agents that
 * share the local Supabase never touch each other's users: audit+<namespace>-<ts>@ybank.test.
 */
export const E2E_NAMESPACE = (process.env.E2E_NAMESPACE || path.basename(process.cwd()))
  .toLowerCase()
  .replace(/[^a-z0-9-]/g, '-')
  .slice(0, 40)
/** Every user this agent's suite creates matches this, so global-setup can delete them. */
export const AUDIT_EMAIL_LIKE = `audit+${E2E_NAMESPACE}-%@ybank.test`
export const newAuditEmail = () => `audit+${E2E_NAMESPACE}-${Date.now()}@ybank.test`

const EVIDENCE = !!process.env.E2E_EVIDENCE

/** Collects console errors and uncaught page errors as audit evidence. */
export function watch(page: Page) {
  const errors: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  return errors
}

/** Screenshot + visible text for the audit trail. Only with E2E_EVIDENCE=1: it is the slowest part of a run. */
export async function snap(page: Page, name: string, errors: string[]) {
  if (!EVIDENCE) return
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
  const text = (await page.locator('body').innerText()).replace(/\n{2,}/g, '\n').slice(0, 4000)
  writeFileSync(`${OUT}/${name}.txt`, `URL: ${page.url()}\nERRORS:\n${errors.join('\n') || '(none)'}\n\nTEXT:\n${text}`)
}

/** SQL against the LOCAL Supabase database container (test fixtures and assertions only). */
export function sql(query: string): string {
  // -q: only the rows, without the "INSERT 0 1" tag that broke ids taken from "returning id".
  // stderr is captured (not printed) so server warnings don't flood the report; it is still in the thrown error.
  return execFileSync('docker', ['exec', 'supabase_db_ybank-v2', 'psql', '-U', 'postgres', '-qtA', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

export function saveAuditUser(user: { email: string; password: string }) {
  writeFileSync(`${OUT}/user.json`, JSON.stringify(user))
}

export function auditUser(): { email: string; password: string } {
  const file = `${OUT}/user.json`
  if (!existsSync(file)) throw new Error('No audit user for this run: specs 02+ need 01-auth-onboarding to run first (run the whole suite).')
  return JSON.parse(readFileSync(file, 'utf8'))
}

/** Every card logro, as the app stores what it already announced on a device (audit M13). */
export const UNLOCK_KEYS = ['metal', 'holo', 'free_color']

/**
 * Hides "Primeros pasos" on this page's device, as its "Ocultar" does. While the list guides,
 * Inicio shows it as the only invitation and keeps the empty sections' buttons back (owner
 * 2026-12-17), so a spec that checks those buttons hides it first. Call before signIn.
 */
export async function hideGettingStarted(page: Page, userId: string) {
  await page.addInitScript((id) => {
    window.localStorage.setItem(`ybank:getting-started:${id}`, JSON.stringify({ hidden: true, lastSeen: null }))
  }, userId)
}

/**
 * Signs in the shared audit user. The logros notice is marked as already told, so a spec that
 * earns a finish along the way doesn't get a notice it never asked about; 98 opts out to test it.
 */
export async function signIn(page: Page, options: { announceUnlocks?: boolean } = {}) {
  const { email, password } = auditUser()
  if (!options.announceUnlocks) {
    await page.addInitScript((keys) => {
      window.localStorage.setItem('ybank.cardUnlocks.announced', JSON.stringify(keys))
    }, UNLOCK_KEYS)
  }
  await page.goto('/sign-in')
  const start = page.getByRole('button', { name: /comenzar|continuar con email|iniciar con email/i })
  if (await start.first().isVisible().catch(() => false)) await start.first().click()
  await page.getByLabel(/correo electrónico/i).fill(email)
  await page.locator('#signin-password').fill(password)
  await page.locator('form button[type="submit"]').first().click()
  await page.waitForURL(/dashboard/, { timeout: 20_000 })
}

export function balanceOf(accountName: string): number {
  const { email } = auditUser()
  return Number(sql(`select a.current_balance from accounts a join auth.users u on u.id = a.user_id where u.email = '${email}' and a.name = '${accountName}'`))
}

/** Waits until the DB shows the expected balance, instead of sleeping a fixed time after a save. */
export async function expectBalance(accountName: string, expected: number, message?: string) {
  await expect.poll(() => balanceOf(accountName), { message, timeout: 15_000 }).toBe(expected)
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Opens the "Importar" sheet on /accounts and waits for it to finish rising, so a
 * click on one of its choices lands where it is shown (audit M10).
 */
export async function openImportChoices(page: Page) {
  await page.getByTestId('accounts-import').click()
  await expect(page.getByTestId('sheet-panel')).toHaveAttribute('data-motion', 'open')
  await expect(page.getByTestId('accounts-import-choices')).toBeVisible()
}

/**
 * Picks the onboarding bank in the app's own selector, by the seeded institution's id (the name is
 * reference data, so it is looked up, never clicked as text).
 */
export async function chooseOnboardingBank(page: Page, name: string) {
  const id = sql(`select id from institutions where name = '${name}'`)
  await page.locator('#institution').click()
  await page.locator(`#institution-listbox-opt-${id}`).click()
  await expect(page.locator('#institution')).toHaveAttribute('data-value', id)
}

/**
 * Waits until the screen has every first answer it asked for. Inicio keeps growing after its rows
 * show: the month, the cards and «Primeros pasos» arrive later and push the list down (about 300 px
 * on desktop), so a tap in that moment lands on the edge of a row and opens nothing (03, CI
 * 2026-12-16 to 21). The shell marks <main> with data-loading while any block still waits; a block
 * that only asks once another answered starts in React's next effects, so it must still be "false"
 * two frames later.
 */
export async function waitForScreen(page: Page) {
  const main = page.locator('#main-content')
  await expect(main).toHaveAttribute('data-loading', 'false')
  await expect
    .poll(() =>
      main.evaluate(
        (el) => new Promise<string | null>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(el.getAttribute('data-loading'))))),
      ),
    )
    .toBe('false')
}

/** Opens a movement's form the way a person does: its row opens the receipt, and «Editar» the form. */
export async function openMovementForm(page: Page, row: Locator) {
  await waitForScreen(page)
  await row.click()
  await expect(page.getByTestId('transaction-detail')).toBeVisible()
  await page.getByTestId('receipt-edit').click()
  await expect(page.locator('#tx-form')).toBeVisible()
}

/** A movement row found by the id of the movement it shows. */
export function moveRowById(scope: Page | Locator, id: string): Locator {
  return scope.locator(`[data-testid="move-row"][data-transaction-id="${id}"]`)
}

/**
 * A movement row found by its own description. The description is test data that the spec wrote,
 * never UI copy, so matching it exactly inside the row's title element is still a lookup by id.
 */
export function moveRow(scope: Page | Locator, description: string | RegExp): Locator {
  const title = typeof description === 'string' ? new RegExp(`^${escapeRegExp(description)}$`) : description
  // The inner locator of `has` is matched from each row, so it must start at the page, not at scope.
  const page = 'page' in scope ? scope.page() : scope
  return scope.getByTestId('move-row').filter({ has: page.getByTestId('move-row-title').filter({ hasText: title }) })
}
