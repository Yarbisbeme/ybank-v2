import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// "Ver correo" (doc 06 §3.3, backend #138). Owner-approved scenarios:
//
// Pantalla: Buzón → recibo o aviso → "Ver correo"
// Regla: ver el original para confiar, sin exponer nada sensible
//   Escenario: correo con texto → remitente, asunto, fecha y el texto tal cual, como texto (nunca HTML)
//              Escape cierra solo el correo (el Buzón sigue abierto) y el foco vuelve al enlace
//   Escenario: aviso de seguridad → "El texto de este correo no está disponible" (su texto nunca sale)
//   Escenario: correo viejo sin texto → lo mismo
//   Ver el correo no confirma ni descarta nada
// Requires 01. All emails are fictitious.

let userId = ''
const ids: Record<string, string> = {}
const RECEIPT_TEXT = 'Estimado cliente:\nConsumo aprobado por DOP 1,250.00 en SUPERMERCADO QA.\n<b>Gracias</b>'
const SECRET = 'Tu clave temporal es 482913'

function seed(key: string, cols: { status: string; reason_code?: string; subject: string; body: string | null; event?: object }) {
  const dedupe = `e2e-view-${key}-${Date.now()}`
  ids[key] = sql(`insert into inbound_emails (user_id, dedupe_key, storage_path, status, reason_code, subject, from_address, body_text, event, received_at)
    values ('${userId}', '${dedupe}', 'e2e/${dedupe}.eml', '${cols.status}', ${cols.reason_code ? `'${cols.reason_code}'` : 'null'},
            '${cols.subject}', 'notificaciones@banco.example', ${cols.body === null ? 'null' : `'${cols.body}'`},
            ${cols.event ? `'${JSON.stringify(cols.event)}'::jsonb` : 'null'}, now() - interval '10 minutes')
    returning id`).split('\n')[0]
}

const inbox = (page: Page) => page.getByRole('dialog', { name: 'Buzón' })
const emailSheet = (page: Page) => page.getByRole('dialog', { name: 'Correo del banco' })
const item = (page: Page, key: string) => inbox(page).locator(`[data-review-id="${ids[key]}"]`)

async function openInbox(page: Page) {
  await signIn(page)
  await page.goto('/transactions')
  await page.getByRole('button', { name: /^Abrir buzón, / }).click()
  await expect(inbox(page)).toBeVisible()
}

test.describe.serial('Buzón → Ver correo', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`delete from inbound_emails where user_id = '${userId}'`)
    const today = sql(`select public.today_rd()::text`)
    seed('receipt', {
      status: 'needs_review',
      subject: 'Consumo aprobado QA',
      body: RECEIPT_TEXT,
      event: { eventType: 'purchase', bankId: 'popular', amount: '1250.00', currency: 'DOP', occurredOn: today, merchant: 'SUPERMERCADO QA' },
    })
    seed('security', { status: 'needs_review', reason_code: 'security_notice', subject: 'Aviso de seguridad QA', body: SECRET })
    seed('old', { status: 'unknown_template', subject: 'Correo viejo QA', body: null })
  })

  test.afterAll(() => {
    sql(`delete from inbound_emails where user_id = '${userId}'`)
  })

  test('en un recibo: remitente, asunto y el texto tal cual; Escape cierra solo el correo', async ({ page }) => {
    const errors = watch(page)
    await openInbox(page)
    const link = item(page, 'receipt').getByRole('button', { name: 'Ver correo' })
    await link.click()

    const sheet = emailSheet(page)
    await expect(sheet).toBeVisible()
    await expect(sheet.getByText('notificaciones@banco.example')).toBeVisible()
    await expect(sheet.getByText('Consumo aprobado QA')).toBeVisible()
    // Shown as text: the tag is visible as characters and nothing is rendered bold.
    await expect(sheet.getByTestId('inbound-email-text')).toHaveText(RECEIPT_TEXT)
    await expect(sheet.locator('b')).toHaveCount(0)
    await snap(page, '37-view-email', errors)

    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(inbox(page)).toBeVisible()
    await expect(link).toBeFocused()

    expect(sql(`select status from inbound_emails where id = '${ids.receipt}'`), 'viewing changes nothing').toBe('needs_review')
    expect(errors).toEqual([])
  })

  test('un aviso de seguridad nunca muestra su texto', async ({ page }) => {
    await openInbox(page)
    await item(page, 'security').getByRole('button', { name: 'Ver correo' }).click()
    const sheet = emailSheet(page)
    await expect(sheet.getByText('El texto de este correo no está disponible')).toBeVisible()
    await expect(sheet.getByText('Aviso de seguridad QA')).toBeVisible()
    await expect(page.getByText(/482913/)).toHaveCount(0)
  })

  test('un correo viejo sin texto lo dice', async ({ page }) => {
    await openInbox(page)
    await item(page, 'old').getByRole('button', { name: 'Ver correo' }).click()
    await expect(emailSheet(page).getByText('El texto de este correo no está disponible')).toBeVisible()
  })
})
