import { test, expect, type Page } from '@playwright/test'
import { signIn } from './helpers'

// The public landing page explains YBank to a friend in the Dominican Republic in
// seconds, without promising what it does not do. Requires 01 for the signed-in case.

declare global {
  interface Window {
    __motionOnLoad: string[]
  }
}

const designer = (page: Page) => page.getByRole('region', { name: 'Diseña tus tarjetas' })
const designerCard = (page: Page) => designer(page).locator('article').first()
const background = (page: Page) =>
  designerCard(page).evaluate((el) => {
    const style = getComputedStyle(el)
    return `${style.backgroundColor} ${style.backgroundImage}`
  })

test.describe('Portada', () => {
  test('quien ya tiene sesión va directo a su Inicio', async ({ page }) => {
    await signIn(page)
    await page.goto('/')
    await page.waitForURL(/\/dashboard/)
  })

  test('el primer vistazo dice qué es, que es gratis y seguro, y cómo empezar', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByText(/gratis/i).first()).toBeVisible()
    await expect(page.getByText(/código abierto/i).first()).toBeVisible()
    await expect(page.getByText(/no es un banco/i).first()).toBeVisible()
    const cta = page.getByRole('link', { name: /crear cuenta/i }).first()
    await expect(cta).toBeVisible()
    await expect(cta).toHaveAttribute('href', '/sign-up')
  })

  test('la tarjeta del inicio es real y responde al cursor', async ({ page }) => {
    await page.goto('/')
    // The card in front of the visible stack (there is one stack per layout).
    const hero = page.getByRole('region', { name: 'Presentación' }).locator('article').locator('visible=true').first()
    const box = (await hero.boundingBox())!
    await page.mouse.move(box.x + 12, box.y + 12)
    await expect.poll(() => hero.evaluate((el) => getComputedStyle(el).transform)).not.toBe('none')
  })

  test('puedo diseñar una tarjeta sin registrarme, y nada se envía', async ({ page }) => {
    const writes: string[] = []
    page.on('request', (r) => {
      if (r.method() !== 'GET' && r.method() !== 'HEAD') writes.push(`${r.method()} ${r.url()}`)
    })
    await page.goto('/')
    const before = await background(page)

    // Any colour other than the one it starts with.
    await designer(page).getByRole('button', { name: 'Color menta' }).click()
    await expect.poll(() => background(page)).not.toBe(before)
    await designer(page).getByRole('radio', { name: 'Degradado' }).click()
    await designer(page).getByRole('radio', { name: 'Metálico' }).click()

    expect(writes).toEqual([])
  })

  test('la demo del Inicio usa datos claros en pesos y dólares', async ({ page }) => {
    await page.goto('/')
    const demo = page.getByRole('region', { name: 'Tu mes, al centavo' })
    await expect(demo.getByText(/DOP/).first()).toBeVisible()
    await expect(demo.getByText(/USD/).first()).toBeVisible()
  })

  test('la lectura desde correos aparece en la lista de funciones', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByText(/correos de tu banco/i)).toBeVisible()
  })

  test('la confianza está explícita', async ({ page }) => {
    await page.goto('/')
    const trust = page.getByRole('region', { name: 'Por qué puedes confiar' })
    await expect(trust.getByText(/no es un banco/i)).toBeVisible()
    await expect(trust.getByText(/clave de tu banco/i)).toBeVisible()
    await expect(trust.getByText(/código abierto/i)).toBeVisible()
  })

  test('el pie lleva al código fuente y al reporte público de pruebas, en una pestaña nueva', async ({ page }) => {
    await page.goto('/')
    const footer = page.getByRole('contentinfo')
    await expect(footer.getByRole('link', { name: /Código fuente/ })).toHaveAttribute('href', 'https://github.com/Yarbisbeme/ybank-v2')
    const report = footer.getByRole('link', { name: 'Pruebas', exact: true })
    await expect(report).toHaveAttribute('href', 'https://yarbisbeme.github.io/ybank-v2/')
    await expect(report).toHaveAttribute('target', '_blank')
    await expect(report).toHaveAttribute('rel', 'noopener noreferrer')
  })

  test('en el móvil se lee en una columna, sin scroll horizontal', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    await page.goto('/')
    await page.evaluate(() => document.fonts.ready)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })

  test('al cargar no se anima nada; solo responde lo que toco', async ({ page }) => {
    await page.addInitScript(() => {
      window.__motionOnLoad = []
      const record = (e: Event) => window.__motionOnLoad.push(e.type)
      document.addEventListener('animationstart', record, true)
      document.addEventListener('transitionstart', record, true)
    })
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    expect(await page.evaluate(() => window.__motionOnLoad)).toEqual([])
  })
})
