import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'
import { gmailFilterQuery } from '../../src/features/ingestion/core/banks/catalog'

// Ajustes → "Correos del banco" (doc 06 §3.3): YBank postal pass, live Gmail filter by bank,
// Outlook 3-step & Other 2-step rules with 1-tap domain tiles, real institution logos and honest
// DB arrival state. Requires 01.

let userId = ''

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from inbound_emails where user_id = '${userId}'`)
  dropAccounts()
}

/** Accounts of this spec: one in a bank YBank reads, one in a bank it does not, and cash. */
function addAccounts() {
  sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, color)
       select '${userId}', i.id, v.name, v.type::account_type, 'DOP', 0, 0, '#333333'
       from (values ('Correo QA BHD', 'Banco BHD', 'savings'), ('Correo QA Banesco', 'Banesco', 'savings'),
                    ('Correo QA Efectivo', 'Efectivo / Cartera', 'cash')) v(name, bank, type)
       join institutions i on i.name = v.bank`)
}
const dropAccounts = () => sql(`delete from accounts where user_id = '${userId}' and name like 'Correo QA %'`)

const steps = (page: Page) => page.getByTestId('forwarding-steps-list').locator('li')

function arrive(reason: string | null, status: string, confirmationUrl: string | null = null) {
  const key = `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`
  sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, subject, confirmation_url)
       values ('${userId}', '${key}', 'e2e/${key}.eml', '${status}', ${reason ? `'${reason}'` : 'null'}, 'Prueba',
               ${confirmationUrl ? `'${confirmationUrl}'` : 'null'})`)
}

// A link of the shape Gmail sends (the DB only accepts these hosts, backend #96); fictitious code.
const GMAIL_LINK = 'https://mail-settings.google.com/mail/vf-%5BANGjdJ_e2eFakeCode%5D'

async function openTab(page: Page) {
  await page.goto('/settings')
  await page.getByRole('tab', { name: /Correos/ }).click()
  await expect(page.getByTestId('bank-email-pass')).toBeVisible()
}

async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth)
}

test.describe.serial('Ajustes → Correos del banco', () => {
  test.beforeAll(() => setup())
  test.afterAll(() => dropAccounts())

  test('veo mi dirección (se crea la primera vez) y la puedo copiar', async ({ page, context }) => {
    const errors = watch(page)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await signIn(page)
    await openTab(page)
    const address = page.getByTestId('ingestion-address')
    await expect(address).toHaveText(/^[a-z0-9]{12}@ybankapp\.com$/)
    const alias = sql(`select alias from ingestion_addresses where user_id = '${userId}'`)
    await expect(address).toHaveText(`${alias}@ybankapp.com`)

    await page.getByRole('button', { name: 'Copiar', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Copiada' })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${alias}@ybankapp.com`)
    // "Copiada" says it for a moment, then the button is ready again.
    await expect(page.getByRole('button', { name: 'Copiar', exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await snap(page, '97-bank-emails', errors)
  })

  test('en Gmail armo el filtro tocando bancos y copio el texto resultante', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await signIn(page)
    await openTab(page)

    const filter = page.getByTestId('gmail-filter')
    await expect(filter).toHaveText(gmailFilterQuery())

    // Toggle Qik off -> filter removes qik domains live
    const qikBtn = page.getByTestId('gmail-bank-toggles').locator('[data-bank-id="qik"]')
    await qikBtn.click()
    await expect(qikBtn).toHaveAttribute('aria-pressed', 'false')
    await expect(filter).not.toContainText('qik.do')

    // Restore Qik and copy full filter
    await qikBtn.click()
    await expect(filter).toHaveText(gmailFilterQuery())
    await page.getByRole('button', { name: 'Copiar filtro' }).click()
    await expect(page.getByRole('button', { name: 'Copiado' })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(gmailFilterQuery())
  })

  test('si el navegador no deja copiar, lo dice y no finge "Copiada"', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) } })
    })
    await signIn(page)
    await openTab(page)
    await page.getByRole('button', { name: 'Copiar', exact: true }).click()
    await expect(page.getByTestId('copy-failed')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copiada' })).toHaveCount(0)
  })

  test('mis bancos van primero con filtro rápido, se nombra el que no se lee y el efectivo no sale', async ({ page }) => {
    const errors = watch(page)
    addAccounts()
    await signIn(page)
    await openTab(page)
    const panel = page.getByRole('tabpanel')
    const toggles = page.getByTestId('gmail-bank-toggles').locator('button')
    await expect(toggles.first()).toHaveAttribute('data-bank-id', 'bhd')

    await panel.getByRole('button', { name: /Solo mis bancos/ }).click()
    await expect(page.getByTestId('gmail-filter')).toContainText('bhd.com.do OR bhdleon.com.do')
    await expect(page.getByTestId('gmail-filter')).not.toContainText('apap.com.do')
    await expect(page.getByTestId('gmail-filter')).not.toContainText('scotiabank.com')
    await panel.getByRole('button', { name: /^Todos/ }).click()
    await expect(page.getByTestId('gmail-filter')).toHaveText(gmailFilterQuery())

    // Only the bank YBank cannot read is named; the cash account is not a bank.
    await expect(panel.getByTestId('banks-not-read')).toHaveAttribute('data-banks', 'Banesco')
    await snap(page, '103-bank-emails-banks', errors)
    dropAccounts()
  })

  test('en Outlook y Otro correo muestra pasos propios sin confirmación de Gmail y copia dominios al toque', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    addAccounts()
    await signIn(page)
    await openTab(page)

    const tabs = page.getByTestId('email-provider-tabs')
    await tabs.getByRole('radio', { name: 'Outlook' }).click()
    await expect(page.getByRole('heading', { name: 'Pasos en Outlook' })).toBeVisible()
    await expect(steps(page)).toHaveCount(3)
    await expect(page.getByTestId('gmail-confirm-link')).toHaveCount(0)
    await expect(page.getByTestId('bank-email-status')).not.toHaveAttribute('data-state', 'gmail_confirmation')

    const domainList = page.getByTestId('bank-domains-list')
    const ownDomainCount = await domainList.locator('button').count()
    expect(ownDomainCount).toBeGreaterThanOrEqual(2)
    await domainList.locator('[data-domain="bhd.com.do"]').click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('bhd.com.do')
    const copiedCount = page.getByTestId('domains-copied-count')
    await expect(copiedCount).toHaveAttribute('data-copied', '1')
    await expect(copiedCount).toHaveAttribute('data-total', String(ownDomainCount))

    await page.getByRole('button', { name: 'Reiniciar' }).click()
    await expect(copiedCount).toHaveCount(0)

    await page.getByRole('button', { name: /Otros bancos que lee YBank/ }).click()
    await expect(domainList.locator('[data-domain="apap.com.do"]')).toBeVisible()

    await tabs.getByRole('radio', { name: 'Otro correo' }).click()
    await expect(page.getByRole('heading', { name: 'Pasos en tu correo' })).toBeVisible()
    await expect(steps(page)).toHaveCount(2)
    dropAccounts()
  })

  test('en el teléfono se dice que se configura desde una computadora; en escritorio no', async ({ page }) => {
    const errors = watch(page)
    await signIn(page)
    await openTab(page)
    const gmailPhone = page.locator('[data-testid="forwarding-phone-note"][data-provider="gmail"]')
    await expect(gmailPhone).toBeHidden()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(gmailPhone).toBeVisible()
    await expectNoHorizontalOverflow(page)

    await page.getByTestId('email-provider-tabs').getByRole('radio', { name: 'Outlook' }).click()
    await expect(page.locator('[data-testid="forwarding-phone-note"][data-provider="outlook"]')).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await snap(page, '103b-bank-emails-outlook-mobile', errors)
  })

  test('si no se puede comprobar el estado, lo dice y deja reintentar', async ({ page }) => {
    let fail = true
    await page.route('**/rest/v1/inbound_emails?*', (route) =>
      fail && route.request().method() === 'GET' ? route.fulfill({ status: 500, body: '{}' }) : route.fallback(),
    )
    await signIn(page)
    await openTab(page)
    const status = page.getByTestId('bank-email-status')
    await expect(status).toHaveAttribute('data-state', 'error', { timeout: 20_000 })
    fail = false
    await page.getByRole('tabpanel').getByRole('button', { name: 'Reintentar' }).click()
    await expect(status).toHaveAttribute('data-state', 'waiting')
  })

  test('sin correos todavía: lo dice, con los pasos de Gmail', async ({ page }) => {
    await signIn(page)
    await openTab(page)
    await expect(page.getByTestId('bank-email-status')).toHaveAttribute('data-state', 'waiting')
    await expect(page.getByRole('heading', { name: 'Pasos en Gmail' })).toBeVisible()
    await expect(steps(page)).toHaveCount(4)
    await expect(steps(page).nth(0)).toHaveAttribute('aria-current', 'step')
    await expect(page.getByRole('img', { name: 'Hecho' })).toHaveCount(0)
  })

  test('llegó la confirmación sin enlace: se pide en Gmail y desaparece al cambiar a Outlook', async ({ page }) => {
    arrive('gmail_forwarding_confirmation', 'ignored')
    await signIn(page)
    await openTab(page)
    await expect(page.getByTestId('bank-email-status')).toHaveAttribute('data-state', 'gmail_confirmation')
    await expect(page.getByTestId('gmail-check-manually')).toBeVisible()
    await expect(page.getByRole('link', { name: /Confirmar en Gmail/ })).toHaveCount(0)
    await expect(steps(page).nth(1)).toHaveAttribute('aria-current', 'step')
    await expect(steps(page).nth(0).getByRole('img', { name: 'Hecho' })).toBeVisible()

    // Q7: Switching to Outlook hides all Gmail confirmation state/instructions
    await page.getByTestId('email-provider-tabs').getByRole('radio', { name: 'Outlook' }).click()
    await expect(page.getByTestId('gmail-check-manually')).toHaveCount(0)
    await expect(page.getByTestId('bank-email-status')).not.toHaveAttribute('data-state', 'gmail_confirmation')
    await expect(steps(page)).toHaveCount(3)
  })

  test('llegó la confirmación con su enlace: botón "Confirmar en Gmail" en una pestaña nueva', async ({ page }) => {
    const errors = watch(page)
    arrive('gmail_forwarding_confirmation', 'ignored', GMAIL_LINK)
    await signIn(page)
    await openTab(page)
    const link = page.getByTestId('bank-email-pass').getByRole('link', { name: /Confirmar en Gmail/ })
    await expect(link).toHaveAttribute('href', GMAIL_LINK)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    await snap(page, '102-gmail-confirm', errors)
  })

  test('ya llegan correos del banco: insignia lime, pasos plegados y tema oscuro', async ({ page }) => {
    const errors = watch(page)
    arrive(null, 'recorded')
    await signIn(page)
    await openTab(page)
    const pass = page.getByTestId('bank-email-pass')
    await expect(pass.getByTestId('bank-email-status')).toHaveAttribute('data-state', 'receiving')
    await expect(pass.getByTestId('bank-email-last-received')).toBeVisible()

    // Collapsed by default once connected
    await expect(page.getByTestId('receiving-collapsed-row')).toBeVisible()
    await expect(page.getByTestId('forwarding-steps-list')).toHaveCount(0)

    await page.getByRole('button', { name: 'Ver pasos de configuración' }).click()
    await expect(page.getByTestId('forwarding-steps-list')).toBeVisible()
    await expect(page.getByRole('img', { name: 'Hecho' })).toHaveCount(4)
    await expect(page.locator('[aria-current="step"]')).toHaveCount(0)
    await snap(page, '104-bank-emails-receiving-light', errors)

    // Verify real persisted dark mode capture of connected pass + bank logos
    sql(`update profiles set theme_preference = 'dark' where id = '${userId}'`)
    await page.reload()
    await page.getByRole('tab', { name: /Correos/ }).click()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.getByRole('button', { name: 'Ver pasos de configuración' }).click()
    await expect(page.getByTestId('forwarding-steps-list')).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await snap(page, '104b-bank-emails-receiving-dark', errors)
    sql(`update profiles set theme_preference = 'light' where id = '${userId}'`)
  })
})
