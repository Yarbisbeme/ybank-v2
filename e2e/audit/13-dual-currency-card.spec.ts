import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Requires 01 (audit user). Dual-currency card (docs/arquitectura/09, T1): two existing cards are
// linked (a peso card and its dollar side). The peso side is edited with what the bank shows
// (available), which must keep the dollar debt; the dollar side shares the limit, so the form does
// not ask it for one.

async function openEditor(page: Page, accountId: string, name: string) {
  await page.goto(`/accounts?accountId=${accountId}`)
  await page.getByRole('button', { name: `Abrir cuenta ${name}` }).first().click()
  const dialog = page.getByRole('dialog', { name: /editar cuenta/i })
  await expect(dialog).toBeVisible()
  return dialog
}

test('dual-currency card: one shared limit, edits keep the other currency', async ({ page }) => {
  const errors = watch(page)
  const { email } = auditUser()
  const userId = sql(`select id from auth.users where email = '${email}'`)
  const bank = `(select id from institutions where name = 'Banco Popular')`
  const dop = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
    values ('${userId}', ${bank}, 'Bimoneda RD', 'credit_card', 'DOP', 20000, -3000, -3000) returning id`).split('\n')[0] // psql also prints "INSERT 0 1"
  const usd = sql(`insert into accounts (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance)
    values ('${userId}', ${bank}, 'Bimoneda US', 'credit_card', 'USD', 500, -10, -10) returning id`).split('\n')[0]
  sql(`update accounts set linked_card_id = '${dop}' where id = '${usd}'`)
  expect(sql(`select coalesce(credit_limit::text, 'none') from accounts where id = '${usd}'`), 'linking drops the USD side limit').toBe('none')

  await signIn(page)

  // Peso side: the bank shows RD$ 16,000 available. The USD debt (10) must stay as it is.
  const editor = await openEditor(page, dop, 'Bimoneda RD')
  await editor.locator('#acc-available').fill('16000')
  await editor.getByRole('button', { name: /guardar cambios/i }).click()
  await expect.poll(() => sql(`select current_balance from accounts where id = '${dop}'`)).not.toBe('-3000')
  expect(sql(`select current_balance from accounts where id = '${usd}'`), 'USD debt kept').toBe('-10')
  // available = limit - debt_dop - 10 x rate  =>  debt_dop = 4000 - 10 x rate (rate ~ 50..80)
  const dopBalance = Number(sql(`select current_balance from accounts where id = '${dop}'`))
  expect(dopBalance).toBeGreaterThan(-4000 + 10 * 50)
  expect(dopBalance).toBeLessThan(-4000 + 10 * 80)
  expect(sql(`select count(*) from public.account_balance_check() where account_id in ('${dop}', '${usd}') and abs(difference) > 0.005`)).toBe('0')
  await snap(page, '60-dual-card-edit', errors)

  // The dollar side is not a card of its own (T4a): a link to it opens the peso card, whose
  // editor kept the dollar debt above. Editing the dollar debt comes with the unified editor (T4d).
  await page.goto(`/accounts?accountId=${usd}`)
  await page.waitForURL(new RegExp(`accountId=${dop}`))
  await expect(page.getByRole('button', { name: 'Abrir cuenta Bimoneda US' })).toHaveCount(0)
  expect(sql(`select current_balance || ' ' || coalesce(credit_limit::text, 'none') from accounts where id = '${usd}'`)).toBe('-10 none')
})
