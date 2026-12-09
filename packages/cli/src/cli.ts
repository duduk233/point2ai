import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  BatchStore,
  copyToClipboard,
  createHubServer,
  resolveHubConfig,
} from '@point2ai/hub';
import { startMcpStdioServer } from '@point2ai/mcp';
import {
  formatBatchListMarkdown,
  formatBatchMarkdown,
  type AnnotationMode,
} from '@point2ai/protocol';

const execFileAsync = promisify(execFile);

export interface CliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

const DEFAULT_IO: CliIo = {
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
};

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const VALUE_FLAGS = new Set(['port', 'limit', 'mode']);

export function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '-h') {
      flags.help = true;
      continue;
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }

    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      const key = arg.slice(2, eqIdx);
      const val = arg.slice(eqIdx + 1);
      flags[key] = val;
      continue;
    }

    const key = arg.slice(2);
    const next = argv[i + 1];
    if (VALUE_FLAGS.has(key) && next !== undefined && !next.startsWith('-')) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }

  return { positionals, flags };
}

function getHelpText(): string {
  return `point2ai — Cross-stack in-place UI annotation CLI

Usage:
  point2ai <command> [options]

Commands:
  start [--port 4242]                     Start the local Hub HTTP server
  status [--port 4242]                    Show Hub health and local batch summary
  capture [--interactive|--window|--full] Capture screenshot (macOS) & open Annotator
  annotate [imagePath]                    Open Annotator (optionally staging an image)
  latest [--json] [--only-open] [--copy]  Print the latest annotation batch
  list [--limit 10] [--open] [--mode web|image]  List recorded annotation batches
  show <id> [--json]                      Show a specific batch by ID
  resolve [id]                            Mark a batch (or latest open) as resolved
  mcp                                     Start the stdio JSON-RPC MCP server
  help                                    Show this help message`;
}

function resolvePortFlag(flags: Record<string, string | boolean>, fallbackPort: number): number {
  const raw = flags.port;
  if (typeof raw === 'string') {
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n) && n > 0 && n <= 65535) {
      return n;
    }
  }
  return fallbackPort;
}

function resolveModeFlag(flags: Record<string, string | boolean>): AnnotationMode | undefined {
  const raw = flags.mode;
  return raw === 'web' || raw === 'image' ? raw : undefined;
}

async function checkHubHealth(
  port: number,
): Promise<{ ok: boolean; port: number; homeDir: string; openCount: number } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(1000),
    });
    if (!res.ok) return null;
    return (await res.json()) as {
      ok: boolean;
      port: number;
      homeDir: string;
      openCount: number;
    };
  } catch {
    return null;
  }
}

async function ensureHubRunning(port: number): Promise<void> {
  if (await checkHubHealth(port)) {
    return;
  }

  const cliEntry = fileURLToPath(new URL('./index.js', import.meta.url));
  const child = spawn(process.execPath, [cliEntry, 'start', '--port', String(port)], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  child.unref();

  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (await checkHubHealth(port)) {
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  throw new Error(`Timed out waiting for point2ai Hub to listen on 127.0.0.1:${port}`);
}

async function openUrlInBrowser(url: string, io: CliIo): Promise<void> {
  try {
    if (process.platform === 'darwin') {
      await execFileAsync('open', [url]);
      return;
    }
    if (process.platform === 'linux') {
      await execFileAsync('xdg-open', [url]);
      return;
    }
    if (process.platform === 'win32') {
      await execFileAsync('cmd', ['/c', 'start', '', url]);
      return;
    }
  } catch {
    io.stderr(`Could not open browser automatically. Open manually: ${url}`);
  }
}

async function stageImageFileToHub(
  port: number,
  filePath: string,
  label?: string,
): Promise<{ stageId: string; url: string }> {
  const bytes = await fs.readFile(filePath);
  const res = await fetch(`http://127.0.0.1:${port}/api/staging`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: bytes.toString('base64'),
      label: label ?? path.basename(filePath),
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to stage image (${res.status}): ${text}`);
  }
  const data = (await res.json()) as { stageId: string; url: string };
  return data;
}

async function runCaptureCommand(
  flags: Record<string, string | boolean>,
  port: number,
  io: CliIo,
): Promise<number> {
  if (process.platform !== 'darwin') {
    io.stderr(
      'Native screencapture is only supported on macOS. Use `point2ai annotate <imagePath>` instead.',
    );
    return 1;
  }

  const tmpPng = path.join(os.tmpdir(), `point2ai-capture-${Date.now()}.png`);
  const captureArgs = flags.full
    ? ['-x', tmpPng]
    : flags.window
      ? ['-w', '-x', tmpPng]
      : ['-i', '-x', tmpPng];

  try {
    try {
      await execFileAsync('screencapture', captureArgs);
    } catch {
      io.stdout('Capture cancelled.');
      return 0;
    }

    try {
      const stat = await fs.stat(tmpPng);
      if (stat.size === 0) {
        io.stdout('Capture cancelled.');
        return 0;
      }
    } catch {
      io.stdout('Capture cancelled.');
      return 0;
    }

    await ensureHubRunning(port);
    const staged = await stageImageFileToHub(port, tmpPng, 'screencapture.png');
    const targetUrl = `http://127.0.0.1:${port}${staged.url}`;
    io.stdout(`Staged screenshot (${staged.stageId}). Opening ${targetUrl}`);
    await openUrlInBrowser(targetUrl, io);
    return 0;
  } finally {
    await fs.rm(tmpPng, { force: true }).catch(() => undefined);
  }
}

export async function runCli(argv: string[], io: CliIo = DEFAULT_IO): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const command = positionals[0] ?? 'help';

  if (flags.help || command === 'help') {
    io.stdout(getHelpText());
    return 0;
  }

  const cfg = resolveHubConfig();
  const port = resolvePortFlag(flags, cfg.port);
  const store = new BatchStore({ homeDir: cfg.homeDir, maxBatches: cfg.maxBatches });

  switch (command) {
    case 'start': {
      const hub = createHubServer({
        port,
        homeDir: cfg.homeDir,
        maxBatches: cfg.maxBatches,
        noClipboard: cfg.noClipboard,
        store,
      });
      const info = await hub.listen();
      io.stdout(`point2ai Hub listening on ${info.url}`);
      io.stdout(`Annotator UI: ${info.url}/annotate`);
      io.stdout(`Home directory: ${store.homeDir}`);

      await new Promise<void>((resolve) => {
        const shutdown = () => {
          hub.close().finally(resolve);
        };
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
      });
      return 0;
    }

    case 'status': {
      const health = await checkHubHealth(port);
      if (health) {
        io.stdout(
          `Hub: running at http://127.0.0.1:${health.port} (open batches: ${health.openCount}, home: ${health.homeDir})`,
        );
      } else {
        const openLocal = await store.listBatches({ status: 'open' });
        io.stdout(
          `Hub: not running on port ${port} (local open batches: ${openLocal.length}, home: ${store.homeDir})`,
        );
      }
      return 0;
    }

    case 'capture':
      return runCaptureCommand(flags, port, io);

    case 'annotate': {
      const imagePath = positionals[1];
      await ensureHubRunning(port);
      let targetUrl = `http://127.0.0.1:${port}/annotate`;
      if (imagePath) {
        const resolvedPath = path.resolve(imagePath);
        const staged = await stageImageFileToHub(port, resolvedPath);
        targetUrl = `http://127.0.0.1:${port}${staged.url}`;
      }
      io.stdout(`Opening ${targetUrl}`);
      await openUrlInBrowser(targetUrl, io);
      return 0;
    }

    case 'latest': {
      const onlyOpen = Boolean(flags['only-open']);
      const asJson = Boolean(flags.json);
      const doCopy = Boolean(flags.copy);
      const mode = resolveModeFlag(flags);

      const batch = await store.getLatest({ mode, onlyOpen });
      if (!batch) {
        io.stdout('暂无批注记录。');
        return 0;
      }

      const output = asJson ? JSON.stringify(batch, null, 2) : formatBatchMarkdown(batch);
      if (doCopy) {
        await copyToClipboard(output, { disabled: cfg.noClipboard });
      }
      io.stdout(output);
      return 0;
    }

    case 'list': {
      const limitRaw = typeof flags.limit === 'string' ? Number.parseInt(flags.limit, 10) : 10;
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 10;
      const status = flags.open ? 'open' : undefined;
      const mode = resolveModeFlag(flags);

      const summaries = await store.listBatches({ limit, status, mode });
      io.stdout(formatBatchListMarkdown(summaries));
      return 0;
    }

    case 'show': {
      const id = positionals[1];
      if (!id) {
        io.stderr('Usage: point2ai show <id> [--json]');
        return 1;
      }
      const batch = await store.getBatch(id);
      if (!batch) {
        io.stderr(`Batch not found: ${id}`);
        return 1;
      }
      const output = flags.json ? JSON.stringify(batch, null, 2) : formatBatchMarkdown(batch);
      io.stdout(output);
      return 0;
    }

    case 'resolve': {
      const id = positionals[1];
      const updated = await store.resolveBatch(id, 'cli');
      if (!updated) {
        io.stderr(id ? `Batch not found: ${id}` : 'No open batch found to resolve.');
        return 1;
      }
      io.stdout(`Resolved ${updated.id} (${updated.status})`);
      return 0;
    }

    case 'mcp': {
      startMcpStdioServer({ homeDir: cfg.homeDir, store });
      await new Promise<void>((resolve) => {
        process.stdin.once('end', resolve);
        process.once('SIGINT', resolve);
        process.once('SIGTERM', resolve);
      });
      return 0;
    }

    default:
      io.stderr(`Unknown command: ${command}`);
      io.stdout(getHelpText());
      return 1;
  }
}
