import { describe, expect, it } from 'vitest';
import { badge, coverHtml, ogCardHtml, stripAnalytics, summarize, tokenVars } from './cover.mjs';

const result = (framework: string, status: string) => ({ status, labels: [{ name: 'framework', value: framework }] });

describe('summarize', () => {
  it('counts unit (Vitest) and E2E (Playwright) results apart, and in total', () => {
    const s = summarize([result('vitest', 'passed'), result('vitest', 'failed'), result('playwright', 'passed'), result('playwright', 'skipped')]);
    expect(s.total).toEqual({ total: 4, passed: 2, failed: 1, skipped: 1 });
    expect(s.unit).toEqual({ total: 2, passed: 1, failed: 1, skipped: 0 });
    expect(s.e2e).toEqual({ total: 2, passed: 1, failed: 0, skipped: 1 });
  });

  it('"broken" (an error outside an assertion) counts as failed: nothing is hidden', () => {
    expect(summarize([result('vitest', 'broken')]).total.failed).toBe(1);
  });
});

describe('stripAnalytics', () => {
  const allure = `<head><title>x</title>
    <script async src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>
    <script>
        window.dataLayer = window.dataLayer || [];
        function gtag(){dataLayer.push(arguments);}
        gtag('js', new Date());
        gtag('config', 'G-1', { "report": "awesome" });
    </script>
    <script>window.app = 1</script></head>`;

  it("removes Allure's Google Analytics and keeps the report's own scripts", () => {
    const html = stripAnalytics(allure);
    expect(html).not.toMatch(/googletagmanager|gtag|dataLayer/);
    expect(html).toContain('window.app = 1');
  });

  it('refuses to go on if a tracker would still be published', () => {
    expect(() => stripAnalytics('<img src="https://www.google-analytics.com/collect?v=1">')).toThrow(/tracker/);
  });
});

describe('tokenVars', () => {
  const css = `:root,\n[data-theme="light"] {\n  --canvas: #f4f3ef;\n  --ink: #0e0e10;\n}\n[data-theme="dark"],\n.dark {\n  --canvas: #0e0e10;\n}`;

  it('reads the light and dark values from tokens.css, the single source', () => {
    expect(tokenVars(css)).toEqual({ light: { canvas: '#f4f3ef', ink: '#0e0e10' }, dark: { canvas: '#0e0e10' } });
  });
});

describe('coverHtml', () => {
  const base = {
    tokens: { light: { canvas: '#f4f3ef' }, dark: { canvas: '#0e0e10' } },
    logoSvg: '<svg></svg>',
    commit: 'abcdef1234567',
    repoUrl: 'https://github.com/o/r',
    runUrl: 'https://github.com/o/r/actions/runs/1',
    date: new Date('2026-12-02T20:00:00Z'),
  };

  it('says how many passed out of how many, with the commit and the date in RD time', () => {
    const html = coverHtml({ ...base, summary: summarize([result('vitest', 'passed'), result('playwright', 'passed')]) });
    expect(html).toContain('2 de 2');
    expect(html).toContain('href="https://github.com/o/r/commit/abcdef1234567"');
    expect(html).toContain('abcdef1');
    expect(html).toContain('2 dic de 2026, 4:00');
    expect(html).toContain('href="allure/index.html"');
    expect(html).toContain('--canvas: #f4f3ef');
  });

  it('a failure is said in words and in its colour, never hidden', () => {
    const html = coverHtml({ ...base, summary: summarize([result('vitest', 'passed'), result('playwright', 'failed')]) });
    expect(html).toContain('1 de 2');
    expect(html).toMatch(/1 falló/);
    const many = coverHtml({ ...base, summary: summarize([result('vitest', 'failed'), result('playwright', 'failed')]) });
    expect(many).toContain('2 fallaron');
  });

  it('loads nothing from other sites', () => {
    const html = coverHtml({ ...base, summary: summarize([]) });
    expect(html).not.toMatch(/<(script|link)[^>]+(src|href)="https?:/);
  });
});

describe('sharing the report', () => {
  const tokens = { light: { canvas: '#f4f3ef', credit: '#067647', debit: '#b42318' }, dark: {} };
  const allGood = summarize([result('vitest', 'passed'), result('playwright', 'passed')]);
  const oneBad = summarize([result('vitest', 'passed'), result('playwright', 'failed')]);

  it('the README badge says passed/total, in the credit colour, or the debit colour when one fails', () => {
    expect(badge(allGood, tokens)).toEqual({ schemaVersion: 1, label: 'pruebas', message: '2/2', color: '067647' });
    expect(badge(oneBad, tokens)).toEqual({ schemaVersion: 1, label: 'pruebas', message: '1/2', color: 'b42318' });
  });

  it('a shared link shows a card: title with the real figure, description and an absolute image', () => {
    const html = coverHtml({
      summary: allGood, tokens, logoSvg: '<svg></svg>', commit: 'abc1234', repoUrl: 'https://github.com/o/r', runUrl: '',
      date: new Date('2026-12-02T20:00:00Z'), pageUrl: 'https://o.github.io/r/',
    });
    expect(html).toContain('<meta property="og:title" content="YBank · 2 de 2 pruebas pasaron">');
    expect(html).toContain('<meta property="og:image" content="https://o.github.io/r/og.png">');
    expect(html).toContain('<meta property="og:url" content="https://o.github.io/r/">');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
  });

  it('the share image is 1200 × 630 with the figure, and says a failure too', () => {
    const card = ogCardHtml({ summary: allGood, tokens, logoSvg: '<svg></svg>' });
    expect(card).toContain('width: 1200px');
    expect(card).toContain('height: 630px');
    expect(card).toContain('2 de 2');
    expect(ogCardHtml({ summary: oneBad, tokens, logoSvg: '<svg></svg>' })).toContain('1 falló');
  });
});
