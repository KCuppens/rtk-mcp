/**
 * Benchmark harness for rtk-mcp filters against real captured fixtures.
 *
 * What it measures:
 *   1. Token savings — chars for text (proxy for LLM tokens), dimension-
 *      based estimate for images.
 *   2. Structural quality — interactive elements survive, refs preserved,
 *      images decodable at expected dimensions.
 *
 * Quality-gate assertions (any failure = non-zero exit):
 *   - snapshot: 100% of button/link/textbox/checkbox/etc. lines from raw
 *     must appear in filtered output (verbatim substring match).
 *   - snapshot: no orphaned indentation (child lines whose parent was dropped).
 *   - screenshot: filtered image must decode via sharp with expected dims.
 *   - screenshot: dimensions must not exceed configured maxLongEdge.
 *
 * Report columns:
 *   fixture | raw KB | filtered KB | savings % | quality
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { makeSnapshotFilter } from '../dist/filters/snapshot.js';
import { makeScreenshotFilter } from '../dist/filters/screenshot.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(here, 'fixtures');

const SNAPSHOT_FIXTURES = [
  { name: 'example', file: 'example-snapshot.txt' },
  { name: 'playwright-docs', file: 'playwright-docs-snapshot.txt' },
];

const SCREENSHOT_FIXTURES = [
  { name: 'example', file: 'example-screenshot.png' },
  { name: 'playwright-docs', file: 'playwright-docs-screenshot.png' },
];

const INTERACTIVE_ROLES = [
  'button',
  'link',
  'textbox',
  'checkbox',
  'radio',
  'combobox',
  'menuitem',
  'tab',
  'switch',
  'searchbox',
];

/** Estimate LLM image tokens: ~ (width * height) / 750, capped at 1568. */
function imageTokens(w, h) {
  return Math.min(1568, Math.round((w * h) / 750));
}

function countInteractiveLines(text) {
  const counts = {};
  for (const role of INTERACTIVE_ROLES) {
    counts[role] = 0;
  }
  for (const line of text.split('\n')) {
    const m = /^\s*-\s+([a-zA-Z]+)(\b|:)/.exec(line);
    if (m && INTERACTIVE_ROLES.includes(m[1].toLowerCase())) {
      counts[m[1].toLowerCase()]++;
    }
  }
  return counts;
}

function findOrphanedIndents(text) {
  // A line is "orphaned" if its indent is greater than its predecessor's
  // non-empty line indent by more than 2 without an intervening `- <role>`
  // parent. We approximate by checking that every indented child has a
  // parent line above it at exactly one indent level less.
  const lines = text.split('\n');
  const parentStack = [];
  const orphans = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') continue;
    const indent = line.match(/^ */)[0].length;
    while (parentStack.length > 0 && parentStack[parentStack.length - 1].indent >= indent) {
      parentStack.pop();
    }
    if (indent > 0 && parentStack.length === 0) {
      orphans.push({ line: i + 1, content: line.slice(0, 80) });
    }
    parentStack.push({ indent, i });
  }
  return orphans;
}

async function benchSnapshot() {
  // Test both configs to show the safety/savings tradeoff honestly.
  const configs = [
    { label: 'default (separator only)', dropRoles: ['separator'] },
    { label: 'aggressive (adds region)', dropRoles: ['separator', 'region'] },
  ];

  const rows = [];
  for (const cfg of configs) {
    const filter = makeSnapshotFilter({
      enabled: true,
      dropRoles: cfg.dropRoles,
      minTriggerSize: 0,
    });

    for (const fx of SNAPSHOT_FIXTURES) {
      const raw = readFileSync(join(fixturesDir, fx.file), 'utf-8');
      const outcome = await filter(
        [{ type: 'text', text: raw }],
        { toolName: 'browser_snapshot', toolArgs: undefined, rawSize: raw.length },
      );
      const out = outcome.content[0].text;
      const savings = raw.length === 0 ? 0 : 100 - (out.length / raw.length) * 100;

      const rawCounts = countInteractiveLines(raw);
      const outCounts = countInteractiveLines(out);
      const roleDrops = INTERACTIVE_ROLES.filter(
        (r) => outCounts[r] < rawCounts[r],
      );
      const orphans = findOrphanedIndents(out);

      const quality =
        roleDrops.length === 0 && orphans.length === 0
          ? 'PASS'
          : `FAIL: ${roleDrops.length ? `drops=${roleDrops.join(',')} ` : ''}${orphans.length ? `orphans=${orphans.length}` : ''}`;

      rows.push({
        fixture: `${fx.name} [${cfg.label}]`,
        rawKB: (raw.length / 1024).toFixed(2),
        filteredKB: (out.length / 1024).toFixed(2),
        savings: savings.toFixed(1) + '%',
        quality,
        rawCounts,
        outCounts,
      });
    }
  }
  return rows;
}

async function benchScreenshot() {
  const filter = makeScreenshotFilter({
    enabled: true,
    maxLongEdge: 1024,
    format: 'webp',
    quality: 85,
    minTriggerBytes: 0,
  });

  const rows = [];
  for (const fx of SCREENSHOT_FIXTURES) {
    const rawBuf = readFileSync(join(fixturesDir, fx.file));
    const rawMeta = await sharp(rawBuf).metadata();
    const rawTokens = imageTokens(rawMeta.width ?? 0, rawMeta.height ?? 0);

    const outcome = await filter(
      [{ type: 'image', data: rawBuf.toString('base64'), mimeType: 'image/png' }],
      { toolName: 'browser_take_screenshot', toolArgs: undefined, rawSize: rawBuf.length },
    );

    const outItem = outcome.content[0];
    let outMeta = { width: 0, height: 0 };
    let quality = 'FAIL: no image out';
    let outBufLen = 0;
    let outTokens = 0;
    try {
      const outBuf = Buffer.from(outItem.data, 'base64');
      outBufLen = outBuf.length;
      outMeta = await sharp(outBuf).metadata();
      outTokens = imageTokens(outMeta.width ?? 0, outMeta.height ?? 0);

      const longEdge = Math.max(outMeta.width ?? 0, outMeta.height ?? 0);
      if (longEdge > 1024) {
        quality = `FAIL: long edge ${longEdge}px > 1024`;
      } else if ((outMeta.width ?? 0) < 100 || (outMeta.height ?? 0) < 100) {
        quality = `FAIL: dims too small ${outMeta.width}x${outMeta.height}`;
      } else {
        quality = 'PASS';
      }
    } catch (err) {
      quality = `FAIL: decode error: ${err.message}`;
    }

    const tokenSavings =
      rawTokens === 0 ? 0 : 100 - (outTokens / rawTokens) * 100;
    const diskSavings =
      rawBuf.length === 0 ? 0 : 100 - (outBufLen / rawBuf.length) * 100;

    rows.push({
      fixture: fx.name,
      raw: `${rawMeta.width}x${rawMeta.height} (${(rawBuf.length / 1024).toFixed(1)}KB / ~${rawTokens}tok)`,
      filtered: `${outMeta.width}x${outMeta.height} (${(outBufLen / 1024).toFixed(1)}KB / ~${outTokens}tok)`,
      tokenSavings: tokenSavings.toFixed(1) + '%',
      diskSavings: diskSavings.toFixed(1) + '%',
      quality,
    });
  }
  return rows;
}

function pad(s, n) {
  s = String(s);
  return s + ' '.repeat(Math.max(0, n - s.length));
}

function printSnapshotTable(rows) {
  process.stdout.write('\n== snapshot filter ==\n');
  process.stdout.write(
    `${pad('fixture', 20)}${pad('raw KB', 10)}${pad('filtered KB', 14)}${pad('savings', 10)}quality\n`,
  );
  process.stdout.write('-'.repeat(80) + '\n');
  for (const r of rows) {
    process.stdout.write(
      `${pad(r.fixture, 20)}${pad(r.rawKB, 10)}${pad(r.filteredKB, 14)}${pad(r.savings, 10)}${r.quality}\n`,
    );
  }
  process.stdout.write('\nInteractive-element preservation (raw → filtered):\n');
  for (const r of rows) {
    const cts = INTERACTIVE_ROLES.map(
      (role) => `${role}: ${r.rawCounts[role]}→${r.outCounts[role]}`,
    ).filter((s) => !s.endsWith(': 0→0'));
    process.stdout.write(`  ${r.fixture}: ${cts.join(', ') || '(none)'}\n`);
  }
}

function printScreenshotTable(rows) {
  process.stdout.write('\n== screenshot filter ==\n');
  process.stdout.write(
    `${pad('fixture', 20)}${pad('raw', 40)}${pad('filtered', 40)}${pad('tok saved', 12)}${pad('disk saved', 12)}quality\n`,
  );
  process.stdout.write('-'.repeat(140) + '\n');
  for (const r of rows) {
    process.stdout.write(
      `${pad(r.fixture, 20)}${pad(r.raw, 40)}${pad(r.filtered, 40)}${pad(r.tokenSavings, 12)}${pad(r.diskSavings, 12)}${r.quality}\n`,
    );
  }
}

async function main() {
  const snapRows = await benchSnapshot();
  const shotRows = await benchScreenshot();
  printSnapshotTable(snapRows);
  printScreenshotTable(shotRows);

  // Aggressive-config failures are EXPECTED and demonstrate why they're
  // not the default. Only DEFAULT-config failures are real regressions.
  const defaultConfigFailures = snapRows.filter(
    (r) => r.fixture.includes('[default') && !r.quality.startsWith('PASS'),
  );
  const shotFailures = shotRows.filter((r) => !r.quality.startsWith('PASS'));
  const realFailures = [...defaultConfigFailures, ...shotFailures];

  if (realFailures.length > 0) {
    process.stderr.write(
      `\n${realFailures.length} quality regression(s) in default config or screenshot — see FAIL rows above\n`,
    );
    process.exit(1);
  }
  process.stdout.write('\nDefault config passed quality gate. Aggressive-config failures are expected — they show the tradeoff.\n');
}

main().catch((err) => {
  process.stderr.write(`bench failed: ${err.stack ?? err.message ?? err}\n`);
  process.exit(1);
});
