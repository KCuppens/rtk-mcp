/**
 * Savings telemetry — writes one JSON line per filtered tool call.
 *
 * Format is deliberately simple so downstream tools (`jq`, a future
 * `rtk gain --mcp` command, etc.) can consume it without a parser.
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface TelemetryEntry {
  ts: string; // ISO 8601
  tool: string;
  rawSize: number;
  filteredSize: number;
  savingsPct: number;
  note?: string;
}

export class Telemetry {
  private logPath?: string;
  private inited = false;

  constructor(logPath?: string) {
    this.logPath = logPath;
  }

  record(entry: Omit<TelemetryEntry, 'ts'>): void {
    if (!this.logPath) return;

    if (!this.inited) {
      try {
        mkdirSync(dirname(this.logPath), { recursive: true });
      } catch {
        // Ignore — mkdir race is harmless; write below will surface real errors.
      }
      this.inited = true;
    }

    const line: TelemetryEntry = { ts: new Date().toISOString(), ...entry };
    try {
      appendFileSync(this.logPath, JSON.stringify(line) + '\n');
    } catch (err) {
      // Never let telemetry failure break the proxy path.
      process.stderr.write(
        `rtk-mcp: telemetry write failed: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
  }
}
