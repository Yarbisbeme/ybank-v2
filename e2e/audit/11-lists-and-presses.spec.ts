import { test, expect, type Page } from '@playwright/test'
import { expectBalance, balanceOf, signIn } from './helpers'

// Lists only move when their content changes because of something the user did;
// everything pressable responds on press. Requires 01–02 (audit user with
// movements of more than one type); does not depend on which ones.

interface RowAnimation {
  name: string
  delay: string
  text: string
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
const firstRow = (page: Page) => rows(page).first().getAttribute('aria-label').then(
  async (label) => label ?? (await rows(page).first().innerText()),
)

/** Switches the type filter and waits until the list shows the new results. */
async function switchFilter(page: Page, tab: string) {
  const before = await firstRow(page)
  await filterTab(page, tab).click()
  await expect.poll(() => firstRow(page)).not.toBe(before)
}

async function signInOnInicio(page: Page) {
  await recordRowAnimations(page)
  await signIn(page)
  await expect(rows(page).first()).toBeVisible()
  await page.waitForLoadState('networkidle')
}

test.describe('Listas: solo se mueven cuando su contenido cambia por algo que hice', () => {
  test('llegar a una pantalla no escalona la lista', async ({ page }) => {
    await signInOnInicio(page)
    expect(await rowAnimations(page)).toEqual([])
  })

  test('filtrar escalona las filas nuevas de arriba abajo', async ({ page }) => {
    await signInOnInicio(page)
    await switchFilter(page, 'Ingresos')
    await resetRows(page)

    await switchFilter(page, 'Todos')
    const entrances = async () =>
      (await rowAnimations(page)).filter((a) => a.name === 'y2-row-enter')
    // Wait for entrances specifically: other row animations (e.g. a background
    // refresh) can arrive before the second row's staggered start.
    await expect.poll(async () => (await entrances()).length).toBeGreaterThanOrEqual(2)

    const enters = await entrances()
    expect(enters.length).toBeGreaterThanOrEqual(2)
    // Staggered: rows start at 0 and then one step later. Compared as a set, since
    // the order animationstart events arrive in is not guaranteed.
    const delays = [...new Set(enters.map((a) => Math.round(parseFloat(a.delay) * 1000)))]
      .sort((a, b) => a - b)
    expect(delays.slice(0, 2), JSON.stringify(enters)).toEqual([0, 30])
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
    const dialog = page.getByRole('dialog', { name: /eliminar movimiento/i })
    await dialog.getByRole('button', { name: /^eliminar$/i }).click()

    await expectBalance('Nómina', before + 100)
    await expect(page.getByText('Lista gasto')).toHaveCount(0)
    const animations = await rowAnimations(page)
    expect(animations.map((a) => a.name)).toEqual(['y2-row-collapse'])
    expect(animations[0].text).toContain('Lista gasto')
  })

  test('con "reducir movimiento" no hay escalonado', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await signInOnInicio(page)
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
    const disabled = page.getByRole('button', { name: 'Tarjeta anterior' }).first()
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
