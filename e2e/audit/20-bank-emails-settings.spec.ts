import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Ajustes → "Correos del banco" (doc 06 §3.3): the forwarding address, copy it, and a status
// that only claims what arrived. Requires 01 (audit user).

let userId = ''

function setup() {
  const { email } = auditUser()
  userId = sql(`select id from auth.users where email = '${email}'`)
  sql(`delete from inbound_emails where user_id = '${userId}'`)
}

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

  test('veo mi dirección (se crea la primera vez) y la puedo copiar', async ({ page, context }) => {
    const errors = watch(page)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await signIn(page)
    await openTab(page)
    const address = page.getByTestId('ingestion-address')
    await expect(address).toHaveText(/^[a-z0-9]{12}@ybankapp\.com$/)
    const alias = sql(`select alias from ingestion_addresses where user_id = '${userId}'`)
    await expect(address).toHaveText(`${alias}@ybankapp.com`)

    await page.getByRole('button', { name: 'Copiar' }).click()
    await expect(page.getByRole('button', { name: 'Copiada' })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${alias}@ybankapp.com`)
    await snap(page, '97-bank-emails', errors)
  })

  test('sin correos todavía: lo dice, con los pasos de Gmail', async ({ page }) => {
    await signIn(page)
    await openTab(page)
    await expect(page.getByText('Aún no hemos recibido correos.')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Cómo configurarlo en Gmail' })).toBeVisible()
    await expect(page.getByRole('tabpanel').locator('ol > li')).toHaveCount(4)
  })

  test('llegó la confirmación sin enlace: se pide revisarla en Gmail, sin botón', async ({ page }) => {
    arrive('gmail_forwarding_confirmation', 'ignored')
    await signIn(page)
    await openTab(page)
    await expect(page.getByText(/Revisa la confirmación en tu Gmail/)).toBeVisible()
    await expect(page.getByRole('link', { name: /Confirmar en Gmail/ })).toHaveCount(0)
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
    await snap(page, '102-gmail-confirm', errors)
  })

  test('ya llegan correos del banco: cuándo llegó el último', async ({ page }) => {
    arrive(null, 'recorded')
    await signIn(page)
    await openTab(page)
    await expect(page.getByText(/Recibiendo correos\. El último llegó hace/)).toBeVisible()
  })
})
