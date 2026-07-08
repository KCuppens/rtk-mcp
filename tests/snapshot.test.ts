/**
 * Snapshot filter unit tests.
 *
 * Fixture is a hand-shaped a11y snapshot in Playwright's line format —
 * good enough to validate the pruning logic. Real-shape validation
 * belongs in end-to-end tests against a running Playwright MCP server.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSnapshotFilter } from '../src/filters/snapshot.js';

const FIXTURE = `
- generic:
  - navigation "Main":
    - link "Home"
    - link "Docs"
    - separator [ref=e5]
    - link "Blog"
  - main:
    - heading "Login" [level=1]
    - form:
      - textbox "Email" [ref=e12]
      - textbox "Password" [ref=e13]
      - button "Log in" [ref=e14]
    - separator [ref=e20]:
      - text: "should be pruned with its children"
      - text: "since separator drops the subtree"
  - contentinfo "Footer":
    - text: "© 2026"
`.trim();

test('snapshot filter drops separator role and its subtree', async () => {
  const filter = makeSnapshotFilter({
    enabled: true,
    dropRoles: ['separator'],
    minTriggerSize: 0,
  });

  const outcome = await filter(
    [{ type: 'text', text: FIXTURE }],
    { toolName: 'browser_snapshot', toolArgs: undefined, rawSize: FIXTURE.length },
  );

  assert.equal(outcome.changed, true, 'filter must report change');
  const out = (outcome.content[0] as { type: 'text'; text: string }).text;
  assert.ok(!out.includes('separator'), 'separator lines must be dropped');
  assert.ok(!out.includes('should be pruned'), 'separator children must be pruned');
  assert.ok(out.includes('button "Log in"'), 'interactive element must survive');
  assert.ok(out.includes('link "Home"'), 'links must survive');
});

test('snapshot filter refuses to drop interactive roles even if configured', async () => {
  const filter = makeSnapshotFilter({
    enabled: true,
    dropRoles: ['button', 'link'],
    minTriggerSize: 0,
  });

  const outcome = await filter(
    [{ type: 'text', text: FIXTURE }],
    { toolName: 'browser_snapshot', toolArgs: undefined, rawSize: FIXTURE.length },
  );

  const out = (outcome.content[0] as { type: 'text'; text: string }).text;
  assert.ok(out.includes('button "Log in"'), 'button must survive misconfig');
  assert.ok(out.includes('link "Home"'), 'link must survive misconfig');
});

test('snapshot filter passthrough when input is under minTriggerSize', async () => {
  const filter = makeSnapshotFilter({
    enabled: true,
    dropRoles: ['separator'],
    minTriggerSize: 10_000,
  });

  const outcome = await filter(
    [{ type: 'text', text: FIXTURE }],
    { toolName: 'browser_snapshot', toolArgs: undefined, rawSize: FIXTURE.length },
  );

  assert.equal(outcome.changed, false, 'small input must passthrough');
  assert.equal(
    (outcome.content[0] as { type: 'text'; text: string }).text,
    FIXTURE,
    'passthrough must be byte-identical',
  );
});

test('snapshot filter savings against fixture is meaningful', async () => {
  const filter = makeSnapshotFilter({
    enabled: true,
    dropRoles: ['separator'],
    minTriggerSize: 0,
  });

  const outcome = await filter(
    [{ type: 'text', text: FIXTURE }],
    { toolName: 'browser_snapshot', toolArgs: undefined, rawSize: FIXTURE.length },
  );

  const rawLen = FIXTURE.length;
  const outLen = (outcome.content[0] as { type: 'text'; text: string }).text.length;
  const savings = 100 - (outLen / rawLen) * 100;
  assert.ok(savings > 15, `expected >15% savings on this fixture, got ${savings.toFixed(1)}%`);
});
