/**
 * Config loading. Users configure rtk-mcp via TOML at
 * `~/.config/rtk-mcp/config.toml` (or `RTK_MCP_CONFIG` env var).
 *
 * The `target` section names the MCP server we wrap. Filters are enabled
 * per-tool with per-tool options.
 */

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import toml from 'toml';

export interface TargetConfig {
  /** Command to spawn the wrapped MCP server. */
  command: string;
  /** Arguments to the command. */
  args?: string[];
  /** Environment overrides for the child. */
  env?: Record<string, string>;
}

export interface SnapshotFilterConfig {
  enabled: boolean;
  /** Drop role= values from the a11y tree (e.g. ['region','separator']). */
  dropRoles?: string[];
  /** Max character length before the filter kicks in. */
  minTriggerSize?: number;
}

export interface ScreenshotFilterConfig {
  enabled: boolean;
  /** Downscale so the long edge is at most this many px. Default: 1024. */
  maxLongEdge?: number;
  /**
   * Convert output to this format after downscaling.
   * PNG preserves text edges; JPEG is smaller-on-disk (but LLM tokens are
   * dimension-based — format matters for the human, not the LLM).
   */
  format?: 'png' | 'jpeg' | 'webp';
  /** JPEG/WebP quality 1–100. Default: 85. */
  quality?: number;
  /** Skip if raw image is smaller than this many bytes. Default: 20_000. */
  minTriggerBytes?: number;
}

export interface RtkMcpConfig {
  target: TargetConfig;
  filters: {
    browser_snapshot?: SnapshotFilterConfig;
    browser_take_screenshot?: ScreenshotFilterConfig;
    /** Add other tools as filters are implemented. */
    [tool: string]: unknown;
  };
  telemetry?: {
    /** Path to a JSON-lines log of savings per invocation. */
    logPath?: string;
  };
}

export function defaultConfigPath(): string {
  return (
    process.env.RTK_MCP_CONFIG ||
    join(homedir(), '.config', 'rtk-mcp', 'config.toml')
  );
}

export function loadConfig(path?: string): RtkMcpConfig {
  const p = path || defaultConfigPath();
  const raw = readFileSync(p, 'utf-8');
  const parsed = toml.parse(raw) as RtkMcpConfig;
  validateConfig(parsed, p);
  return parsed;
}

function validateConfig(cfg: RtkMcpConfig, path: string): void {
  if (!cfg.target?.command) {
    throw new Error(
      `rtk-mcp config at ${path} is missing [target].command — cannot proxy without a wrapped server.`,
    );
  }
}
