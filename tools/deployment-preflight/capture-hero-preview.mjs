import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const origin = 'https://c3b2a617-newpurely.edwardkita.workers.dev';
const expectedCss = '2dff0578968cc88cf62ec9cbf628dadc9a4620304fc9fde8eda9cd958a4dbd6d';
const outputDir = process.argv[2];
if (!outputDir) throw new Error('Usage: node capture-hero-preview.mjs OUTPUT_DIR');
const routes = [
  '/calgary-to-montreal-movers/', '/edmonton-to-ottawa-movers/',
  '/montreal-to-calgary-movers/', '/montreal-to-victoria-movers/',
  '/ottawa-to-edmonton-movers/', '/ottawa-to-victoria-movers/',
  '/ottawa-to-winnipeg-movers/', '/seattle-to-vancouver-movers/',
  '/toronto-to-victoria-movers/', '/vancouver-to-seattle-movers/',
  '/victoria-to-montreal-movers/', '/victoria-to-ottawa-movers/',
  '/victoria-to-toronto-movers/', '/winnipeg-to-ottawa-movers/',
];
const playwrightUrl = pathToFileURL('C:/Users/HP/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs').href;
const { chromium } = await import(playwrightUrl);
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
try {
  const contexts = browser.contexts();
  if (contexts.length !== 1 || contexts[0].pages().length !== 1) throw new Error('Dedicated preview browser must have exactly one context and one tab');
  const page = contexts[0].pages()[0];
  await contexts[0].route('**/*', async route => {
    const method = route.request().method();
    if (method === 'GET' || method === 'HEAD') await route.continue();
    else await route.abort('blockedbyclient');
  });
  await mkdir(outputDir, { recursive: false });
  const rows = [];
  for (const route of routes) {
    for (const viewport of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      let resolveCss;
      const cssObservation = new Promise(resolve => { resolveCss = resolve; });
      const onResponse = async response => {
        if (new URL(response.url()).pathname !== '/assets/conversion-boost.css' || response.request().resourceType() !== 'stylesheet') return;
        try {
          const headers = response.headers();
          resolveCss({ status: response.status(), contentType: headers['content-type'] ?? '', contentEncoding: headers['content-encoding'] ?? null, contentLength: headers['content-length'] ?? null, bytes: Buffer.from(await response.body()) });
        }
        catch (error) { resolveCss({ error: String(error) }); }
      };
      page.on('response', onResponse);
      const response = await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded' });
      if (!response || response.status() !== 200) throw new Error(`Route did not return 200: ${route}`);
      await page.waitForFunction(() => Array.from(document.styleSheets).some(sheet => sheet.href && new URL(sheet.href).pathname === '/assets/conversion-boost.css'), null, { timeout: 15000 });
      await page.waitForFunction(() => document.body.classList.contains('pcm-cm-route') && document.querySelector('.cm-hero'), null, { timeout: 10000 });
      const observed = await Promise.race([
        cssObservation,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`Actual stylesheet response was not captured for ${route} (${viewport.name})`)), 15000)),
      ]);
      if (observed.error || observed.status !== 200 || !observed.contentType.toLowerCase().includes('text/css')) throw new Error(`Invalid stylesheet response for ${route} (${viewport.name}): ${JSON.stringify({ status: observed.status, contentType: observed.contentType, error: observed.error })}`);
      const css = observed.bytes;
      const cssSha = createHash('sha256').update(css).digest('hex');
      if (cssSha !== expectedCss) throw new Error(`CSS integrity mismatch for ${route} (${viewport.name}): ${cssSha}`);
      await page.evaluate(async () => { await document.fonts.ready; });
      await page.locator('.cm-hero').scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      const style = await page.locator('.cm-hero-bg').evaluate(el => {
        const s = getComputedStyle(el);
        const hero = el.closest('.cm-hero').getBoundingClientRect();
        return { opacity: s.opacity, backgroundPosition: s.backgroundPosition, backgroundImage: s.backgroundImage, heroBounds: { x: hero.x, y: hero.y, width: hero.width, height: hero.height }, viewport: { width: innerWidth, height: innerHeight } };
      });
      const id = createHash('sha256').update(route).digest('hex').slice(0, 12);
      const file = resolve(outputDir, `hero-${viewport.name}-${id}.png`);
      const screenshot = await page.screenshot({ path: file, fullPage: false, animations: 'disabled' });
      rows.push({ route, viewport: viewport.name, stylesheet: '/assets/conversion-boost.css', captureMethod: 'actual-browser-stylesheet-response', responseHeaders: { contentType: observed.contentType, contentEncoding: observed.contentEncoding, contentLength: observed.contentLength }, cssSha256: cssSha, cssBytes: css.length, style, screenshot: file, screenshotSha256: createHash('sha256').update(screenshot).digest('hex') });
      page.off('response', onResponse);
    }
  }
  const report = { schema: 'pcm-version-c-hero-views/v1', generatedAtUtc: new Date().toISOString(), versionId: 'c3b2a617-b43d-48fc-8a2d-4fe5933edd78', candidateManifestSha256: 'd2c716f73c6c2118ebf09b3a39193f4afdbd946822b6ff997c6210b3dc62de73', expectedCssSha256: expectedCss, checks: rows };
  const bytes = Buffer.from(`${JSON.stringify(report, null, 2)}\n`);
  await writeFile(resolve(outputDir, 'hero-view-evidence.json'), bytes, { flag: 'wx' });
  console.log(JSON.stringify({ status: 'PASS', routeCount: routes.length, captures: rows.length, cssSha256: expectedCss, evidence: resolve(outputDir, 'hero-view-evidence.json'), evidenceSha256: createHash('sha256').update(bytes).digest('hex') }, null, 2));
} finally { await browser.close(); }
