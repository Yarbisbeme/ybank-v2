import { expect, test } from '@playwright/test'
import { auditUser, signIn, sql, watch } from './helpers'

// «Esta semana viene» on a 390 px phone (owner's capture of 2026-12-21): the title and «Ver los
// programados» share one line without wrapping, the note goes under both, and a long name reads
// on up to two lines instead of being cut. Uses the audit user from 01 and a rule of its own,
// written straight to the database. UI found by data-testid only.

const NAME = 'Aporte mensual a la iglesia de la comunidad'

const me = () => `(select id from auth.users where email = '${auditUser().email}')`
const todayDr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date())

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

// Like 87: start from no rules, so only this one shows.
const clearRules = () => sql(`delete from scheduled_transactions where user_id = ${me()}`)

test.beforeAll(() => {
  clearRules()
  const tomorrow = addDays(todayDr(), 1)
  sql(`insert into scheduled_transactions
      (user_id, client_id, type, account_id, amount, description, mode, frequency, weekdays,
       starts_on, generate_from)
    select ${me()}, gen_random_uuid(), 'expense',
      (select id from accounts where user_id = ${me()} order by created_at, id limit 1),
      700, '${NAME}', 'ask', 'daily', array[1,2,3,4,5,6,7]::smallint[],
      '${tomorrow}', '${tomorrow}'
    returning id`)
})

test.afterAll(() => {
  clearRules()
})

test('en el teléfono la cabecera no se parte y el nombre se lee entero', async ({ page }) => {
  const errors = watch(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await page.goto('/transactions')
  const block = page.getByTestId('upcoming-block')
  await expect(block).toBeVisible()

  const title = block.getByTestId('upcoming-title')
  const link = block.getByTestId('upcoming-see-all')
  await expect(link).toHaveCSS('white-space', 'nowrap')
  const [t, l] = await Promise.all([title.boundingBox(), link.boundingBox()])
  // Same line: the link sits level with the title, to its right.
  expect(Math.abs(t!.y + t!.height / 2 - (l!.y + l!.height / 2))).toBeLessThan(8)
  expect(l!.x).toBeGreaterThan(t!.x + t!.width)

  const name = block.getByTestId('upcoming-row').first().getByTestId('upcoming-name')
  await expect(name).toHaveText(NAME)
  // Nothing hidden: the name fits its (up to two) lines.
  expect(await name.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})
