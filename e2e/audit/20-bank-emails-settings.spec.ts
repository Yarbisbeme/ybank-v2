import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'
import { gmailFilterQuery } from '../../src/features/ingestion/core/banks/catalog'

// Ajustes → "Correos del banco" (doc 06 §3.3): set Gmail up step by step, each step with what it
// needs (the address, Gmail's confirmation, the filter and the banks it covers), and a status that
// only claims what arrived. Steps and banks approved by the owner on 2026-12-02. Requires 01.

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

const steps = (page: Page) => page.getByRole('tabpanel').locator('ol > li')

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
  await page.getByRole('tab', { name: 'Correos del banco' }).click()
  await expect(page.getByRole('tabpanel')).toBeVisible()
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
    // "Copiada" says it for a moment, then the button is ready again (it used to stay forever).
    await expect(page.getByRole('button', { name: 'Copiar', exact: true })).toBeVisible()
    await snap(page, '97-bank-emails', errors)
  })

  test('copio el filtro de Gmail: los remitentes de todos los bancos que se leen', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await signIn(page)
    await openTab(page)
    await expect(page.getByTestId('gmail-filter')).toHaveText(gmailFilterQuery())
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
    await expect(page.getByText('No se pudo copiar. Selecciona el texto y cópialo a mano.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copiada' })).toHaveCount(0)
  })

  test('mis bancos van resaltados y se nombra el que todavía no se lee; el efectivo no es un banco', async ({ page }) => {
    const errors = watch(page)
    addAccounts()
    await signIn(page)
    await openTab(page)
    const panel = page.getByRole('tabpanel')
    await expect(panel.getByText(/^YBank lee los correos de APAP, Banreservas, BHD/)).toBeVisible()
    await expect(panel.locator('strong', { hasText: /^BHD$/ })).toBeVisible()
    await expect(panel.locator('strong', { hasText: /^APAP$/ })).toHaveCount(0)
    await expect(panel.getByText('Los correos de Banesco todavía no se leen.')).toBeVisible()
    await expect(panel.getByText(/Efectivo/)).toHaveCount(0)
    await snap(page, '103-bank-emails-banks', errors)
    dropAccounts()
  })

  test('en el teléfono se dice que se configura desde una computadora; en escritorio no', async ({ page }) => {
    await signIn(page)
    await openTab(page)
    const phone = page.getByText(/la app de Gmail no permite el reenvío automático/)
    await expect(phone).toBeHidden()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(phone).toBeVisible()
  })

  test('si no se puede comprobar el estado, lo dice y deja reintentar', async ({ page }) => {
    let fail = true
    await page.route('**/rest/v1/inbound_emails?*', (route) =>
      fail && route.request().method() === 'GET' ? route.fulfill({ status: 500, body: '{}' }) : route.fallback(),
    )
    await signIn(page)
    await openTab(page)
    await expect(page.getByText('No pudimos comprobar si llegan tus correos.')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('Aún no hemos recibido correos.')).toHaveCount(0)
    fail = false
    await page.getByRole('tabpanel').getByRole('button', { name: 'Reintentar' }).click()
    await expect(page.getByText('Aún no hemos recibido correos.')).toBeVisible()
  })

  test('sin correos todavía: lo dice, con los pasos de Gmail', async ({ page }) => {
    await signIn(page)
    await openTab(page)
    await expect(page.getByText('Aún no hemos recibido correos.')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Cómo configurarlo en Gmail' })).toBeVisible()
    await expect(steps(page)).toHaveCount(4)
    await expect(steps(page).nth(0)).toHaveAttribute('aria-current', 'step')
    await expect(page.getByRole('img', { name: 'Hecho' })).toHaveCount(0)
  })

  test('llegó la confirmación sin enlace: se pide revisarla en Gmail, sin botón', async ({ page }) => {
    arrive('gmail_forwarding_confirmation', 'ignored')
    await signIn(page)
    await openTab(page)
    await expect(page.getByText(/Revisa la confirmación en tu Gmail/)).toBeVisible()
    await expect(page.getByRole('link', { name: /Confirmar en Gmail/ })).toHaveCount(0)
    // The address proved itself; confirming is the step now.
    await expect(steps(page).nth(1)).toHaveAttribute('aria-current', 'step')
    await expect(steps(page).nth(0).getByRole('img', { name: 'Hecho' })).toBeVisible()
  })

  test('llegó la confirmación con su enlace: botón "Confirmar en Gmail" en una pestaña nueva', async ({ page }) => {
    const errors = watch(page)
    arrive('gmail_forwarding_confirmation', 'ignored', GMAIL_LINK)
    await signIn(page)
    await openTab(page)
    const link = page.getByRole('link', { name: /Confirmar en Gmail/ })
    await expect(link).toHaveAttribute('href', GMAIL_LINK)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(steps(page).nth(1).getByRole('link', { name: /Confirmar en Gmail/ })).toBeVisible()
    await snap(page, '102-gmail-confirm', errors)
  })

  test('ya llegan correos del banco: cuándo llegó el último', async ({ page }) => {
    arrive(null, 'recorded')
    await signIn(page)
    await openTab(page)
    await expect(page.getByText(/Recibiendo correos\. El último llegó hace/)).toBeVisible()
    await expect(page.getByRole('img', { name: 'Hecho' })).toHaveCount(4)
    await expect(page.locator('[aria-current="step"]')).toHaveCount(0)
  })
})
