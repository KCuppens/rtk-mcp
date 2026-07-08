/**
 * browser_snapshot filter.
 *
 * Playwright's a11y-tree snapshots are line-oriented YAML-ish text. Each
 * line looks like:
 *
 *   - button "Log in" [ref=e42]
 *   - text: "Welcome"
 *   - separator [ref=e97]
 *   - region "Sidebar" [ref=e12]:
 *     - link "Home"
 *
 * We prune configurable roles (defaults: `separator`, `region` when the
 * region has no children besides landmarks). Interactive elements
 * (button, link, textbox, checkbox, etc.) are ALWAYS preserved.
 *
 * Fallback: on any parse anomaly, return the raw snapshot unchanged.
 */

import type { Filter, ToolContent } from '../types.js';
import type { SnapshotFilterConfig } from '../config.js';

const NEVER_DROP = new Set([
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
  'slider',
  'spinbutton',
  'listbox',
  'option',
  'menu',
  'form',
  'dialog',
  'heading',
]);

const DEFAULT_DROP_ROLES = ['separator'];

/** Match `- <role> ...` at any indentation. */
const ROLE_LINE = /^(\s*)-\s+([a-zA-Z]+)(\b|:)/;

export function makeSnapshotFilter(cfgIn: SnapshotFilterConfig): Filter {
  const dropRoles = new Set(cfgIn.dropRoles ?? DEFAULT_DROP_ROLES);
  const minTriggerSize = cfgIn.minTriggerSize ?? 4_000;

  // Refuse to drop interactive roles even if the user configured them.
  for (const role of dropRoles) {
    if (NEVER_DROP.has(role)) {
      dropRoles.delete(role);
    }
  }

  return async (content, _ctx) => {
    let changed = false;
    const notes: string[] = [];

    const out: ToolContent[] = content.map((item) => {
      if (item.type !== 'text') return item;
      if (item.text.length < minTriggerSize) return item;

      try {
        const { filtered, droppedLines } = pruneSnapshot(item.text, dropRoles);
        if (droppedLines > 0) {
          changed = true;
          notes.push(
            `pruned ${droppedLines} lines (${item.text.length}→${filtered.length} chars)`,
          );
        }
        return { type: 'text', text: filtered };
      } catch (err) {
        notes.push(
          `snapshot parse anomaly: ${err instanceof Error ? err.message : String(err)} — passthrough`,
        );
        return item;
      }
    });

    return {
      content: out,
      changed,
      note: notes.length ? notes.join('; ') : undefined,
    };
  };
}

interface PruneResult {
  filtered: string;
  droppedLines: number;
}

/**
 * Drop lines whose top-level role is in `dropRoles`, along with their
 * indented children (recursive via indent tracking).
 */
function pruneSnapshot(input: string, dropRoles: Set<string>): PruneResult {
  const lines = input.split('\n');
  const kept: string[] = [];
  let dropped = 0;

  let dropIndent: number | null = null;

  for (const line of lines) {
    // If we're inside a drop block, keep dropping until indent returns.
    if (dropIndent !== null) {
      const indent = leadingSpaces(line);
      if (line.trim() === '' || indent > dropIndent) {
        dropped++;
        continue;
      }
      dropIndent = null;
    }

    const m = ROLE_LINE.exec(line);
    if (m) {
      const role = m[2].toLowerCase();
      if (dropRoles.has(role)) {
        dropped++;
        dropIndent = leadingSpaces(line);
        continue;
      }
    }
    kept.push(line);
  }

  return { filtered: kept.join('\n'), droppedLines: dropped };
}

function leadingSpaces(line: string): number {
  let i = 0;
  while (i < line.length && line[i] === ' ') i++;
  return i;
}
