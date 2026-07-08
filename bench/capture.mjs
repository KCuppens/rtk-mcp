/**
 * Capture real Playwright fixtures for benchmarking.
 *
 * Two targets:
 *   - example.com   — small, simple, structural baseline
 *   - playwright.dev/docs/intro — complex docs page with nav / sidebar /
 *                                  code samples (realistic upper-bound size)
 *
 * Saves:
 *   fixtures/<name>-snapshot.txt   — aria-snapshot
 *   fixtures/<name>-screenshot.png — full-page PNG
 */

import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, 'fixtures');

const targets = [
  { name: 'example', url: 'https://example.com' },
  { name: 'playwright-docs', url: 'https://playwright.dev/docs/intro' },
];

async function capture() {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();

  for (const t of targets) {
    process.stdout.write(`Capturing ${t.name} (${t.url})...\n`);
    await page.goto(t.url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500); // give SPA a moment

    // Aria snapshot
    const snap = await page.locator('body').ariaSnapshot();
    writeFileSync(join(outDir, `${t.name}-snapshot.txt`), snap);

    // Full-page screenshot
    const shot = await page.screenshot({ fullPage: true });
    writeFileSync(join(outDir, `${t.name}-screenshot.png`), shot);

    const meta = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
    }));
    process.stdout.write(
      `  snapshot: ${snap.length} chars | screenshot: ${shot.length} bytes | page: ${meta.width}x${meta.height}\n`,
    );
  }

  await browser.close();
}

capture().catch((err) => {
  process.stderr.write(`capture failed: ${err.stack ?? err.message ?? err}\n`);
  process.exit(1);
});
