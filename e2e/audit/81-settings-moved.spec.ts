import { test, expect } from '@playwright/test'
import { auditUser, openImportChoices, signIn, sql } from './helpers'

// Plan step 7: Correos del banco, Importar cuentas and the monthly goal leave Ajustes for the place
// where each one is used. Old links still land in the right place. Uses the shared audit user (01).

let userId = ''
let originalGoal = ''
let seededIncomeId = ''

const claims = () => JSON.stringify({ sub: userId, role: 'authenticated' })
// psql also prints what set_config returns: the query's own result is the last line.
const asUser = (query: string) =>
  sql(`select set_config('request.jwt.claims', '${claims()}', true); ${query}`).split('\n').pop()!.trim()

test.describe.serial('Paso 7: cada ajuste donde se usa', () => {
  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    originalGoal = sql(`select coalesce(monthly_savings_goal::text, 'null') from profiles where id = '${userId}'`)
  })

  test.afterAll(() => {
    if (seededIncomeId) asUser(`select public.delete_transaction('${seededIncomeId}')`)
    sql(`update profiles set monthly_savings_goal = ${originalGoal} where id = '${userId}'`)
  })

  test('Ajustes tiene cinco pestañas como máximo', async ({ page }) => {
    await signIn(page)
    await page.goto('/settings')
    const tabs = page.getByRole('tablist').first().getByRole('tab')
    await expect(tabs.first()).toBeVisible()
    expect(await tabs.count()).toBeLessThanOrEqual(5)
    for (const gone of ['Metas', 'Correos del banco', 'Importar cuentas']) {
      await expect(page.getByRole('tab', { name: gone })).toHaveCount(0)
    }
  })

  test('los enlaces viejos de Ajustes llevan al nuevo lugar', async ({ page }) => {
    await signIn(page)
    await page.goto('/settings?tab=emails')
    await expect(page).toHaveURL(/\/transactions\/emails$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Correos del banco' })).toBeVisible()

    await page.goto('/settings?tab=import')
    await expect(page).toHaveURL(/\/accounts\/import-accounts$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Importar cuentas' })).toBeVisible()

    await page.goto('/settings?tab=goals')
    await expect(page).toHaveURL(/\/dashboard#savings-goal$/)
    await expect(page.getByTestId('savings-goal')).toBeInViewport()
  })

  test('Movimientos abre Correos del banco y vuelve', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    const entry = page.getByTestId('bank-emails-entry')
    await expect(entry).toBeVisible()
    await entry.click()
    await expect(page).toHaveURL(/\/transactions\/emails$/)
    await page.getByTestId('bank-emails-back').click()
    await expect(page).toHaveURL(/\/transactions$/)
  })

  test('Cuentas abre Importar cuentas y vuelve', async ({ page }) => {
    await signIn(page)
    await page.goto('/accounts')
    await openImportChoices(page)
    await page.getByTestId('accounts-import-sheet').click()
    await expect(page).toHaveURL(/\/accounts\/import-accounts$/)
    await expect(page.getByRole('button', { name: 'Descargar plantilla (.xlsx)' })).toBeVisible()
    await page.getByTestId('import-accounts-back').click()
    await expect(page).toHaveURL(/\/accounts$/)
  })

  test('Inicio: con 60% de la meta ahorrada, la barra marca 60 y dice cuánto falta', async ({ page }) => {
    // The month's savings as Postgres measures them; seed one income if the month is not positive.
    let saved = Number(asUser(`select coalesce(saved, 0) from public.month_savings()`))
    if (!(saved > 0)) {
      const account = sql(
        `select id from accounts where user_id = '${userId}' and currency = 'DOP' and type in ('checking', 'savings', 'cash') and coalesce(is_active, true) order by created_at limit 1`,
      )
      const today = sql(`select public.today_rd()::text`)
      const payload = JSON.stringify({ type: 'income', account_id: account, amount: 1000 - saved, date: today, description: 'Ingreso QA meta' })
      seededIncomeId = asUser(`select public.save_transaction('${payload}'::jsonb)`)
      saved = Number(asUser(`select coalesce(saved, 0) from public.month_savings()`))
    }
    expect(saved).toBeGreaterThan(0)
    const goal = Math.round((saved / 0.6) * 100) / 100
    sql(`update profiles set monthly_savings_goal = ${goal} where id = '${userId}'`)

    await signIn(page)
    await page.goto('/dashboard')
    const section = page.getByTestId('savings-goal')
    await expect(section).toHaveAttribute('data-state', 'progress')
    await expect(section.getByTestId('savings-goal-bar')).toHaveAttribute('data-pct', '60')
    await expect(section.getByTestId('savings-goal-note')).toBeVisible()
    await expect(section.getByTestId('savings-goal-met')).toHaveCount(0)
  })
})
