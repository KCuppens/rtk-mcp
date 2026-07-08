/**
 * Core proxy. Spawns the target MCP server as a child, pipes stdio in
 * both directions, intercepts `tools/call` responses and passes them
 * through the configured filter pipeline.
 *
 * Design decisions:
 *   - Line-based JSON-RPC parsing. MCP over stdio is newline-delimited.
 *   - Filters run per-tool. Unknown tools passthrough with zero overhead.
 *   - On any filter throw, the raw response is forwarded — the proxy is
 *     never allowed to break the tool.
 *   - Requests (client→server) are forwarded verbatim. We only inspect
 *     responses.
 */

import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { RtkMcpConfig } from './config.js';
import type {
  Filter,
  JsonRpcMessage,
  ToolCallResult,
  ToolContent,
} from './types.js';
import { makeScreenshotFilter } from './filters/screenshot.js';
import { makeSnapshotFilter } from './filters/snapshot.js';
import { Telemetry } from './telemetry.js';

/** Map of MCP tool name → filter. */
type FilterMap = Map<string, Filter>;

export interface ProxyOptions {
  config: RtkMcpConfig;
  /** Where to read incoming JSON-RPC (defaults to process.stdin). */
  stdin?: NodeJS.ReadableStream;
  /** Where to write outgoing JSON-RPC (defaults to process.stdout). */
  stdout?: NodeJS.WritableStream;
  /** Where to log warnings (defaults to process.stderr). */
  stderr?: NodeJS.WritableStream;
}

export class Proxy {
  private cfg: RtkMcpConfig;
  private stdin: NodeJS.ReadableStream;
  private stdout: NodeJS.WritableStream;
  private stderr: NodeJS.WritableStream;
  private child: ChildProcessWithoutNullStreams | null = null;
  private filters: FilterMap = new Map();
  private telemetry: Telemetry;
  /** Requests we've seen, so we can look up which tool a response is for. */
  private pendingCalls = new Map<string | number, string>();

  constructor(opts: ProxyOptions) {
    this.cfg = opts.config;
    this.stdin = opts.stdin ?? process.stdin;
    this.stdout = opts.stdout ?? process.stdout;
    this.stderr = opts.stderr ?? process.stderr;
    this.telemetry = new Telemetry(this.cfg.telemetry?.logPath);
    this.buildFilters();
  }

  private buildFilters(): void {
    const f = this.cfg.filters ?? {};

    const shot = f.browser_take_screenshot;
    if (shot && typeof shot === 'object' && (shot as any).enabled) {
      this.filters.set(
        'browser_take_screenshot',
        makeScreenshotFilter(shot as any),
      );
    }

    const snap = f.browser_snapshot;
    if (snap && typeof snap === 'object' && (snap as any).enabled) {
      this.filters.set('browser_snapshot', makeSnapshotFilter(snap as any));
    }
  }

  start(): void {
    const { command, args = [], env = {} } = this.cfg.target;
    this.child = spawn(command, args, {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    // Forward child stderr to our stderr — surfaces MCP server errors.
    this.child.stderr.on('data', (chunk) => {
      this.stderr.write(chunk);
    });

    this.child.on('exit', (code, signal) => {
      this.stderr.write(
        `rtk-mcp: target MCP server exited (code=${code}, signal=${signal})\n`,
      );
      process.exit(code ?? 1);
    });

    // Client → child: verbatim forwarding, but track tools/call requests
    // so we know which tool a response corresponds to.
    createInterface({ input: this.stdin }).on('line', (line) => {
      if (!line) return;
      this.forwardClientLine(line);
    });

    // Child → client: intercept results.
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      if (!line) return;
      void this.handleServerLine(line);
    });
  }

  private forwardClientLine(line: string): void {
    try {
      const msg = JSON.parse(line) as JsonRpcMessage;
      if (msg.method === 'tools/call' && msg.id !== undefined) {
        const params = msg.params as { name?: string } | undefined;
        if (params?.name) {
          this.pendingCalls.set(msg.id, params.name);
        }
      }
    } catch {
      // Not JSON — forward anyway; the target may accept it.
    }
    this.child!.stdin.write(line + '\n');
  }

  private async handleServerLine(line: string): Promise<void> {
    let msg: JsonRpcMessage;
    try {
      msg = JSON.parse(line) as JsonRpcMessage;
    } catch {
      // Not JSON — forward unchanged.
      this.stdout.write(line + '\n');
      return;
    }

    // Only intercept responses to tools/call we tracked.
    const id = msg.id;
    if (id === undefined || !this.pendingCalls.has(id) || !msg.result) {
      this.stdout.write(line + '\n');
      return;
    }

    const toolName = this.pendingCalls.get(id)!;
    this.pendingCalls.delete(id);

    const filter = this.filters.get(toolName);
    if (!filter) {
      this.stdout.write(line + '\n');
      return;
    }

    // Apply filter with fallback: any throw → forward raw.
    try {
      const result = msg.result as ToolCallResult;
      const content = result?.content;
      if (!Array.isArray(content)) {
        this.stdout.write(line + '\n');
        return;
      }

      const rawSize = totalSize(content);
      const outcome = await filter(content, {
        toolName,
        toolArgs: undefined,
        rawSize,
      });

      const filteredResult: ToolCallResult = { ...result, content: outcome.content };
      const filteredMsg = { ...msg, result: filteredResult };
      const filteredSize = totalSize(outcome.content);
      const savingsPct =
        rawSize === 0 ? 0 : 100 - (filteredSize / rawSize) * 100;

      this.stdout.write(JSON.stringify(filteredMsg) + '\n');

      if (outcome.changed) {
        this.telemetry.record({
          tool: toolName,
          rawSize,
          filteredSize,
          savingsPct,
          note: outcome.note,
        });
      }
    } catch (err) {
      this.stderr.write(
        `rtk-mcp: filter for ${toolName} threw: ${err instanceof Error ? err.message : String(err)} — passthrough\n`,
      );
      this.stdout.write(line + '\n');
    }
  }
}

function totalSize(content: ToolContent[]): number {
  let n = 0;
  for (const item of content) {
    if (item.type === 'text') n += item.text.length;
    else if (item.type === 'image') n += item.data.length;
    else if (item.type === 'resource') {
      n += (item.resource.text?.length ?? 0) + (item.resource.blob?.length ?? 0);
    }
  }
  return n;
}
