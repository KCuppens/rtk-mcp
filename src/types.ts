/**
 * Shared types for rtk-mcp.
 *
 * The proxy speaks MCP's JSON-RPC on both sides:
 *   Claude Code  <──stdio──>  rtk-mcp  <──stdio──>  target MCP server
 *
 * We only care about `tools/call` responses; everything else is forwarded
 * verbatim.
 */

/** A raw MCP JSON-RPC message (subset of what we inspect). */
export interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** MCP content items inside a tool response. */
export type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'resource'; resource: { uri: string; text?: string; blob?: string } };

/** Response shape from an MCP `tools/call` result. */
export interface ToolCallResult {
  content: ToolContent[];
  isError?: boolean;
}

/** Info a filter needs to decide what to do. */
export interface FilterContext {
  toolName: string;
  toolArgs: unknown;
  /** Absolute character length of the raw response before filtering. */
  rawSize: number;
}

/** Filter output alongside diagnostic info. */
export interface FilterOutcome {
  content: ToolContent[];
  /** True if the filter changed the payload; false if passthrough. */
  changed: boolean;
  /** Human-readable note appended to logs / telemetry. */
  note?: string;
}

export type Filter = (
  content: ToolContent[],
  ctx: FilterContext,
) => Promise<FilterOutcome>;
