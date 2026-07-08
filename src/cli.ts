#!/usr/bin/env node
/**
 * rtk-mcp CLI entrypoint.
 *
 * Usage:
 *   rtk-mcp                       # use default config path
 *   rtk-mcp --config <path>       # explicit config
 *   rtk-mcp --show                # print resolved config and exit
 *   rtk-mcp --version
 *
 * When configured as an MCP server in Claude Code, rtk-mcp reads
 * JSON-RPC on stdin and writes to stdout.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadConfig, defaultConfigPath } from './config.js';
import { Proxy } from './proxy.js';

function parseArgs(argv: string[]): {
  configPath?: string;
  show?: boolean;
  version?: boolean;
  help?: boolean;
} {
  const out: { configPath?: string; show?: boolean; version?: boolean; help?: boolean } = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config' || a === '-c') out.configPath = argv[++i];
    else if (a === '--show') out.show = true;
    else if (a === '--version' || a === '-v') out.version = true;
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

function pkgVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf-8'));
    return pkg.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

function printHelp(): void {
  process.stdout.write(
    [
      'rtk-mcp — MCP proxy that filters oversized tool responses.',
      '',
      'Usage:',
      '  rtk-mcp                       Start proxy using default config',
      '  rtk-mcp --config <path>       Use explicit config file',
      '  rtk-mcp --show                Print resolved config and exit',
      '  rtk-mcp --version             Print version and exit',
      '',
      `Default config: ${defaultConfigPath()}`,
      'Env: RTK_MCP_CONFIG=/path/to/config.toml',
      '',
      'Docs: https://github.com/KCuppens/rtk-mcp',
      '',
    ].join('\n'),
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    return;
  }
  if (args.version) {
    process.stdout.write(`rtk-mcp ${pkgVersion()}\n`);
    return;
  }

  let cfg;
  try {
    cfg = loadConfig(args.configPath);
  } catch (err) {
    process.stderr.write(
      `rtk-mcp: failed to load config: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.stderr.write(`See ${defaultConfigPath()} — example at examples/config.toml\n`);
    process.exit(2);
  }

  if (args.show) {
    process.stdout.write(JSON.stringify(cfg, null, 2) + '\n');
    return;
  }

  const proxy = new Proxy({ config: cfg });
  proxy.start();
}

main().catch((err) => {
  process.stderr.write(
    `rtk-mcp: fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`,
  );
  process.exit(1);
});
