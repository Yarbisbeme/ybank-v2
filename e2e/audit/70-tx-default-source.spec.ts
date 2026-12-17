import { test, expect, type Page } from '@playwright/test'
import { auditUser, signIn, snap, sql, watch } from './helpers'

// Movement form, origin by default (owner 2026-12-09; escenarios tareas-ui-2026-12-09, tarea 3):
//
//   Escenario: hay una tarjeta en foco (al frente en Inicio, o la cuenta abierta en Cuentas) → «Cuenta» la trae
//   Escenario: no hay tarjeta en foco (Movimientos) → mi cuenta principal
//   Escenario: no hay ninguna de las dos → vacío, la elijo yo
//   Escenario: abro el formulario antes de que llegue mi cuenta principal (dispositivo nuevo, o la copia
//              guardada de otra versión se tiró) → «Cuenta» la toma al llegar, si no elegí otra
//
// Requires 01 (the audit user and its accounts). UI found by data-testid / id; the account is read
// from the selector's value (an id), never from its text.

test.use({ viewport: { width: 1440, height: 1000 } })

const primaryId = () =>
  sql(`select p.primary_account_id from profiles p join auth.users u on u.id = p.id where u.email = '${auditUser().email}'`)

const me = () => `(select id from auth.users where email = '${auditUser().email}')`

/** Sets the main account, or clears it with ''; restores what was read before, null included. */
const setPrimary = (id: string) =>
  sql(`update profiles set primary_account_id = ${id ? `'${id}'` : 'null'} where id = ${me()}`)

const stack = (page: Page) => page.getByTestId('card-stack').first()

/** Brings another card to the front and returns its account id. */
async function nextCard(page: Page): Promise<string> {
  const before = await stack(page).getAttribute('data-active-account')
  // Cuentas shows arrows (the next one is off on the last card); Inicio shows one dot per card.
  const next = stack(page).getByTestId('card-stack-next')
  if (await next.count()) {
    if (await next.isEnabled()) await next.click()
    else await stack(page).getByTestId('card-stack-previous').click()
  } else {
    await stack(page).locator(`[data-testid="card-stack-dot"][data-in-window="true"]:not([data-account-id="${before}"])`).first().click()
  }
  await expect(stack(page)).not.toHaveAttribute('data-active-account', before ?? '')
  return (await stack(page).getAttribute('data-active-account'))!
}

async function sourceOfNewMovement(page: Page) {
  await page.getByTestId('new-transaction').click()
  const field = page.locator('#tx-account')
  await expect(field).toBeVisible()
  return field
}

test('el movimiento sale de la tarjeta que estoy mirando', async ({ page }) => {
  const errors = watch(page)
  // A known main account: the audit user may have none, depending on the specs run before.
  const original = primaryId()
  const cards = sql(`select id from accounts where user_id = ${me()} and linked_card_id is null order by created_at, id`)
    .split('\n')
    .filter(Boolean)
  expect(cards.length).toBeGreaterThan(1)
  const primary = cards[0]
  setPrimary(primary)
  try {
  await signIn(page)

  await test.step('Inicio: la tarjeta al frente', async () => {
    await expect(stack(page)).toHaveAttribute('data-active-account', /.+/)
    const front = await nextCard(page)
    expect(front).not.toBe(primary)
    await expect(await sourceOfNewMovement(page)).toHaveAttribute('data-value', front)
    await snap(page, '140-default-source-home', errors)
    await page.keyboard.press('Escape')
  })

  await test.step('Cuentas: la cuenta abierta', async () => {
    await page.goto('/accounts')
    await expect(stack(page)).toHaveAttribute('data-active-account', /.+/)
    const open = await nextCard(page)
    await expect(await sourceOfNewMovement(page)).toHaveAttribute('data-value', open)
    await page.keyboard.press('Escape')
  })

  await test.step('móvil (390 px, oscuro): la tarjeta al frente, desde el + de la barra', async () => {
    const theme = sql(`select theme_preference from profiles where id = (select id from auth.users where email = '${auditUser().email}')`)
    sql(`update profiles set theme_preference = 'dark' where id = (select id from auth.users where email = '${auditUser().email}')`)
    try {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/dashboard')
      await expect(page.locator('html')).toHaveClass(/\bdark\b/)
      await expect(stack(page)).toHaveAttribute('data-active-account', /.+/)
      const front = await nextCard(page)
      await page.getByTestId('new-transaction-mobile').click()
      await expect(page.locator('#tx-account')).toHaveAttribute('data-value', front)
      await snap(page, '141-default-source-mobile-dark', errors)
      await page.keyboard.press('Escape')
    } finally {
      sql(`update profiles set theme_preference = '${theme}' where id = (select id from auth.users where email = '${auditUser().email}')`)
      await page.setViewportSize({ width: 1440, height: 1000 })
    }
  })

  await test.step('Movimientos (sin tarjeta en foco): mi cuenta principal', async () => {
    await page.goto('/transactions')
    await expect(page.getByTestId('card-stack')).toHaveCount(0)
    await expect(await sourceOfNewMovement(page)).toHaveAttribute('data-value', primary)
    await page.keyboard.press('Escape')
  })
  } finally {
    setPrimary(original)
  }

  expect(errors).toEqual([])
})

test('sin tarjeta en foco ni cuenta principal: «Cuenta» vacía', async ({ page }) => {
  const original = primaryId()
  setPrimary('')
  try {
    await signIn(page)
    await page.goto('/transactions')
    await expect(await sourceOfNewMovement(page)).toHaveAttribute('data-value', '')
  } finally {
    setPrimary(original)
  }
})

test('abierto antes de que llegue mi cuenta principal: «Cuenta» la toma al llegar', async ({ page }) => {
  // CI 2026-12-15/16: the form read the main account only when it opened, so a tap before the
  // profile arrived left «Cuenta» empty for good. Here the device has no saved copy and the
  // profile read is held back until the form is open.
  const original = primaryId()
  const primary = sql(`select id from accounts where user_id = ${me()} and linked_card_id is null and is_active order by created_at, id limit 1`)
  setPrimary(primary)
  try {
    await signIn(page)
    await page.evaluate(() => new Promise<void>((done) => {
      const request = indexedDB.deleteDatabase('keyval-store')
      request.onsuccess = request.onerror = request.onblocked = () => done()
    }))
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await page.route(/\/rest\/v1\/profiles/, async (route) => {
      await held
      await route.continue()
    })
    await page.goto('/transactions')
    const field = await sourceOfNewMovement(page)
    await expect(field).toHaveAttribute('data-value', '')
    release()
    await expect(field).toHaveAttribute('data-value', primary)
    await page.keyboard.press('Escape')
  } finally {
    setPrimary(original)
  }
})
