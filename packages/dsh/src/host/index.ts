import { execFile, spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import {
  BatchStore,
  BatchValidationError,
  copyToClipboard,
  createHubServer,
  resolveHubConfig,
  type HubServerInstance,
} from '@point2ai/hub';
import {
  formatBatchListMarkdown,
  formatBatchMarkdown,
  type AnnotationBatch,
  type AnnotationMode,
  type BatchStatus,
  type ImageContext,
  type ImageTarget,
  type SubmitBatchRequest,
  type WebContext,
} from '@point2ai/protocol';

const execFileAsync = promisify(execFile);

export const name = 'dsh-plugin-point2ai';
export const inject = ['tools', 'webServer'];
export const API_PREFIX = '/point2ai/api';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const SAFE_FILE_RE = /^[a-zA-Z0-9._-]+$/;

export interface BatchAssetPreview {
  originalUrl?: string;
  cropUrls: string[];
}

export interface DshBatchCard {
  id: string;
  mode: AnnotationMode;
  status: BatchStatus;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  title: string;
  targetLabel: string;
  previewNotes: string[];
  assets: BatchAssetPreview;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  if (res.headersSent) return;
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function sendPng(res: ServerResponse, buf: Buffer): void {
  if (res.headersSent) return;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'no-store');
  res.end(buf);
}

const MAX_DEFAULT_JSON_BYTES = 1024 * 1024;
const MAX_BATCH_JSON_BYTES = 30 * 1024 * 1024;

class BodyLimitError extends Error {
  constructor(message: string) {
    super(message);
  }
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes = MAX_DEFAULT_JSON_BYTES,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.length;
    if (total > maxBytes) {
      throw new BodyLimitError(`Request body exceeds ${Math.round(maxBytes / (1024 * 1024))} MiB`);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Request body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function isConfinedPath(rootDir: string, candidate: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(candidate);
  return resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`);
}

function buildAssetPreview(batch: AnnotationBatch): BatchAssetPreview {
  const cropUrls: string[] = [];
  let originalUrl: string | undefined;

  if (batch.mode === 'image') {
    const ctx = batch.context as ImageContext;
    if (ctx.originalImagePath) {
      originalUrl = `${API_PREFIX}/batches/${encodeURIComponent(batch.id)}/assets/original.png`;
    }
    for (const item of batch.items) {
      if (item.target.kind === 'image') {
        const imgTarget = item.target as ImageTarget;
        if (imgTarget.cropPath) {
          const base = path.basename(imgTarget.cropPath);
          cropUrls.push(
            `${API_PREFIX}/batches/${encodeURIComponent(batch.id)}/assets/crops/${encodeURIComponent(base)}`,
          );
        }
      }
    }
  } else {
    const ctx = batch.context as WebContext;
    if (ctx.cleanScreenshotPath) {
      originalUrl = `${API_PREFIX}/batches/${encodeURIComponent(batch.id)}/assets/original.png`;
    }
  }

  return { originalUrl, cropUrls };
}

async function isHubHealthy(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(600),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface HotkeyStatusInfo {
  supported: boolean;
  available: boolean;
  running: boolean;
  hotkey: string;
  symbol: string;
  pid?: number;
}

function safeRealpath(targetPath: string): string {
  try {
    return realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

function resolvePackagesRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../..'), // packages/dsh/dist -> packages/
    path.resolve(here, '..'),
  ];
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'cli', 'dist', 'index.js'))) {
      return safeRealpath(dir);
    }
  }
  return safeRealpath(candidates[0]!);
}

function resolveNodeBinaryPath(): string {
  const candidates = [
    process.env.POINT2AI_NODE_BIN,
    path.basename(process.execPath).startsWith('node') ? process.execPath : undefined,
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    '/usr/bin/node',
  ];
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return 'node';
}

function findAppBrowserPath(): string | null {
  if (process.platform !== 'darwin') return null;
  const candidates = [
    process.env.POINT2AI_APP_BROWSER,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return null;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readHotkeyStatus(homeDir: string): Promise<HotkeyStatusInfo> {
  const supported = process.platform === 'darwin';
  const pkgsRoot = resolvePackagesRoot();
  const binPath = path.join(pkgsRoot, 'macos-hotkey', 'dist', 'point2ai-hotkey');
  const available = supported && existsSync(binPath);
  const defaultHotkey = process.env.POINT2AI_HOTKEY || 'option+shift+a';
  const defaultSymbol = defaultHotkey.toLowerCase() === 'option+shift+a' ? '⌥⇧A' : defaultHotkey;

  if (!supported) {
    return {
      supported: false,
      available: false,
      running: false,
      hotkey: defaultHotkey,
      symbol: defaultSymbol,
    };
  }

  const pidFile = path.join(homeDir, 'hotkey.pid');
  try {
    const raw = (await fs.readFile(pidFile, 'utf8')).trim();
    const parsed = JSON.parse(raw) as { pid?: number; hotkey?: string; symbol?: string };
    if (typeof parsed.pid === 'number' && isProcessAlive(parsed.pid)) {
      return {
        supported: true,
        available,
        running: true,
        hotkey: parsed.hotkey || defaultHotkey,
        symbol: parsed.symbol || defaultSymbol,
        pid: parsed.pid,
      };
    }
  } catch {
    // not running
  }

  return {
    supported: true,
    available,
    running: false,
    hotkey: defaultHotkey,
    symbol: defaultSymbol,
  };
}

async function openUrlInBrowser(url: string, opts?: { appMode?: boolean }): Promise<void> {
  if (process.platform === 'darwin') {
    if (opts?.appMode) {
      const browserBin = findAppBrowserPath();
      if (browserBin) {
        const child = spawn(browserBin, [`--app=${url}`, '--window-size=1200,800'], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
        return;
      }
    }
    await execFileAsync('open', [url]);
  } else if (process.platform === 'win32') {
    await execFileAsync('cmd', ['/c', 'start', '', url]);
  } else {
    await execFileAsync('xdg-open', [url]);
  }
}

export function registerPoint2aiTools(ctx: Context, store: BatchStore): void {
  ctx.tools.register(
    defineTool<{ mode?: AnnotationMode; onlyOpen?: boolean; includeJson?: boolean }, unknown>({
      name: 'point2ai_get_latest',
      description:
        '获取用户通过 point2ai（浏览器扩展或桌面截图画布）提交的最新 UI 批注。返回纯文本优先的结构化 Markdown（包含精准 CSS 选择器/源码线索或像素坐标、干净原图与切片路径）。默认非破坏性只读。',
      parameters: {
        mode: {
          type: 'string',
          enum: ['web', 'image'],
          description: '可选按模式过滤：web（网页元素）或 image（桌面/静态图框选）。',
        },
        onlyOpen: {
          type: 'boolean',
          description: '为 true 时只返回尚未标记为 resolved 的最新批注。',
        },
        includeJson: {
          type: 'boolean',
          description: '为 true 时额外附带原始 JSON 结构。',
        },
      },
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [
          {
            type: 'text',
            text:
              typeof value === 'string'
                ? value
                : typeof value === 'object' && value !== null && 'markdown' in value
                  ? String((value as { markdown: string }).markdown)
                  : JSON.stringify(value, null, 2),
          },
        ],
      },
      timeoutMs: 10_000,
      isConcurrencySafe: () => true,
      async execute(args) {
        const batch = await store.getLatest({
          mode: args.mode,
          onlyOpen: args.onlyOpen === true,
        });
        if (!batch) {
          return { ok: true, found: false, markdown: '暂无匹配的 point2ai 批注记录。' };
        }
        const markdown = formatBatchMarkdown(batch);
        return args.includeJson ? { ok: true, found: true, markdown, batch } : { ok: true, found: true, markdown };
      },
    }),
  );

  ctx.tools.register(
    defineTool<{ limit?: number; status?: BatchStatus; mode?: AnnotationMode }, unknown>({
      name: 'point2ai_list_batches',
      description: '列出最近的 point2ai UI 批注批次摘要列表（支持按状态和模式过滤）。',
      parameters: {
        limit: {
          type: 'integer',
          description: '返回最大条数，默认 10，最多 50。',
        },
        status: {
          type: 'string',
          enum: ['open', 'resolved'],
          description: '按处理状态过滤：open 或 resolved。',
        },
        mode: {
          type: 'string',
          enum: ['web', 'image'],
          description: '按来源模式过滤：web 或 image。',
        },
      },
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [
          {
            type: 'text',
            text:
              typeof value === 'object' && value !== null && 'markdown' in value
                ? String((value as { markdown: string }).markdown)
                : JSON.stringify(value, null, 2),
          },
        ],
      },
      timeoutMs: 10_000,
      isConcurrencySafe: () => true,
      async execute(args) {
        const limit =
          typeof args.limit === 'number' && Number.isFinite(args.limit)
            ? Math.max(1, Math.min(50, Math.round(args.limit)))
            : 10;
        const summaries = await store.listBatches({
          limit,
          status: args.status,
          mode: args.mode,
        });
        return {
          ok: true,
          count: summaries.length,
          markdown: formatBatchListMarkdown(summaries),
          batches: summaries,
        };
      },
    }),
  );

  ctx.tools.register(
    defineTool<{ id: string; includeJson?: boolean }, unknown>({
      name: 'point2ai_get_batch',
      description: '按批注批次 ID 读取完整的 point2ai 批注详情与定位信息。',
      parameters: {
        id: {
          type: 'string',
          required: true,
          description: '批注批次 ID（例如 b_20261210_102756_ab12）。',
        },
        includeJson: {
          type: 'boolean',
          description: '为 true 时额外返回完整 JSON。',
        },
      },
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [
          {
            type: 'text',
            text:
              typeof value === 'object' && value !== null && 'markdown' in value
                ? String((value as { markdown: string }).markdown)
                : JSON.stringify(value, null, 2),
          },
        ],
      },
      timeoutMs: 10_000,
      isConcurrencySafe: () => true,
      async execute(args) {
        const batch = await store.getBatch(args.id);
        if (!batch) {
          throw new Error(`Batch not found: ${args.id}`);
        }
        const markdown = formatBatchMarkdown(batch);
        return args.includeJson ? { ok: true, markdown, batch } : { ok: true, markdown };
      },
    }),
  );

  ctx.tools.register(
    defineTool<{ id?: string; resolvedBy?: string }, unknown>({
      name: 'point2ai_resolve_batch',
      description: '在完成界面修改后，将指定（或最新待处理）的 point2ai 批注批次标记为 resolved。',
      parameters: {
        id: {
          type: 'string',
          description: '可选批次 ID；省略时默认标记最新一条未处理的批注。',
        },
        resolvedBy: {
          type: 'string',
          description: '可选处理方标识，默认为 deepseek-harness。',
        },
      },
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [
          {
            type: 'text',
            text:
              typeof value === 'object' && value !== null && 'message' in value
                ? String((value as { message: string }).message)
                : JSON.stringify(value, null, 2),
          },
        ],
      },
      timeoutMs: 10_000,
      isConcurrencySafe: () => false,
      async execute(args) {
        const updated = await store.resolveBatch(
          args.id,
          args.resolvedBy || 'deepseek-harness',
        );
        if (!updated) {
          return { ok: true, resolved: false, message: '当前没有可标记为已处理的批注批次。' };
        }
        return {
          ok: true,
          resolved: true,
          id: updated.id,
          status: updated.status,
          message: `已将批注批次 ${updated.id} 标记为 resolved。`,
        };
      },
    }),
  );
}

export interface CreateDshHandlerOptions {
  store: BatchStore;
  hubPort: number;
  noClipboard?: boolean;
  ensureHub?: () => Promise<string>;
  openUrl?: (url: string, opts?: { appMode?: boolean }) => Promise<void>;
  captureScreenPng?: () => Promise<Buffer | null>;
  getHotkeyStatus?: () => Promise<HotkeyStatusInfo>;
  controlHotkey?: (action: 'start' | 'stop') => Promise<HotkeyStatusInfo>;
}

async function defaultCaptureScreenPng(): Promise<Buffer | null> {
  if (process.platform !== 'darwin') {
    throw new Error('当前仅 macOS 支持内置交互截屏，请在打开的画布页面直接 Cmd/Ctrl+V 贴图或拖入图片。');
  }
  const tmpFile = path.join(
    os.tmpdir(),
    `point2ai-dsh-cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`,
  );
  try {
    await execFileAsync('/usr/sbin/screencapture', ['-i', '-x', tmpFile]);
    const buf = await fs.readFile(tmpFile);
    return buf.length > 0 ? buf : null;
  } catch (err) {
    const e = err as { code?: number | string };
    // User pressed Esc in macOS screencapture -> file does not exist
    try {
      await fs.access(tmpFile);
    } catch {
      if (e.code === 1 || e.code === '1') return null;
    }
    throw err;
  } finally {
    await fs.rm(tmpFile, { force: true }).catch(() => undefined);
  }
}

export function createDshHandler(options: CreateDshHandlerOptions) {
  const {
    store,
    hubPort,
    noClipboard = false,
    ensureHub = async () => `http://127.0.0.1:${hubPort}`,
    openUrl = openUrlInBrowser,
    captureScreenPng = defaultCaptureScreenPng,
    getHotkeyStatus = () => readHotkeyStatus(store.homeDir),
    controlHotkey,
  } = options;

  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const rawUrl = req.url ?? '/';
    if (rawUrl.includes('..')) {
      sendJson(res, 400, { ok: false, error: 'Invalid path' });
      return;
    }

    const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
    const relPath = parsedUrl.pathname.startsWith(API_PREFIX)
      ? parsedUrl.pathname.slice(API_PREFIX.length) || '/'
      : parsedUrl.pathname;

    try {
      // GET /point2ai/api/status
      if (method === 'GET' && relPath === '/status') {
        const all = await store.listBatches({ limit: 50 });
        const openCount = all.filter((b) => b.status === 'open').length;
        const [hubOnline, hotkey] = await Promise.all([isHubHealthy(hubPort), getHotkeyStatus()]);
        sendJson(res, 200, {
          ok: true,
          hubPort,
          hubOnline,
          hubUrl: `http://127.0.0.1:${hubPort}`,
          openCount,
          totalCount: all.length,
          hotkey,
        });
        return;
      }

      // POST /point2ai/api/hotkey
      if (method === 'POST' && relPath === '/hotkey') {
        const body = await readJsonBody(req);
        const action = body.action === 'stop' ? 'stop' : 'start';
        if (!controlHotkey) {
          sendJson(res, 200, { ok: true, hotkey: await getHotkeyStatus() });
          return;
        }
        const hotkey = await controlHotkey(action);
        sendJson(res, 200, { ok: true, hotkey });
        return;
      }

      // POST /point2ai/api/batches
      if (method === 'POST' && relPath === '/batches') {
        const body = await readJsonBody(req, MAX_BATCH_JSON_BYTES);
        const { batch, markdown } = await store.saveBatch(body as unknown as SubmitBatchRequest);
        const clipboardCopied = await copyToClipboard(markdown, { disabled: noClipboard });
        sendJson(res, 201, { ok: true, batch, markdown, clipboardCopied });
        return;
      }

      // GET /point2ai/api/batches
      if (method === 'GET' && relPath === '/batches') {
        const limitRaw = Number.parseInt(parsedUrl.searchParams.get('limit') ?? '20', 10);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 50) : 20;
        const statusParam = parsedUrl.searchParams.get('status');
        const modeParam = parsedUrl.searchParams.get('mode');
        const status = statusParam === 'open' || statusParam === 'resolved' ? statusParam : undefined;
        const mode = modeParam === 'web' || modeParam === 'image' ? modeParam : undefined;

        const summaries = await store.listBatches({ limit, status, mode });
        const cards: DshBatchCard[] = [];
        for (const summary of summaries) {
          const batch = await store.getBatch(summary.id);
          cards.push({
            ...summary,
            assets: batch ? buildAssetPreview(batch) : { cropUrls: [] },
          });
        }
        const openCount = (await store.listBatches({ limit: 50, status: 'open' })).length;
        sendJson(res, 200, { ok: true, batches: cards, openCount });
        return;
      }

      // POST /point2ai/api/batches
      if (method === 'POST' && relPath === '/batches') {
        const body = await readJsonBody(req, MAX_BATCH_JSON_BYTES);
        const { batch, markdown } = await store.saveBatch(body as unknown as SubmitBatchRequest);
        const clipboardCopied = await copyToClipboard(markdown, { disabled: noClipboard });
        sendJson(res, 201, { ok: true, batch, markdown, clipboardCopied });
        return;
      }

      // GET /point2ai/api/batches/:id/assets/(crops/)?:file
      const assetMatch = relPath.match(/^\/batches\/([^/]+)\/assets\/(?:(crops)\/)?([^/]+)$/);
      if (method === 'GET' && assetMatch) {
        const batchId = decodeURIComponent(assetMatch[1] ?? '');
        const subDir = assetMatch[2];
        const fileName = decodeURIComponent(assetMatch[3] ?? '');
        if (!SAFE_ID_RE.test(batchId) || !SAFE_FILE_RE.test(fileName) || fileName.includes('..')) {
          sendJson(res, 400, { ok: false, error: 'Invalid asset path' });
          return;
        }
        const batchAssetsDir = path.join(store.homeDir, 'assets', batchId);
        const filePath = subDir
          ? path.join(batchAssetsDir, subDir, fileName)
          : path.join(batchAssetsDir, fileName);
        if (!isConfinedPath(batchAssetsDir, filePath)) {
          sendJson(res, 400, { ok: false, error: 'Asset path escapes batch directory' });
          return;
        }
        try {
          const buf = await fs.readFile(filePath);
          sendPng(res, buf);
        } catch {
          sendJson(res, 404, { ok: false, error: 'Asset not found' });
        }
        return;
      }

      // POST /point2ai/api/batches
      if (method === 'POST' && relPath === '/batches') {
        const body = await readJsonBody(req, MAX_BATCH_JSON_BYTES);
        const { batch, markdown } = await store.saveBatch(body as unknown as SubmitBatchRequest);
        const clipboardCopied = await copyToClipboard(markdown, { disabled: noClipboard });
        sendJson(res, 201, { ok: true, batch, markdown, clipboardCopied });
        return;
      }

      // GET /point2ai/api/batches/:id
      const getBatchMatch = relPath.match(/^\/batches\/([^/]+)$/);
      if (method === 'GET' && getBatchMatch?.[1]) {
        const id = decodeURIComponent(getBatchMatch[1]);
        if (!SAFE_ID_RE.test(id)) {
          sendJson(res, 400, { ok: false, error: 'Invalid batch ID' });
          return;
        }
        const batch = await store.getBatch(id);
        if (!batch) {
          sendJson(res, 404, { ok: false, error: `Batch not found: ${id}` });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          batch,
          markdown: formatBatchMarkdown(batch),
          assets: buildAssetPreview(batch),
        });
        return;
      }

      // POST /point2ai/api/batches/:id/resolve
      const resolveMatch = relPath.match(/^\/batches\/([^/]+)\/resolve$/);
      if (method === 'POST' && resolveMatch?.[1]) {
        const id = decodeURIComponent(resolveMatch[1]);
        if (!SAFE_ID_RE.test(id)) {
          sendJson(res, 400, { ok: false, error: 'Invalid batch ID' });
          return;
        }
        const body = await readJsonBody(req);
        const resolvedBy =
          typeof body.resolvedBy === 'string' && body.resolvedBy.trim()
            ? body.resolvedBy.trim()
            : 'deepseek-harness';
        const batch = await store.resolveBatch(id, resolvedBy);
        if (!batch) {
          sendJson(res, 404, { ok: false, error: `Batch not found: ${id}` });
          return;
        }
        sendJson(res, 200, { ok: true, batch });
        return;
      }

      // POST /point2ai/api/capture
      if (method === 'POST' && relPath === '/capture') {
        const baseUrl = await ensureHub();
        const png = await captureScreenPng();
        if (!png) {
          sendJson(res, 200, { ok: false, cancelled: true, error: '已取消截屏' });
          return;
        }
        const staged = await store.stageImage(png, `capture-${Date.now()}.png`);
        const url = `${baseUrl}/annotate?stage=${encodeURIComponent(staged.stageId)}&app=1`;
        await openUrl(url, { appMode: true });
        sendJson(res, 200, { ok: true, url, stageId: staged.stageId });
        return;
      }

      // POST /point2ai/api/open
      if (method === 'POST' && relPath === '/open') {
        const body = await readJsonBody(req);
        const baseUrl = await ensureHub();
        const target = body.target === 'workbench' ? '/' : '/annotate';
        const url = `${baseUrl}${target}`;
        await openUrl(url);
        sendJson(res, 200, { ok: true, url });
        return;
      }

      sendJson(res, 404, { ok: false, error: `Not found: ${method} ${relPath}` });
    } catch (err) {
      if (err instanceof BatchValidationError) {
        sendJson(res, 400, { ok: false, error: err.message });
        return;
      }
      if (err instanceof BodyLimitError) {
        sendJson(res, 413, { ok: false, error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { ok: false, error: message });
    }
  };
}

export function apply(ctx: Context): void {
  const config = resolveHubConfig();
  const store = new BatchStore({
    homeDir: config.homeDir,
    maxBatches: config.maxBatches,
  });

  let embeddedHub: HubServerInstance | null = null;
  let startingHub: Promise<string> | null = null;
  let startedHotkeyPid: number | null = null;

  const ensureHotkeyRunning = async (): Promise<HotkeyStatusInfo> => {
    const current = await readHotkeyStatus(config.homeDir);
    if (!current.supported || !current.available || current.running) {
      return current;
    }
    const pkgsRoot = resolvePackagesRoot();
    const binPath = path.join(pkgsRoot, 'macos-hotkey', 'dist', 'point2ai-hotkey');
    const cliPath = path.join(pkgsRoot, 'cli', 'dist', 'index.js');
    const pidFile = path.join(config.homeDir, 'hotkey.pid');
    await fs.mkdir(config.homeDir, { recursive: true });

    const child = spawn(
      binPath,
      [
        '--hotkey',
        current.hotkey,
        '--node',
        resolveNodeBinaryPath(),
        '--cli',
        cliPath,
        '--port',
        String(config.port),
        '--pid-file',
        pidFile,
      ],
      {
        detached: true,
        stdio: 'ignore',
        env: process.env,
      },
    );
    child.unref();

    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      const next = await readHotkeyStatus(config.homeDir);
      if (next.running && next.pid) {
        startedHotkeyPid = next.pid;
        return next;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return readHotkeyStatus(config.homeDir);
  };

  const stopHotkey = async (): Promise<HotkeyStatusInfo> => {
    const current = await readHotkeyStatus(config.homeDir);
    if (current.running && current.pid) {
      try {
        process.kill(current.pid, 'SIGTERM');
      } catch {
        // ignore
      }
      const deadline = Date.now() + 2000;
      while (Date.now() < deadline && isProcessAlive(current.pid)) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }
    if (startedHotkeyPid === current.pid) {
      startedHotkeyPid = null;
    }
    return readHotkeyStatus(config.homeDir);
  };

  const ensureHub = async (): Promise<string> => {
    const targetUrl = `http://127.0.0.1:${config.port}`;
    if (await isHubHealthy(config.port)) {
      return targetUrl;
    }
    if (embeddedHub) {
      return `http://127.0.0.1:${embeddedHub.port}`;
    }
    if (!startingHub) {
      startingHub = (async () => {
        try {
          const hub = createHubServer({
            port: config.port,
            homeDir: config.homeDir,
            maxBatches: config.maxBatches,
            noClipboard: config.noClipboard,
            store,
          });
          const info = await hub.listen();
          embeddedHub = hub;
          return info.url;
        } catch (err) {
          const code = (err as { code?: string })?.code;
          if (code === 'EADDRINUSE' && (await isHubHealthy(config.port))) {
            return targetUrl;
          }
          throw err;
        } finally {
          startingHub = null;
        }
      })();
    }
    return startingHub;
  };

  // Start local Hub & macOS global hotkey helper in background when DSH loads
  void ensureHub().catch((err) => {
    console.warn('[point2ai] failed to auto-start embedded hub:', err);
  });
  if (process.platform === 'darwin' && process.env.POINT2AI_NO_HOTKEY !== '1') {
    void ensureHotkeyRunning().catch((err) => {
      console.warn('[point2ai] failed to auto-start global hotkey:', err);
    });
  }

  ctx.effect(() => {
    return () => {
      if (embeddedHub) {
        void embeddedHub.close();
        embeddedHub = null;
      }
      if (startedHotkeyPid && isProcessAlive(startedHotkeyPid)) {
        try {
          process.kill(startedHotkeyPid, 'SIGTERM');
        } catch {
          // ignore
        }
        startedHotkeyPid = null;
      }
    };
  }, 'point2ai: embedded hub and hotkey cleanup');

  registerPoint2aiTools(ctx, store);

  const handler = createDshHandler({
    store,
    hubPort: config.port,
    noClipboard: config.noClipboard,
    ensureHub,
    controlHotkey: async (action) => (action === 'stop' ? stopHotkey() : ensureHotkeyRunning()),
  });

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: API_PREFIX,
        handler,
      }),
    'point2ai: webServer api',
  );
}
