import { test, expect, type Page } from '@playwright/test'
import { expectBalance, balanceOf, signIn } from './helpers'

// Lists only move when their content changes because of something the user did;
// everything pressable responds on press. Requires 01–02 (audit user with
// movements of more than one type); does not depend on which ones.

interface RowAnimation {
  name: string
  delay: string
  text: string
  /** Position among its sibling rows. */
  index: number
  /** False for rows of a list hidden with display:none (e.g. the mobile list). */
  visible: boolean
}

declare global {
  interface Window {
    __rowAnimations: RowAnimation[]
  }
}

const ROW_ANIMATIONS = ['y2-row-enter', 'y2-row-highlight', 'y2-row-collapse']

/** Records row animations as they start (CSS animationstart), names and delays. */
async function recordRowAnimations(page: Page) {
  await page.addInitScript((names) => {
    window.__rowAnimations = []
    document.addEventListener(
      'animationstart',
      (event) => {
        if (!names.includes(event.animationName)) return
        const target = event.target as HTMLElement
        // Marks the element, to check later that it was not replaced mid-animation.
        if (event.animationName === 'y2-row-highlight') target.setAttribute('data-e2e-highlighted', '')
        window.__rowAnimations.push({
          name: event.animationName,
          delay: getComputedStyle(target).animationDelay,
          text: (target.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
          index: target.parentElement ? [...target.parentElement.children].indexOf(target) : -1,
          visible: target.offsetParent !== null,
        })
      },
      true,
    )
  }, ROW_ANIMATIONS)
}

const rowAnimations = (page: Page) => page.evaluate(() => window.__rowAnimations)
const resetRows = (page: Page) => page.evaluate(() => { window.__rowAnimations = [] })
const filterTab = (page: Page, name: string) =>
  page.getByRole('radio', { name: new RegExp(`^${name}$`, 'i') }).first()

// Rows of "Actividad reciente" (each row is a button whose name includes its amount).
// Independent of which movements other specs created: only "the list changed".
const rows = (page: Page) =>
  page.getByRole('region', { name: 'Actividad reciente' }).getByRole('button', { name: /DOP|USD/ })
const txRows = (page: Page) =>
  page.getByRole('main').getByRole('button', { name: /DOP|USD/ })
const firstRow = (page: Page, locatorFn = rows) =>
  locatorFn(page).first().getAttribute('aria-label').then(
    async (label) => label ?? (await locatorFn(page).first().innerText()),
  )

/**
 * Switches the type filter on /transactions and waits until the list shows the new
 * results and their entrances have finished.
 */
async function switchFilter(page: Page, tab: string) {
  const before = await firstRow(page, txRows)
  await filterTab(page, tab).click()
  await expect.poll(() => firstRow(page, txRows)).not.toBe(before)
  // Finished entrances stay in getAnimations() (fill-mode both): wait for running ones.
  await page.waitForFunction(
    () =>
      !document
        .getAnimations()
        .some((a) => (a as CSSAnimation).animationName === 'y2-row-enter' && a.playState !== 'finished'),
  )
}

async function signInOnInicio(page: Page) {
  await recordRowAnimations(page)
  await signIn(page)
  await expect(rows(page).first()).toBeVisible()
  await page.waitForLoadState('networkidle')
}

async function signInOnTransactions(page: Page) {
  await recordRowAnimations(page)
  await signIn(page)
  await page.goto('/transactions')
  await expect(txRows(page).first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  // On Movimientos the type filter lives inside the "Filtros" panel.
  await page.getByRole('button', { name: /^Filtros/ }).first().click()
  await expect(filterTab(page, 'Todos')).toBeVisible()
}

test.describe('Listas: solo se mueven cuando su contenido cambia por algo que hice', () => {
  test('llegar a una pantalla no escalona la lista', async ({ page }) => {
    await signInOnInicio(page)
    expect(await rowAnimations(page)).toEqual([])
  })

  test('filtrar escalona las filas nuevas de arriba abajo', async ({ page }) => {
    await signInOnTransactions(page)
    await switchFilter(page, 'Ingresos')
    await resetRows(page)

    await switchFilter(page, 'Todos')
    const entrances = async () =>
      (await rowAnimations(page)).filter((a) => a.name === 'y2-row-enter' && a.visible)
    // Wait until a row below the first has started, i.e. the stagger is under way.
    await expect.poll(async () => (await entrances()).some((row) => row.index > 0)).toBe(true)

    // Each row waits for its position: 30ms per row above it, capped at the 8th.
    const enters = await entrances()
    const report = JSON.stringify(enters)
    for (const row of enters) {
      const expectedMs = Math.min(row.index, 7) * 30
      expect(Math.round(parseFloat(row.delay) * 1000), report).toBe(expectedMs)
    }
    expect(enters.some((row) => row.index > 0), report).toBe(true)
  })

  test('registrar un movimiento resalta solo esa fila, una vez', async ({ page }) => {
    await signInOnInicio(page)
    const before = balanceOf('Nómina')
    await resetRows(page)

    await page.getByRole('button', { name: /registrar movimiento/i }).first().click()
    await page.getByRole('radio', { name: 'Salida', exact: true }).click()
    await page.getByPlaceholder('0.00').last().fill('100')
    const account = page.getByRole('combobox', { name: 'Seleccionar cuenta...' }).last()
    await account.click()
    await account.fill('Nómina')
    await page.getByRole('option').filter({ hasText: 'Nómina' }).first().click()
    await page.getByPlaceholder('Nota u observación...').fill('Lista gasto')
    await page.locator('button[type="submit"][form="tx-form"]').click()

    await expectBalance('Nómina', before - 100)
    await expect(page.getByText('Lista gasto').first()).toBeVisible()
    await page.waitForLoadState('networkidle')

    const animations = await rowAnimations(page)
    expect(animations.map((a) => a.name)).toEqual(['y2-row-highlight'])
    // Regression: the optimistic row showed "Movimiento" instead of the note.
    expect(animations[0].text).toContain('Lista gasto')
    // Regression: when the server answered, the optimistic row was remounted under
    // its real id and the highlight vanished. It must still be the same element.
    await expect(
      page.locator('[data-e2e-highlighted]', { hasText: 'Lista gasto' }),
    ).toHaveCount(1)
  })

  test('eliminar un movimiento lo pliega', async ({ page }) => {
    await signInOnInicio(page)
    await expect(page.getByText('Lista gasto').first()).toBeVisible()
    const before = balanceOf('Nómina')
    await resetRows(page)

    await page.getByText('Lista gasto', { exact: true }).first().click()
    await page.getByRole('button', { name: /eliminar movimiento/i }).click()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    const confirm = page.getByRole('group', { name: /eliminar movimiento/i })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: /^eliminar$/i }).click()

    await expectBalance('Nómina', before + 100)
    await expect(page.getByText('Lista gasto')).toHaveCount(0)
    const animations = await rowAnimations(page)
    expect(animations.map((a) => a.name)).toEqual(['y2-row-collapse'])
    expect(animations[0].text).toContain('Lista gasto')
  })

  test('con "reducir movimiento" no hay escalonado', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await signInOnTransactions(page)
    await switchFilter(page, 'Ingresos')
    await switchFilter(page, 'Todos')
    expect(await rowAnimations(page)).toEqual([])
  })
})

test.describe('Pulsaciones: todo lo que se pulsa responde al instante', () => {
  const scaleOf = (page: Page, name: RegExp) =>
    page.getByRole('button', { name }).first().evaluate((el) => getComputedStyle(el).scale)

  test('un botón se hunde al presionarlo, antes de soltar', async ({ page }) => {
    await signIn(page)
    const button = page.getByRole('button', { name: /registrar movimiento/i }).first()
    await button.hover()
    await page.mouse.down()
    await expect.poll(() => scaleOf(page, /registrar movimiento/i)).toBe('0.97')
    await page.mouse.up()
  })

  test('un control deshabilitado no responde', async ({ page }) => {
    await signIn(page)
    await page.goto('/accounts')
    const disabled = page.getByRole('button', { name: 'Tarjeta anterior' }).first()
    await expect(disabled).toBeVisible()
    for (let i = 0; i < 6 && (await disabled.isEnabled()); i++) {
      await disabled.click()
    }
    await expect(disabled).toBeDisabled()
    await disabled.hover()
    await page.mouse.down()
    const scale = await disabled.evaluate((el) => getComputedStyle(el).scale)
    await page.mouse.up()
    expect(scale).toBe('none')
  })

  test('con "reducir movimiento" el botón no se hunde', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await signIn(page)
    await page.getByRole('button', { name: /registrar movimiento/i }).first().hover()
    await page.mouse.down()
    const scale = await scaleOf(page, /registrar movimiento/i)
    await page.mouse.up()
    expect(['none', '1']).toContain(scale)
  })
})

test.describe('Pulsaciones: las tarjetas', () => {
  // Whichever card can be opened (the front of the stack on mobile).
  const cardHit = (page: Page) =>
    page.getByRole('button', { name: /^Abrir cuenta / }).locator('visible=true').first()

  /** Releases the mouse away from what was pressed, so no click (and no data change) happens. */
  const releaseWithoutClick = async (page: Page) => {
    await page.mouse.move(1, 1)
    await page.mouse.up()
  }
  /** The card face (article) that sinks; the hit button is an overlay inside it. */
  const cardScale = (page: Page) =>
    cardHit(page).evaluate((el) => getComputedStyle(el.closest('article')!).scale)

  test('tocar una tarjeta la hunde al presionar, antes de soltar', async ({ page }) => {
    await signIn(page)
    await cardHit(page).hover()
    await page.mouse.down()
    await expect.poll(() => cardScale(page)).toBe('0.97')
    await releaseWithoutClick(page)
  })

  test('pulsar la estrella de favorita no hunde la tarjeta', async ({ page }) => {
    await signIn(page)
    const star = page.getByRole('button', { name: /favorita/ }).locator('visible=true').first()
    await star.hover()
    await page.mouse.down()
    const scale = await cardScale(page)
    // Releasing elsewhere: a real click would change which card is the favorite.
    await releaseWithoutClick(page)
    expect(['none', '1']).toContain(scale)
  })

  test('arrastrar la pila para pasar de tarjeta no la hunde', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page)
    const box = (await cardHit(page).boundingBox())!
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + box.width / 2, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 - 40, y, { steps: 5 })
    const pressedCard = page.locator('article').filter({ has: page.getByRole('button', { name: /^Abrir cuenta / }) }).locator('visible=true').first()
    await expect.poll(() => pressedCard.evaluate((el) => getComputedStyle(el).scale)).toMatch(/^(none|1)$/)
    // Back to the start before releasing, so the stack does not change card.
    await page.mouse.move(box.x + box.width / 2, y, { steps: 5 })
    await page.mouse.up()
  })

  test('con "reducir movimiento" la tarjeta no se hunde', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await signIn(page)
    await cardHit(page).hover()
    await page.mouse.down()
    const scale = await cardScale(page)
    await releaseWithoutClick(page)
    expect(['none', '1']).toContain(scale)
  })
})
