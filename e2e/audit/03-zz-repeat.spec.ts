import { test, expect } from '@playwright/test'
import { moveRow, signIn, waitForScreen } from './helpers'

// TEMPORARY (not to be merged): opens rows from Inicio on fresh pages, as 03 does, 25 times each,
// to show the wait holds. Before it, 1 open in 28 failed (probe on #382).

test.setTimeout(900_000)

test('repeat: rows on Inicio open their receipt every time', async ({ browser }) => {
  const use = { locale: 'es-DO', timezoneId: 'America/Santo_Domingo', viewport: { width: 1440, height: 900 }, baseURL: test.info().project.use.baseURL }
  const results: string[] = []
  for (let round = 1; round <= 25; round++) {
    for (const title of ['Audit traspaso', 'Audit ingreso']) {
      const context = await browser.newContext(use)
      const page = await context.newPage()
      await signIn(page)
      await waitForScreen(page)
      await moveRow(page, title).first().click()
      const opened = await page.getByTestId('transaction-detail').waitFor({ timeout: 8_000 }).then(() => true, () => false)
      results.push(opened ? 'ok' : `FAIL(${round} ${title})`)
      await context.close()
    }
  }
  console.log(`REPEAT ${results.filter((r) => r === 'ok').length} of ${results.length} opened: ${results.filter((r) => r !== 'ok').join(' ')}`)
  expect(results.filter((r) => r !== 'ok')).toEqual([])
})
