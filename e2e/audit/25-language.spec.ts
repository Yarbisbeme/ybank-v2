import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, sql } from './helpers'

// i18n phase 1 (owner's decisions, 2026-11-30): the app speaks the language saved in the profile;
// changing it in Ajustes re-renders in place, survives a reload and follows the person to another
// browser. Dates follow the language; money keeps its format. Requires 01.

let userId = ''
const language = () => sql(`select language from profiles where id = '${userId}'`)
const sidebar = (page: Page) => page.locator('aside').filter({ visible: true }).first()

test.describe.serial('Idioma de la app', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    sql(`update profiles set language = 'es' where id = '${userId}'`)
  })

  test.afterAll(() => {
    sql(`update profiles set language = 'es' where id = '${userId}'`)
  })

  test('en español por defecto', async ({ page }) => {
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'es')
    await expect(sidebar(page).getByRole('link', { name: 'Movimientos' })).toBeVisible()
    await expect(page.getByText(/^Hola, /)).toBeVisible()
  })

  test('elijo English en Ajustes: la app cambia al instante y se guarda en el perfil', async ({ page }) => {
    await signIn(page)
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Perfil' }).click()
    await page.getByRole('radiogroup', { name: 'Seleccionar idioma' }).getByRole('radio', { name: 'English' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(sidebar(page).getByRole('link', { name: 'Transactions' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Profile' })).toBeVisible()
    await expect.poll(language).toBe('en')
  })

  test('al recargar sigue en inglés; la fecha en inglés y el dinero igual', async ({ page }) => {
    await signIn(page)
    // Let the one-time switch to the profile's language (its own reload) finish first.
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByText(/^Hi, /)).toBeVisible()
    await expect(page.getByText(/(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)/).first()).toBeVisible()
    await expect(page.getByText(/DOP [\d,]+\.\d{2}/).first()).toBeVisible()
  })

  test('Inicio en inglés: total, crédito, actividad y el mes en inglés', async ({ page }) => {
    await signIn(page)
    await expect(page.getByText(/^(Your total|Net balance)$/)).toBeVisible()
    // Desktop: the credit column and "How <month> is going" (phones keep the quiet row, see 53).
    await expect(page.getByRole('heading', { name: 'Credit', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Recent activity' })).toBeVisible()
    const month = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'America/Santo_Domingo' }).format(new Date())
    await expect(page.getByRole('heading', { name: `How ${month} is going` })).toBeVisible()
    // Nothing of Inicio left in Spanish.
    await expect(page.getByText(/Tienes en total|Salud financiera|Crédito|Actividad reciente|En qué se fue|Cómo va/)).toHaveCount(0)
  })

  test('Cuentas en inglés: tarjetas, resumen del mes y nada en español', async ({ page }) => {
    await signIn(page)
    // A fresh browser switches to the profile's language once (a reload); then navigate.
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.goto('/accounts')
    await expect(page.getByRole('heading', { name: 'Your cards' }).filter({ visible: true }).first()).toBeVisible()
    const month = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'America/Santo_Domingo' }).format(new Date())
    // The month in English names the panel, whichever kind of account comes first (ledger or card).
    await expect(page.getByTestId('account-panel').filter({ visible: true }).first()).toContainText(month, { ignoreCase: false })
    await expect(
      page.getByText(/Tus tarjetas|Tu saldo|Sin movimientos todavía|Consumos de|Próximo pago/),
    ).toHaveCount(0)
    await expect(page.getByTestId('account-panel').filter({ visible: true }).first()).not.toContainText(/Ingresos|Gastos|Traspasos/)
  })

  test('editor de cuentas en inglés: pestañas, campos y acabados', async ({ page }) => {
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    // "Nómina" (savings) comes from 01; the cards are created by later specs.
    const accountId = sql(`select id from accounts where user_id = '${userId}' and name = 'Nómina'`)
    await page.goto(`/accounts?accountId=${accountId}`)
    await page.getByRole('button', { name: 'Open account Nómina' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit account' })
    await expect(editor).toBeVisible()
    await expect(editor.getByRole('tab', { name: 'Details' })).toBeVisible()
    await expect(editor.getByLabel('Card name')).toBeVisible()
    await expect(editor.getByLabel('Current balance')).toBeVisible()
    await expect(editor.getByText('Include in capital')).toBeVisible()
    await expect(editor.getByRole('button', { name: 'Save changes' })).toBeVisible()
    await editor.getByTestId('editor-tab-acabado').click()
    // The status depends on what this person earned and on the finish 06 left on "Nómina": check
    // that each finish says something, and below that none of it is in Spanish.
    for (const finish of ['mate', 'metal', 'holo']) {
      await expect(editor.getByTestId(`finish-status-${finish}`)).not.toBeEmpty()
    }
    await expect(
      editor.getByText(/Nombre de la tarjeta|Guardar cambios|Día de corte|Acabado|Vista previa|Ganado|Disponible|Ya lo tiene|Completa Primeros|Fija tu meta|Cumple tu meta/),
    ).toHaveCount(0)
  })

  test('Movimientos en inglés: filtros, calendario y lista', async ({ page }) => {
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.goto('/transactions')
    const list = page.getByRole('region', { name: 'Transaction list' })
    await expect(list).toBeVisible()
    await list.getByRole('button', { name: /^Filters/ }).click()
    await expect(list.getByRole('radiogroup', { name: 'Filter by transaction type' }).getByRole('radio', { name: 'Income' })).toBeVisible()
    await list.getByRole('button', { name: 'Filter by date range' }).click()
    await expect(page.getByRole('dialog', { name: 'Date picker' }).getByRole('button', { name: 'This month' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByText(/Filtros|Rango de fechas|Ingresos|Este mes|Aún no hay movimientos|Página/)).toHaveCount(0)
  })

  test('formulario de movimiento en inglés: tipos, campos, desglose y botones', async ({ page }) => {
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.getByRole('button', { name: 'Add transaction' }).filter({ visible: true }).first().click()
    const form = page.getByRole('dialog', { name: 'New transaction' })
    await expect(form).toBeVisible()
    await expect(form.getByRole('radiogroup', { name: 'Transaction type' }).getByRole('radio', { name: 'Money out' })).toBeVisible()
    await expect(form.getByRole('combobox', { name: 'Account', exact: true })).toBeVisible()
    await form.getByRole('button', { name: 'Split receipt' }).click()
    await expect(form.getByText('Receipt breakdown')).toBeVisible()
    await expect(form.getByRole('button', { name: 'Add item' })).toBeVisible()
    await expect(form.getByLabel('Item name').first()).toBeVisible()
    await expect(form.getByText(/Salida|Monto|Desglosar|Añadir ítem|Registrar movimiento|Etiquetas|Fecha/)).toHaveCount(0)
    await form.getByRole('button', { name: 'Close' }).first().click()
    await expect(form).toBeHidden()
  })

  test('en otro navegador (sin cookie) arranca en el idioma del perfil', async ({ browser }) => {
    const context = await browser.newContext({ locale: 'es-DO' })
    const page = await context.newPage()
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(sidebar(page).getByRole('link', { name: 'Transactions' })).toBeVisible()
    await context.close()
  })

  test('vuelvo a Español: todo vuelve', async ({ page }) => {
    await signIn(page)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.goto('/settings')
    await page.getByRole('tab', { name: 'Profile' }).click()
    await page.getByRole('radiogroup', { name: 'Choose language' }).getByRole('radio', { name: 'Español' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'es')
    await expect.poll(language).toBe('es')
  })
})
