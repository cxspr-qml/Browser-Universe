import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require('playwright');
} catch {
  console.log('[pass15-matrix] Node Playwright not installed; skipping (use Python Playwright fallback if available).');
  process.exit(0);
}

const DIST = path.resolve(process.cwd(), 'dist');
const OUT_DIR = path.resolve(process.cwd(), 'tmp-pass15-qa');
const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const file = path.join(DIST, urlPath === '/' ? 'index.html' : urlPath);
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
      } else {
        res.writeHead(404); res.end();
      }
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const server = await startServer();
  const port = server.address().port;
  const browser = await playwright.chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const errors = [];
  const viewports = [
    { name: 'mobile', width: 390, height: 844 },
    { name: 'tablet', width: 1000, height: 600 },
    { name: 'desktop', width: 1440, height: 900 },
  ];
  const presets = ['star-skim', 'dive-GAS_MUSHBALL', 'opt-095c', 'rear-stickers'];

  try {
    for (const vp of viewports) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`${vp.name}: ${msg.text()}`); });
      page.on('pageerror', (err) => errors.push(`${vp.name}: ${err.message}`));

      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(2600);
      await page.screenshot({ path: path.join(OUT_DIR, `${vp.name}-home.png`) });

      await page.goto(`http://127.0.0.1:${port}/?lab=1`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(2600);
      if (vp.name === 'mobile') {
        for (const p of presets) {
          await page.evaluate((id) => window.__pass15Lab?.goto(id), p);
          await page.waitForTimeout(1400);
          await page.screenshot({ path: path.join(OUT_DIR, `mobile-${p}.png`) });
        }
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`[pass15-matrix] Completed. Errors: ${errors.length}`);
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
