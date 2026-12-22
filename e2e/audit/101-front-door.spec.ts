import { test, expect, type Page } from '@playwright/test'
import { auditUser, moveRowById, signIn, snap, sql, watch } from './helpers'

// La puerta de YBank (auditoría UI/UX, tercera pasada, grupo «La puerta»; escenarios aprobados por
// el dueño el 2026-12-17):
//
//   P1 El botón de Google tiene el ancho de los campos, en iniciar sesión y en crear cuenta, en la
//      computadora y en el teléfono; el de respaldo también. Ocupa lo mismo que lo que había antes.
//   P2 En el teléfono la página termina en «¿No tienes cuenta?…»: la tarjeta de ejemplo va solo al
//      lado del formulario, en la computadora. Igual en oscuro.
//   P3 Bajo la tarjeta de enfrente no queda una placa: su sombra no se corta. Las tarjetas de atrás
//      enseñan su color y su tipo, nunca un pedazo de su saldo.
//   P4 Los movimientos de ejemplo de la portada se leen como texto, no como botones deshabilitados.
//
// UI found by data-testid (or the element id the page already gives a field), never by text.
// Public pages, except the last check, which signs in (requires 01, the audit user).

const GSI = 'https://accounts.google.com/gsi/client'

const width = async (page: Page, testId: string) => (await page.getByTestId(testId).boundingBox())?.width ?? 0

const pages = [
  { path: '/sign-in', submit: 'signin-submit' },
  { path: '/sign-up', submit: 'signup-submit' },
] as const

test.describe('La puerta', () => {
  for (const { path, submit } of pages) {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      test(`P1: en ${path} a ${viewport.width} px, Google tiene el ancho y el alto de los demás botones`, async ({ page }) => {
        const errors = watch(page)
        // CI builds without a Google client id, so this is the button it gets; the drawn one is
        // covered below with a stand-in, and checked by hand on the preview.
        await page.route(GSI, (route) => route.abort())
        await page.setViewportSize(viewport)
        await page.goto(path)

        const google = page.getByTestId('google-sign-in-fallback')
        await expect(google).toBeVisible()
        expect(await width(page, 'google-sign-in-fallback')).toBeCloseTo(await width(page, submit), 0)
        const heights = await Promise.all([google, page.getByTestId(submit)].map(async (l) => (await l.boundingBox())?.height))
        expect(heights[0]).toBe(heights[1])
        await snap(page, `101-p1${path.replace('/', '-')}-${viewport.width}`, errors)
        expect(errors).toEqual([])
      })
    }
  }

  test('P1: el botón de Google se vuelve a dibujar cuando cambia el ancho (girar el teléfono, ventana)', async ({ page }) => {
    test.skip(!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID, 'needs a build with NEXT_PUBLIC_GOOGLE_CLIENT_ID')
    // Stands in for Google: its button takes exactly the width the page asks for.
    await page.route(GSI, (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `
          window.google = { accounts: { id: {
            initialize() {},
            renderButton(parent, options) {
              const b = document.createElement('div');
              b.setAttribute('data-testid', 'fake-google-button');
              b.style.width = options.width + 'px';
              b.style.height = '40px';
              parent.appendChild(b);
            },
          } } };
        `,
      }),
    )
    // Narrow first: the column is under 400 px, so Google is drawn narrow.
    await page.setViewportSize({ width: 360, height: 780 })
    await page.goto('/sign-in')
    await expect(page.getByTestId('fake-google-button')).toBeVisible()
    expect(await width(page, 'fake-google-button')).toBeCloseTo(await width(page, 'signin-submit'), 0)

    // Then wide, without reloading: it follows the column instead of keeping the first width.
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect
      .poll(async () => Math.round((await width(page, 'fake-google-button')) - (await width(page, 'signin-submit'))))
      .toBe(0)
    await expect(page.getByTestId('fake-google-button')).toHaveCount(1)
  })

  for (const scheme of ['light', 'dark'] as const) {
    test(`P2: en el teléfono (${scheme}) la página termina en el pie del formulario`, async ({ page }) => {
      const errors = watch(page)
      await page.emulateMedia({ colorScheme: scheme })
      await page.addInitScript((theme) => localStorage.setItem('theme', theme), scheme)
      await page.setViewportSize({ width: 390, height: 844 })
      for (const path of ['/sign-in', '/sign-up']) {
        await page.goto(path)
        await expect(page.getByTestId('auth-footer')).toBeVisible()
        await expect(page.getByTestId('auth-aside')).toBeHidden()
        const gap = await page.evaluate(() => {
          const footer = document.querySelector('[data-testid="auth-footer"]')!.getBoundingClientRect()
          return document.documentElement.scrollHeight - (footer.bottom + window.scrollY)
        })
        expect(gap, 'nothing comes after the footer').toBeLessThanOrEqual(1)
        await snap(page, `101-p2${path.replace('/', '-')}-390-${scheme}`, errors)
      }
      expect(errors).toEqual([])
    })
  }

  test('P2: en la computadora la tarjeta de ejemplo sigue al lado del formulario', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/sign-in')
    await expect(page.getByTestId('auth-aside')).toBeVisible()
  })

  test('P3: la sombra de la tarjeta no se corta y las de atrás no enseñan su saldo', async ({ page }) => {
    const errors = watch(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    const stack = page.locator('[data-testid="card-stack"]:visible')
    await expect(stack).toHaveCount(1)

    // Neighbours are still cut at the sides; the bottom is open for the shadow.
    const stage = stack.getByTestId('card-stack-stage')
    await expect(stage).toHaveCSS('overflow-x', 'clip')
    await expect(stage).toHaveCSS('overflow-y', 'visible')

    const expectFront = async () => {
      const front = await stack.getAttribute('data-active-account')
      const slots = stack.locator('[data-card-account]')
      const count = await slots.count()
      expect(count).toBeGreaterThan(1)
      for (let i = 0; i < count; i++) {
        const slot = slots.nth(i)
        const face = slot.getByTestId('card-face')
        if ((await slot.getAttribute('data-card-account')) === front) {
          await expect(face).not.toHaveAttribute('data-tucked')
          await expect(face).toHaveCSS('opacity', '1')
        } else {
          await expect(face).toHaveAttribute('data-tucked', 'true')
          await expect(face).toHaveCSS('opacity', '0')
        }
      }
    }

    await expectFront()
    await snap(page, '101-p3-landing-390', errors)

    // Once another card comes to the front, its face shows and the one it replaced goes quiet.
    const first = await stack.getAttribute('data-active-account')
    await stack.getByTestId('card-stack-next').click()
    await expect(stack).not.toHaveAttribute('data-active-account', first ?? '')
    await expectFront()
    expect(errors).toEqual([])
  })

  test('P4: los movimientos de ejemplo de la portada no son botones', async ({ page }) => {
    await page.goto('/')
    const rows = page.getByTestId('landing-sample-moves').getByTestId('move-row')
    await expect(rows.first()).toBeVisible()
    const bodies = page.getByTestId('landing-sample-moves').getByTestId('move-row-body')
    const tags = await bodies.evaluateAll((els) => els.map((el) => el.tagName))
    expect(tags.length).toBeGreaterThan(0)
    expect(new Set(tags)).toEqual(new Set(['DIV']))
    await expect(page.getByTestId('landing-sample-moves').locator('button[disabled]')).toHaveCount(0)
  })
})

test.describe.serial('La puerta: los movimientos de verdad siguen siendo botones', () => {
  const ACCOUNT = 'Puerta QA'
  let userId = ''
  let moveId = ''

  test.beforeAll(() => {
    const { email } = auditUser()
    userId = sql(`select id from auth.users where email = '${email}'`)
    const bank = `(select id from institutions where name = 'Banco Popular')`
    sql(`delete from transactions where account_id in (select id from accounts where user_id = '${userId}' and name = '${ACCOUNT}')`)
    sql(`delete from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)
    const account = sql(`insert into accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance)
      values ('${userId}', ${bank}, '${ACCOUNT}', 'checking', 'DOP', 1000, 1000) returning id`).split('\n')[0]
    moveId = sql(`insert into transactions (user_id, account_id, type, amount, description, date)
      values ('${userId}', '${account}', 'expense', 125, 'Puerta QA', public.today_rd()) returning id`).split('\n')[0]
  })

  test.afterAll(() => {
    sql(`delete from transactions where account_id in (select id from accounts where user_id = '${userId}' and name = '${ACCOUNT}')`)
    sql(`delete from accounts where user_id = '${userId}' and name = '${ACCOUNT}'`)
  })

  test('P4: en Movimientos cada fila se abre con un botón', async ({ page }) => {
    await signIn(page)
    await page.goto('/transactions')
    const body = moveRowById(page, moveId).getByTestId('move-row-body')
    await expect(body).toBeVisible()
    expect(await body.evaluate((el) => el.tagName)).toBe('BUTTON')
    await expect(body).toBeEnabled()
  })
})
