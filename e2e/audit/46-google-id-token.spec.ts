import { test, expect, type Page } from '@playwright/test'

// "Continuar con Google" with Google's own button (ID token): scenarios G3-G5.
// G1/G2 need a real Google account and are checked by hand on staging.
//
// Only when the app was built with a Google client id:
//   NEXT_PUBLIC_GOOGLE_CLIENT_ID=test.apps.googleusercontent.com npx playwright test e2e/audit/46
// CI builds without it, so there every spec signs in with the redirect button (04 covers it).
test.skip(!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID, 'needs a build with NEXT_PUBLIC_GOOGLE_CLIENT_ID')

const GSI = 'https://accounts.google.com/gsi/client'

// Stands in for Google Identity Services: records what the page configures and draws a button
// that answers with a token Supabase will reject (it is not signed by Google).
const FAKE_GSI = `
  window.__gsi = { inits: [] };
  window.google = { accounts: { id: {
    initialize(config) { window.__gsi.inits.push(config); },
    renderButton(parent, options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Google falso ' + options.text + ' ' + options.locale;
      b.onclick = () => window.__gsi.inits.at(-1).callback({ credential: 'e30.e30.firma-falsa' });
      parent.appendChild(b);
    },
  } } };
`

const nonces = (page: Page) => page.evaluate(() => (window as unknown as { __gsi: { inits: { nonce: string }[] } }).__gsi.inits.map((i) => i.nonce))

test('G4/G5: Google answers but Supabase rejects the token: a clear error, a fresh nonce, never stuck', async ({ page }) => {
  await page.route(GSI, (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_GSI }))
  await page.goto('/sign-in')

  const google = page.getByRole('button', { name: 'Google falso continue_with es' })
  await expect(google).toBeVisible()
  const [first] = await nonces(page)
  expect(first, 'Google gets the SHA-256 of the nonce, never the nonce itself').toMatch(/^[0-9a-f]{64}$/)

  await google.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Google' })).toHaveText('No pudimos entrar con Google. Intenta de nuevo o usa tu correo.')
  await expect(page).toHaveURL(/\/sign-in/)
  // Drawn again with a new nonce: a failed attempt never reuses one.
  await expect(google).toBeVisible()
  await expect.poll(async () => (await nonces(page)).length).toBe(2)
  const [, second] = await nonces(page)
  expect(second).toMatch(/^[0-9a-f]{64}$/)
  expect(second).not.toBe(first)
})

test('G3: Google does not load: the usual button, which still signs in through Supabase', async ({ page }) => {
  await page.route(GSI, (route) => route.abort())
  let authorize: string | null = null
  page.on('request', (r) => { if (r.url().includes('/auth/v1/authorize')) authorize = r.url() })

  await page.goto('/sign-in')
  const usual = page.getByRole('button', { name: 'Continuar con Google' })
  await expect(usual).toBeVisible()
  await usual.click()
  await expect.poll(() => authorize).not.toBeNull()
})

test('G3: Google loads but draws nothing (site not authorized): the usual button, never a gap', async ({ page }) => {
  await page.route(GSI, (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_GSI.replace('parent.appendChild(b);', '') }))
  await page.goto('/sign-in')
  await expect(page.getByRole('button', { name: 'Continuar con Google' })).toBeVisible()
})

test('crear cuenta usa el texto de registro de Google', async ({ page }) => {
  await page.route(GSI, (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_GSI }))
  await page.goto('/sign-up')
  await expect(page.getByRole('button', { name: 'Google falso signup_with es' })).toBeVisible()
})
