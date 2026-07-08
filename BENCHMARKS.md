# Benchmarks

Real fixtures captured from `https://example.com` and `https://playwright.dev/docs/intro` via a headless Chromium. Fixtures live in `bench/fixtures/`, benchmark harness in `bench/run.mjs`.

## Reproducing

```bash
# Capture fresh fixtures (requires Playwright chromium)
node bench/capture.mjs

# Run the benchmark
npm run bench
```

The benchmark exits non-zero if the default config produces a quality regression (dropped interactive element, orphaned indent, or image decode failure).

## Results

### Snapshot filter

| Fixture | Config | Raw | Filtered | Savings | Quality |
|---|---|---|---|---|---|
| example.com | default (separator only) | 0.23 KB | 0.23 KB | 0.0% | PASS |
| example.com | aggressive (adds region) | 0.23 KB | 0.23 KB | 0.0% | PASS |
| playwright docs | default (separator only) | 19.49 KB | 19.49 KB | 0.0% | PASS |
| playwright docs | aggressive (adds region) | 19.49 KB | 19.38 KB | 0.6% | **FAIL — drops a link** |

**Honest finding**: structural role-pruning has diminishing returns on well-formed a11y trees. Neither fixture had significant `separator` role usage. Adding `region` to `dropRoles` saves 0.6% on the docs fixture but drops one interactive link — the reason the filter's safety rail exists.

**Interactive element preservation (all configs)**: buttons `15→15`, links `126→126` (default) or `126→125` (aggressive — FAIL), tabs `18→18`.

**Fixture caveat**: these were captured via `page.locator('body').ariaSnapshot()`, which does NOT emit `[ref=eN]` markers. The real Playwright MCP `browser_snapshot` response format DOES include refs, which adds ~10 chars per element. Ref-heavy responses may score a few percent better on structural pruning.

**When snapshot pruning wins**: when the target application uses many decorative `separator` regions (design systems, complex form layouts). The 0.6% aggressive-config number is a floor for docs pages, not a ceiling.

### Screenshot filter

| Fixture | Raw | Filtered | LLM tokens saved | Disk saved | Quality |
|---|---|---|---|---|---|
| example.com | 1280×800 PNG (16.0 KB / ~1365 tok) | 1024×640 WebP (5.7 KB / ~874 tok) | **36.0%** | 64.6% | PASS |
| playwright docs | 1280×5435 PNG (545.2 KB / ~1568 tok) | 241×1023 WebP (14.4 KB / ~329 tok) | **79.0%** | 97.4% | PASS |

**Configuration**: `maxLongEdge=1024`, `format=webp`, `quality=85`.

**Honest finding**: the screenshot filter is the real win. Playwright's docs page hits the LLM per-image token cap (1568) at native 1280×5435 dimensions. Downscaling to a 1024px long edge drops it to ~329 tokens with no quality loss for typical UI reading.

**Quality gate**: filtered image must decode, dimensions must not exceed configured `maxLongEdge`, image must remain at least 100×100 to prevent over-shrinking.

**Format nuance**: LLM tokens are dimension-based, not file-size-based. Downscale is the token lever; format (WebP/PNG/JPEG) affects only disk/bandwidth. The 97.4% disk savings on the docs fixture is nice for local artifacts but doesn't affect LLM tokens.

## LLM token estimation formula

Rough Claude vision heuristic (validate against your own model card):

```
tokens ≈ min(1568, (width × height) / 750)
```

Cap at 1568 for high-res images. Small images below ~350×350 use fewer tokens proportionally.

## What the benchmark does NOT test

- **End-to-end proxy behavior against a live Playwright MCP server.** The filters are validated in isolation. Wiring through JSON-RPC is unit-tested only for the routing layer (see `tests/`).
- **Real MCP snapshot format with refs.** Fixtures were captured via `page.ariaSnapshot()`, which is a subset of what Playwright MCP emits.
- **Agent success rate under filtering.** True quality validation would require running an evaluation suite where an agent completes tasks with and without rtk-mcp, comparing pass rates. That's a downstream project.
- **`WebFetch` / `WebSearch`.** Not filtered by rtk-mcp yet.
- **Cross-page fixtures.** Only 2 pages tested. Adding fixtures for e-commerce, forms, SPA-heavy pages would strengthen the snapshot filter's numbers.

## Extending the benchmark

Add a new URL to `bench/capture.mjs` targets, rerun capture, and `run.mjs` picks it up automatically. The quality gates apply uniformly.
