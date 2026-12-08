import { test, expect, type Locator, type Page } from '@playwright/test'
import { signIn, snap, watch } from './helpers'

// QA 2026-12-08: on a phone the account form's dropdowns (Tipo, Banco…) could not be scrolled.
// Touching the list to swipe it chose the option under the finger and closed the menu.
//
//   Escenario: deslizo la lista de bancos → la lista se mueve y no se elige nada
//   Escenario: toco un banco → queda elegido y la lista se cierra
// Requires 01.

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

/** A real finger swipe (touch events, as a phone sends them) over the element. */
async function swipeUp(page: Page, target: Locator, distance = 160) {
  const box = await target.boundingBox()
  if (!box) throw new Error('nothing to swipe')
  const x = Math.round(box.x + box.width / 2)
  const y0 = Math.round(box.y + box.height * 0.8)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] })
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: Math.round(y0 - (distance * i) / 10) }],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

test('en el teléfono los desplegables del formulario de cuenta se deslizan y se eligen con un toque', async ({ page }) => {
  const errors = watch(page)
  await signIn(page)
  await page.goto('/accounts')
  await page.getByTestId('accounts-new').click()

  const bank = page.locator('#acc-institution')
  await bank.scrollIntoViewIfNeeded()
  await bank.tap()
  const list = page.locator('#acc-institution-listbox')
  await expect(list).toBeVisible()
  await expect.poll(() => list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  // It opens whole on screen, even at the bottom of the sheet.
  await expect(list).toBeInViewport({ ratio: 1 })

  await swipeUp(page, list)
  // The list moved, it is still open and nothing was chosen.
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await expect(list).toBeVisible()
  await expect(list.locator('[role="option"][aria-selected="true"]')).toHaveCount(0)
  await snap(page, '140-account-form-bank-list-scrolled', errors)

  // A tap chooses and closes. Fresh page: after a synthetic swipe, Chrome's emulation treats the
  // next touch as part of it and sends no click (a real phone does not); the swipe is covered above.
  await page.reload()
  await page.getByTestId('accounts-new').click()
  await bank.scrollIntoViewIfNeeded()
  await bank.tap()
  await expect(list).toBeVisible()
  const option = list.getByRole('option').nth(3)
  const name = (await option.locator('span').first().textContent())?.trim() ?? ''
  await option.tap()
  await expect(list).toBeHidden()
  await expect(bank).toHaveValue(name)
  // Tapping the field again reopens the list (choosing leaves it focused).
  await bank.tap()
  await expect(list).toBeVisible()
  expect(errors).toEqual([])
})
