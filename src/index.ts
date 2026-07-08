/**
 * Public API for programmatic use.
 *
 * Most users will invoke rtk-mcp via the CLI (as an MCP server registered
 * in Claude Code). Programmatic use is supported for tests and for
 * composing rtk-mcp with other Node processes.
 */

export { Proxy } from './proxy.js';
export { loadConfig, defaultConfigPath } from './config.js';
export { makeScreenshotFilter } from './filters/screenshot.js';
export { makeSnapshotFilter } from './filters/snapshot.js';
export { Telemetry } from './telemetry.js';
export type {
  Filter,
  FilterContext,
  FilterOutcome,
  ToolContent,
  ToolCallResult,
  JsonRpcMessage,
} from './types.js';
export type {
  RtkMcpConfig,
  TargetConfig,
  ScreenshotFilterConfig,
  SnapshotFilterConfig,
} from './config.js';
