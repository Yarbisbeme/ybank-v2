/**
 * The public test report (docs/reporte-de-pruebas.md): a cover page with the YBank identity in
 * front of the full Allure report.
 *
 *   node scripts/test-report/cover.mjs     after `npx allure generate allure-results`
 *
 * Allure has no colour options, so the identity lives here, read from src/styles/tokens.css on
 * every run (one source). Allure's HTML also loads Google Analytics with no way to turn it off;
 * it is removed before publishing, and the run fails if a tracker is still there.
 */
import { copyFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const empty = () => ({ total: 0, passed: 0, failed: 0, skipped: 0 });

/** Unit (Vitest) and E2E (Playwright) results, apart and in total. "broken" counts as failed. */
export function summarize(results) {
  const out = { total: empty(), unit: empty(), e2e: empty() };
  for (const r of results) {
    const framework = r.labels?.find((l) => l.name === 'framework')?.value;
    const status = r.status === 'passed' ? 'passed' : r.status === 'skipped' ? 'skipped' : 'failed';
    for (const bucket of [out.total, framework === 'playwright' ? out.e2e : out.unit]) {
      bucket.total += 1;
      bucket[status] += 1;
    }
  }
  return out;
}

/** Allure's HTML without its Google Analytics. Throws if any tracker is left. */
export function stripAnalytics(html) {
  const clean = html
    .replace(/<script[^>]*src="https:\/\/www\.googletagmanager\.com[^"]*"[^>]*><\/script>\s*/g, '')
    .replace(/<script>(?:(?!<\/script>)[\s\S])*?gtag\((?:(?!<\/script>)[\s\S])*?<\/script>\s*/g, '');
  if (/googletagmanager|google-analytics|gtag\(/.test(clean)) {
    throw new Error('A tracker is still in the report: not publishing it.');
  }
  return clean;
}

/** The light and dark custom properties of tokens.css, without the "--". */
export function tokenVars(css) {
  const block = (start) => {
    const at = css.indexOf(start);
    if (at < 0) return {};
    const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
    return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  };
  return { light: block(':root,'), dark: block('[data-theme="dark"],') };
}

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const failedText = (n) => (n === 1 ? "1 falló" : `${n} fallaron`);
const vars = (t) => Object.entries(t).map(([k, v]) => `--${k}: ${v};`).join(' ');

/** shields.io endpoint for the README badge: passed/total in the credit or debit token colour. */
export function badge(summary, tokens) {
  const { total } = summary;
  const color = (total.failed ? tokens.light.debit : tokens.light.credit) ?? '';
  return { schemaVersion: 1, label: 'pruebas', message: `${total.passed}/${total.total}`, color: color.replace('#', '') };
}

/** What a shared link shows (LinkedIn, WhatsApp…): the real figure, a description and og.png. */
function shareTags(summary, pageUrl) {
  if (!pageUrl) return '';
  const title = `YBank · ${summary.total.passed} de ${summary.total.total} pruebas pasaron`;
  const description = 'Pruebas unitarias y de punta a punta de YBank, una app de finanzas personales en DOP y USD, en cada cambio.';
  return [
    `<meta property="og:type" content="website">`,
    `<meta property="og:url" content="${escape(pageUrl)}">`,
    `<meta property="og:title" content="${escape(title)}">`,
    `<meta property="og:description" content="${escape(description)}">`,
    `<meta property="og:image" content="${escape(`${pageUrl}og.png`)}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
  ].join('\n');
}

/** The 1200 × 630 share image, as HTML for a browser to photograph (og-image.mjs). Always light. */
export function ogCardHtml({ summary, tokens, logoSvg }) {
  const { total, unit, e2e } = summary;
  const ok = total.failed === 0;
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><style>
  :root { ${vars(tokens.light)} }
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; background: var(--canvas); color: var(--ink); font-family: ui-sans-serif, system-ui, "Segoe UI", sans-serif;
         padding: 72px 88px; display: flex; flex-direction: column; justify-content: space-between; }
  header { display: flex; align-items: center; gap: 16px; font-size: 34px; font-weight: 800; letter-spacing: -0.02em; }
  header svg { width: 48px; height: 48px; }
  h1 { font-size: 132px; line-height: 1; font-weight: 800; letter-spacing: -0.05em; font-variant-numeric: tabular-nums; }
  h1.bad { color: var(--debit); }
  p { margin-top: 18px; font-size: 34px; color: var(--ink-2); }
  ul { list-style: none; padding: 24px 0 0; border-top: 2px solid var(--line); display: flex; gap: 64px; font-size: 28px; font-variant-numeric: tabular-nums; }
  ul b { font-weight: 700; }
</style></head>
<body>
  <header>${logoSvg}YBank</header>
  <div>
    <h1 class="${ok ? '' : 'bad'}">${total.passed} de ${total.total}</h1>
    <p>pruebas automáticas pasaron en el último cambio${ok ? '' : `: ${failedText(total.failed)}`}</p>
  </div>
  <ul><li><b>${unit.passed} de ${unit.total}</b> unitarias</li><li><b>${e2e.passed} de ${e2e.total}</b> de punta a punta</li></ul>
</body></html>
`;
}

/** The cover: one figure (how many passed), then unit and E2E apart, the commit and the run. */
export function coverHtml({ summary, tokens, logoSvg, commit, repoUrl, runUrl, date, pageUrl = '' }) {
  const { total, unit, e2e } = summary;
  const ok = total.failed === 0;
  const when = new Intl.DateTimeFormat('es-DO', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Santo_Domingo',
  }).format(date);
  const line = (label, s) => `
      <tr><th scope="row">${label}</th><td>${s.passed} de ${s.total}</td><td class="${s.failed ? 'bad' : 'muted'}">${s.failed ? failedText(s.failed) : 'sin fallos'}</td></tr>`;

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>YBank · Pruebas</title>
<meta name="description" content="Resultado de las pruebas automáticas de YBank en cada cambio.">
${shareTags(summary, pageUrl)}
<style>
  :root { ${vars(tokens.light)} color-scheme: light dark; }
  @media (prefers-color-scheme: dark) { :root { ${vars(tokens.dark)} } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--canvas); color: var(--ink); font: 15px/22px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 640px; margin: 0 auto; padding: 48px 16px 64px; display: flex; flex-direction: column; gap: 28px; }
  header { display: flex; align-items: center; gap: 10px; }
  header svg { width: 28px; height: 28px; }
  header b { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
  h1 { margin: 0; font-size: clamp(40px, 9vw, 56px); line-height: 1; font-weight: 800; letter-spacing: -0.04em; font-variant-numeric: tabular-nums; }
  h1 small { display: block; margin-top: 10px; font-size: 17px; line-height: 24px; font-weight: 500; letter-spacing: 0; color: var(--ink-2); }
  .bad { color: var(--debit); } .muted { color: var(--ink-2); }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 12px 0; border-top: 1px solid var(--line); text-align: left; font-weight: 400; }
  th { font-weight: 600; } td:last-child { text-align: right; }
  .cta { align-self: flex-start; display: inline-flex; align-items: center; height: 44px; padding: 0 18px; border-radius: 6px; background: var(--action); color: var(--action-ink); font-weight: 600; text-decoration: none; }
  .cta:focus-visible, a:focus-visible { outline: 2px solid var(--action); outline-offset: 2px; }
  p { margin: 0; color: var(--ink-2); }
  a { color: inherit; }
  footer { border-top: 1px solid var(--line); padding-top: 16px; font-size: 13px; color: var(--ink-2); display: flex; flex-wrap: wrap; gap: 6px 18px; }
</style>
</head>
<body>
<main>
  <header>${logoSvg}<b>YBank</b></header>
  <h1 class="${ok ? '' : 'bad'}">${total.passed} de ${total.total}<small>pruebas pasaron en el último cambio${ok ? '' : `: ${failedText(total.failed)}`}</small></h1>
  <table aria-label="Pruebas por tipo">
    <tbody>${line('Unitarias (Vitest)', unit)}${line('De punta a punta (Playwright)', e2e)}
    </tbody>
  </table>
  <a class="cta" href="allure/index.html">Ver el reporte completo</a>
  <p>YBank es una app de finanzas personales en DOP y USD, sin fines de lucro. Las pruebas de punta a punta usan una base de datos local con usuarios inventados: aquí no hay datos de nadie.</p>
  <footer>
    <span>${escape(when)}</span>
    <a href="${escape(`${repoUrl}/commit/${commit}`)}">Commit ${escape(commit.slice(0, 7))}</a>
    ${runUrl ? `<a href="${escape(runUrl)}">Corrida del CI</a>` : ''}
    <a href="${escape(repoUrl)}">Código fuente (AGPL-3.0)</a>
  </footer>
</main>
</body>
</html>
`;
}

function main() {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const resultsDir = join(root, 'allure-results');
  const reportHtml = join(root, 'test-report/allure/index.html');

  writeFileSync(reportHtml, stripAnalytics(readFileSync(reportHtml, 'utf8')));
  copyFileSync(join(root, 'public/logos/ybank-y-ultramar.svg'), join(root, 'test-report/allure/ybank-y.svg'));

  const results = readdirSync(resultsDir)
    .filter((f) => f.endsWith('-result.json'))
    .map((f) => JSON.parse(readFileSync(join(resultsDir, f), 'utf8')));
  // An empty report would claim "0 de 0": better to keep the last one published.
  if (results.length === 0) throw new Error('No test results: not publishing an empty report.');
  const server = process.env.GITHUB_SERVER_URL ?? 'https://github.com';
  const repo = process.env.GITHUB_REPOSITORY ?? 'Yarbisbeme/ybank-v2';
  // Absolute, for the share image: set by the workflow from actions/configure-pages.
  const pageUrl = process.env.REPORT_URL ? process.env.REPORT_URL.replace(/\/?$/, '/') : '';
  const summary = summarize(results);
  const tokens = tokenVars(readFileSync(join(root, 'src/styles/tokens.css'), 'utf8'));
  const logoSvg = readFileSync(join(root, 'public/logos/ybank-y-ultramar.svg'), 'utf8').replace(/<\?xml[^>]*>\s*/, '');
  const html = coverHtml({
    summary,
    tokens,
    logoSvg,
    commit: process.env.GITHUB_SHA ?? 'local',
    repoUrl: `${server}/${repo}`,
    runUrl: process.env.GITHUB_RUN_ID ? `${server}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}` : '',
    date: new Date(),
    pageUrl,
  });
  writeFileSync(join(root, 'test-report/index.html'), html);
  writeFileSync(join(root, 'test-report/badge.json'), JSON.stringify(badge(summary, tokens)));
  // Not published: og-image.mjs photographs it into og.png.
  writeFileSync(join(root, 'allure-results/og-card.html'), ogCardHtml({ summary, tokens, logoSvg }));
  console.log(`cover: ${results.length} results → test-report/index.html, badge.json`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
