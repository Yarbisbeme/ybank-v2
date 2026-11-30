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

function arrive(reason: string | null, status: string) {
  const key = `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`
  sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason, subject)
       values ('${userId}', '${key}', 'e2e/${key}.eml', '${status}', ${reason ? `'${reason}'` : 'null'}, 'Prueba')`)
}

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

  test('llegó la confirmación de Gmail: el siguiente paso es confirmarla', async ({ page }) => {
    arrive('gmail_forwarding_confirmation', 'ignored')
    await signIn(page)
    await openTab(page)
    await expect(page.getByText(/Gmail mandó la confirmación de reenvío/)).toBeVisible()
  })

  test('ya llegan correos del banco: cuándo llegó el último', async ({ page }) => {
    arrive(null, 'recorded')
    await signIn(page)
    await openTab(page)
    await expect(page.getByText(/Recibiendo correos\. El último llegó hace/)).toBeVisible()
  })
})
