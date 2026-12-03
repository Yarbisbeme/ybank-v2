/**
 * Photographs the share card written by cover.mjs (allure-results/og-card.html) into
 * test-report/og.png, the image a shared link shows (docs/reporte-de-pruebas.md).
 *
 *   node scripts/test-report/og-image.mjs     after cover.mjs; needs Playwright's Chromium
 */
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = fileURLToPath(new URL('../..', import.meta.url));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(pathToFileURL(join(root, 'allure-results/og-card.html')).href);
  await page.screenshot({ path: join(root, 'test-report/og.png') });
  console.log('og: test-report/og.png');
} finally {
  await browser.close();
}
