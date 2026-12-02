import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// "Ver correo" (doc 06 §3.3, backend #138), polished after the art-direction exam (2026-12-01).
//
// Pantalla: Buzón → recibo o aviso → correo
// Regla: ver el original para confiar, sin exponer nada sensible y sin otra capa
//   Escenario: recibo → "Ver correo" (en tinta) abre el correo dentro del Buzón: asunto de título,
//              remitente y hora, el texto tal cual (nunca HTML); Escape o "← Buzón" vuelven a la lista
//   Escenario: aviso → se abre tocando su título (sin una línea "Ver correo" extra)
//   Escenario: aviso de seguridad → "El texto de este correo no está disponible" (su texto nunca sale)
//   Escenario: correo viejo sin texto → lo mismo
//   Escenario (D): un aviso que llegó de noche lleva la fecha de RD, no la del día siguiente en UTC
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
// The email opens inside the Buzón (one layer), as an article.
const emailView = (page: Page) => inbox(page).getByRole('article', { name: 'Correo del banco' })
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
    // D: arrived at 10:30 p. m. today in RD, which is already tomorrow in UTC.
    seed('late', { status: 'unknown_template', subject: 'Correo de noche QA', body: null })
    sql(`update inbound_emails set received_at = (public.today_rd() + time '22:30') at time zone 'America/Santo_Domingo' where id = '${ids.late}'`)
  })

  test.afterAll(() => {
    sql(`delete from inbound_emails where user_id = '${userId}'`)
  })

  test('en un recibo: el correo se abre dentro del Buzón, tal cual; Escape vuelve a la lista', async ({ page }) => {
    const errors = watch(page)
    await openInbox(page)
    const link = item(page, 'receipt').getByRole('button', { name: 'Ver correo' })
    await link.click()

    const view = emailView(page)
    await expect(view).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect(view.getByRole('heading', { name: 'Consumo aprobado QA' })).toBeVisible()
    await expect(view.getByText('notificaciones@banco.example')).toBeVisible()
    // Shown as text: the tag is visible as characters and nothing is rendered bold.
    await expect(view.getByTestId('inbound-email-text')).toHaveText(RECEIPT_TEXT)
    await expect(view.locator('b')).toHaveCount(0)
    await snap(page, '37-view-email', errors)

    await page.keyboard.press('Escape')
    await expect(view).toHaveCount(0)
    await expect(inbox(page)).toBeVisible()
    await expect(link).toBeVisible()
    await expect(link).toBeFocused()

    expect(sql(`select status from inbound_emails where id = '${ids.receipt}'`), 'viewing changes nothing').toBe('needs_review')
    expect(errors).toEqual([])
  })

  test('"← Buzón" también vuelve a la lista', async ({ page }) => {
    await openInbox(page)
    await item(page, 'receipt').getByRole('button', { name: 'Ver correo' }).click()
    await inbox(page).getByRole('button', { name: 'Buzón', exact: true }).click()
    await expect(emailView(page)).toHaveCount(0)
    await expect(item(page, 'receipt')).toBeVisible()
  })

  test('un aviso se abre tocando su título, sin un "Ver correo" extra; uno de seguridad nunca muestra su texto', async ({ page }) => {
    await openInbox(page)
    const notice = item(page, 'security')
    await expect(notice.getByRole('button', { name: 'Ver correo' })).toHaveCount(0)
    await notice.getByRole('button', { name: /Ver el correo: Aviso de seguridad QA/ }).click()
    const view = emailView(page)
    await expect(view.getByText('El texto de este correo no está disponible')).toBeVisible()
    await expect(view.getByRole('heading', { name: 'Aviso de seguridad QA' })).toBeVisible()
    await expect(page.getByText(/482913/)).toHaveCount(0)
  })

  test('un correo viejo sin texto lo dice', async ({ page }) => {
    await openInbox(page)
    await item(page, 'old').getByRole('button', { name: /Ver el correo: Correo viejo QA/ }).click()
    await expect(emailView(page).getByText('El texto de este correo no está disponible')).toBeVisible()
  })

  test('un aviso que llegó de noche lleva la fecha de RD, no la del día siguiente en UTC', async ({ page }) => {
    const today = sql(`select public.today_rd()::text`)
    const tomorrow = sql(`select (public.today_rd() + 1)::text`)
    const short = (iso: string) =>
      new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'short', timeZone: 'UTC' })
        .format(new Date(`${iso}T12:00:00Z`))
        .replace('.', '')
    await openInbox(page)
    const late = item(page, 'late')
    await expect(late).toContainText(short(today))
    await expect(late).not.toContainText(short(tomorrow))
  })
})
