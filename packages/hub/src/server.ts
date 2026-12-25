import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatBatchMarkdown,
  formatOverlaySummaryMarkdown,
  type AnnotationMode,
  type BatchStatus,
  type SubmitBatchRequest,
  resolveLocale,
  translator,
  type Locale,
} from '@point2ai/protocol';
import { copyToClipboard } from './clipboard.js';
import { resolveHubConfig } from './config.js';
import { renderWorkbenchHtml } from './dashboard.js';
import {
  HttpBodyError,
  readJsonBody,
  safeDecodeParam,
  sendJson,
  serveBatchAssetFile,
} from './http-utils.js';
import { OverlayStore } from './overlay-store.js';
import { isAllowedHubOrigin, rejectUntrustedHubRequest } from './request-guard.js';
import { BatchStore, BatchValidationError, decodeBase64Image } from './store.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

export interface HubServerOptions {
  port?: number;
  host?: string;
  homeDir?: string;
  maxBatches?: number;
  noClipboard?: boolean;
  store?: BatchStore;
  overlayStore?: OverlayStore;
  annotatorDistDir?: string;
}

export interface HubServerInstance {
  server: http.Server;
  store: BatchStore;
  overlayStore: OverlayStore;
  port: number;
  listen: () => Promise<{ port: number; host: string; url: string }>;
  close: () => Promise<void>;
}

function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (isAllowedHubOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function sendText(res: ServerResponse, statusCode: number, contentType: string, body: string | Buffer): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', contentType);
  res.end(body);
}

function resolveDefaultAnnotatorDistDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../annotator/dist'),
    path.resolve(here, '../../../annotator/dist'),
    path.resolve(process.cwd(), 'packages/annotator/dist'),
  ];
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return candidates[0]!;
}

function requestLocale(req: IncomingMessage): Locale {
  return resolveLocale(req.headers['accept-language']);
}

function renderFallbackAnnotatorHtml(locale: Locale): string {
  const tr = translator(locale);
  return `<!doctype html>
<html lang="${tr('zh-CN', 'en')}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>point2ai Annotator</title>
  <style>
    :root {
      color-scheme: light dark;
      --surface: #f8f9fa;
      --surface-container: #ffffff;
      --on-surface: #1f1f1f;
      --on-surface-variant: #444746;
      --primary: #0b57d0;
      --on-primary: #ffffff;
      --outline-variant: #c4c7c5;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --surface: #131314;
        --surface-container: #1e1f20;
        --on-surface: #e3e3e3;
        --on-surface-variant: #c4c7c5;
        --primary: #a8c7fa;
        --on-primary: #062e6f;
        --outline-variant: #444746;
      }
    }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--surface);
      color: var(--on-surface);
      display: grid;
      place-items: center;
      min-height: 100vh;
      padding: 24px;
    }
    .card {
      max-width: 560px;
      width: 100%;
      background: var(--surface-container);
      border: 1px solid var(--outline-variant);
      border-radius: 16px;
      padding: 24px;
      box-sizing: border-box;
    }
    h1 { margin: 0 0 8px; font-size: 20px; font-weight: 600; }
    p { margin: 0 0 16px; color: var(--on-surface-variant); line-height: 1.5; font-size: 14px; }
    code {
      background: rgba(128,128,128,0.14);
      padding: 2px 6px;
      border-radius: 6px;
      font-size: 13px;
    }
    .badge {
      display: inline-block;
      background: var(--primary);
      color: var(--on-primary);
      border-radius: 999px;
      padding: 4px 12px;
      font-size: 12px;
      font-weight: 500;
      margin-bottom: 12px;
    }
    .actions { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 12px; }
    .btn {
      display: inline-flex;
      align-items: center;
      height: 36px;
      padding: 0 16px;
      border-radius: 999px;
      text-decoration: none;
      font-size: 13px;
      font-weight: 500;
      background: var(--primary);
      color: var(--on-primary);
    }
    img { max-width: 100%; border-radius: 12px; border: 1px solid var(--outline-variant); margin-top: 12px; }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">point2ai Hub</span>
    <h1>${tr('图像批注画布尚未构建', 'The image canvas has not been built')}</h1>
    <p>${tr(
      '没有找到 <code>packages/annotator/dist/index.html</code>。请在仓库根目录运行 <code>npm run build</code> 后刷新本页。',
      '<code>packages/annotator/dist/index.html</code> is missing. Run <code>npm run build</code> in the repository root, then reload this page.',
    )}</p>
    <div class="actions">
      <a class="btn" href="/">${tr('← 返回 point2ai 工作台', '← Back to the workbench')}</a>
    </div>
    <div id="stage-preview"></div>
  </main>
  <script>
    const params = new URLSearchParams(location.search);
    const stage = params.get('stage');
    if (stage) {
      const box = document.getElementById('stage-preview');
      const p = document.createElement('p');
      p.textContent = ${JSON.stringify(tr('已检测到暂存截图: ', 'Captured screenshot: '))} + stage;
      const img = document.createElement('img');
      img.src = '/api/staging/' + encodeURIComponent(stage) + '?raw=1';
      img.alt = stage;
      box.append(p, img);
    }
  </script>
</body>
</html>`;
}

function parseModeParam(raw: string | null): AnnotationMode | undefined {
  if (raw === 'web' || raw === 'image') return raw;
  return undefined;
}

function parseStatusParam(raw: string | null): BatchStatus | undefined {
  if (raw === 'open' || raw === 'resolved') return raw;
  return undefined;
}

function sendBatchResponse(
  res: ServerResponse,
  batch: Parameters<typeof formatBatchMarkdown>[0],
  format: 'json' | 'markdown',
): void {
  const markdown = formatBatchMarkdown(batch);
  if (format === 'markdown') {
    sendText(res, 200, 'text/markdown; charset=utf-8', markdown);
    return;
  }
  sendJson(res, 200, { ok: true, batch, markdown });
}

async function tryServeAnnotatorAsset(
  res: ServerResponse,
  distDir: string,
  relPath: string,
): Promise<boolean> {
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('..')) {
    return false;
  }
  const resolvedRoot = path.resolve(distDir);
  const target = path.resolve(resolvedRoot, cleanRel);
  if (target !== resolvedRoot && !target.startsWith(`${resolvedRoot}${path.sep}`)) {
    return false;
  }

  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) return false;
    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const data = await fs.readFile(target);
    sendText(res, 200, contentType, data);
    return true;
  } catch {
    return false;
  }
}

export function createHubServer(options: HubServerOptions = {}): HubServerInstance {
  const cfg = resolveHubConfig({
    homeDir: options.homeDir,
    port: options.port,
    maxBatches: options.maxBatches,
    noClipboard: options.noClipboard,
  });

  const host = options.host ?? '127.0.0.1';
  const configuredPort = options.port ?? cfg.port;
  const store = options.store ?? new BatchStore({ homeDir: cfg.homeDir, maxBatches: cfg.maxBatches });
  const overlayStore = options.overlayStore ?? new OverlayStore({ homeDir: cfg.homeDir });
  const noClipboard = options.noClipboard ?? cfg.noClipboard;
  const annotatorDistDir = options.annotatorDistDir ?? resolveDefaultAnnotatorDistDir();

  let activePort = configuredPort;

  const sseClients = new Set<ServerResponse>();
  const writeSseEvent = (client: ServerResponse, event: string, data: unknown): void => {
    try {
      client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  };
  const broadcastOverlayEvent = (event: 'overlay' | 'clear', data: unknown): void => {
    for (const client of sseClients) {
      writeSseEvent(client, event, data);
    }
  };
  const sseKeepaliveTimer = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(': keepalive\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }, 20_000);
  sseKeepaliveTimer.unref();

  const server = http.createServer(async (req, res) => {
    const rejection = rejectUntrustedHubRequest(req, host);
    if (rejection) {
      sendJson(res, rejection.statusCode, { ok: false, error: rejection.error });
      return;
    }
    applyCorsHeaders(req, res);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    try {
      const rawPath = (req.url ?? '/').split('?')[0] ?? '/';
      if (
        /^\/api\/batches\/[^/]+\/assets(?:\/|$)/.test(rawPath) &&
        (rawPath.includes('..') || rawPath.includes('\\'))
      ) {
        sendJson(res, 400, { ok: false, error: 'Invalid batch asset path' });
        return;
      }

      const url = new URL(req.url ?? '/', `http://${host}:${activePort || 80}`);
      const pathname = url.pathname;
      const method = req.method ?? 'GET';

      // GET /api/health
      if (method === 'GET' && pathname === '/api/health') {
        const openBatches = await store.listBatches({ status: 'open' });
        sendJson(res, 200, {
          ok: true,
          service: 'point2ai-hub',
          pid: process.pid,
          port: activePort,
          homeDir: store.homeDir,
          openCount: openBatches.length,
        });
        return;
      }

      // POST /api/batches
      if (method === 'POST' && pathname === '/api/batches') {
        const body = (await readJsonBody(req)) as SubmitBatchRequest;
        const { batch, markdown } = await store.saveBatch(body);
        const clipboardCopied = await copyToClipboard(markdown, { disabled: noClipboard });
        sendJson(res, 201, {
          ok: true,
          batch,
          markdown,
          clipboardCopied,
        });
        return;
      }

      // GET /api/batches/latest
      if (method === 'GET' && pathname === '/api/batches/latest') {
        const mode = parseModeParam(url.searchParams.get('mode'));
        const onlyOpenRaw = url.searchParams.get('onlyOpen');
        const onlyOpen = onlyOpenRaw === '1' || onlyOpenRaw === 'true';
        const format = url.searchParams.get('format') === 'markdown' ? 'markdown' : 'json';

        const batch = await store.getLatest({ mode, onlyOpen });
        if (!batch) {
          sendJson(res, 404, { ok: false, error: 'No matching batch found' });
          return;
        }
        sendBatchResponse(res, batch, format);
        return;
      }

      // GET /api/batches
      if (method === 'GET' && pathname === '/api/batches') {
        const limitRaw = url.searchParams.get('limit');
        const limit =
          limitRaw !== null && Number.isFinite(Number(limitRaw)) && Number(limitRaw) > 0
            ? Math.floor(Number(limitRaw))
            : undefined;
        const status = parseStatusParam(url.searchParams.get('status'));
        const mode = parseModeParam(url.searchParams.get('mode'));

        const batches = await store.listBatches({ limit, status, mode });
        sendJson(res, 200, { ok: true, batches });
        return;
      }

      // POST /api/batches/:id/resolve
      const resolveMatch = pathname.match(/^\/api\/batches\/([^/]+)\/resolve$/);
      if (method === 'POST' && resolveMatch?.[1]) {
        const idParam = safeDecodeParam(resolveMatch[1]);
        if (!idParam) {
          sendJson(res, 400, { ok: false, error: 'Invalid batch ID' });
          return;
        }
        const body = (await readJsonBody(req, { allowEmpty: true })) as { resolvedBy?: unknown };
        const resolvedBy = typeof body?.resolvedBy === 'string' ? body.resolvedBy : undefined;
        const targetId = idParam === 'latest' ? undefined : idParam;
        const batch = await store.resolveBatch(targetId, resolvedBy);
        if (!batch) {
          sendJson(res, 404, { ok: false, error: 'Batch not found' });
          return;
        }
        sendJson(res, 200, { ok: true, batch });
        return;
      }

      // GET /api/batches/:id/assets/crops/:file
      const cropAssetMatch = pathname.match(/^\/api\/batches\/([^/]+)\/assets\/crops\/([^/]+)$/);
      if (method === 'GET' && cropAssetMatch?.[1] && cropAssetMatch[2]) {
        await serveBatchAssetFile(res, store.homeDir, cropAssetMatch[1], cropAssetMatch[2], true);
        return;
      }

      // GET /api/batches/:id/assets/:file
      const assetMatch = pathname.match(/^\/api\/batches\/([^/]+)\/assets\/([^/]+)$/);
      if (method === 'GET' && assetMatch?.[1] && assetMatch[2]) {
        await serveBatchAssetFile(res, store.homeDir, assetMatch[1], assetMatch[2], false);
        return;
      }

      // Reject malformed /api/batches/:id/assets/... paths
      if (method === 'GET' && /^\/api\/batches\/[^/]+\/assets(?:\/.*)?$/.test(pathname)) {
        sendJson(res, 400, { ok: false, error: 'Invalid batch asset path' });
        return;
      }

      // GET /api/batches/:id
      const batchMatch = pathname.match(/^\/api\/batches\/([^/]+)$/);
      if (method === 'GET' && batchMatch?.[1]) {
        const id = safeDecodeParam(batchMatch[1]);
        if (!id) {
          sendJson(res, 400, { ok: false, error: 'Invalid batch ID' });
          return;
        }
        const batch = await store.getBatch(id);
        if (!batch) {
          sendJson(res, 404, { ok: false, error: 'Batch not found' });
          return;
        }
        const format = url.searchParams.get('format') === 'markdown' ? 'markdown' : 'json';
        sendBatchResponse(res, batch, format);
        return;
      }

      // GET /api/overlays/stream (Server-Sent Events for real-time AI overlays)
      if (method === 'GET' && pathname === '/api/overlays/stream') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();
        res.write(': connected\n\n');
        sseClients.add(res);

        const initialUrl = url.searchParams.get('url') ?? undefined;
        const activeOverlays = await overlayStore.listOverlays({ url: initialUrl });
        writeSseEvent(res, 'snapshot', { overlays: activeOverlays });

        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      // POST /api/overlays/notify (internal trigger from stdio MCP after disk write)
      if (method === 'POST' && pathname === '/api/overlays/notify') {
        const body = (await readJsonBody(req, { allowEmpty: true })) as {
          event?: unknown;
          id?: unknown;
          clearedIds?: unknown;
        };
        if (body?.event === 'overlay' && typeof body.id === 'string') {
          const overlay = await overlayStore.getOverlay(body.id);
          if (overlay) {
            broadcastOverlayEvent('overlay', { overlay });
          }
        } else if (body?.event === 'clear') {
          const clearedIds = Array.isArray(body.clearedIds)
            ? body.clearedIds.filter((item): item is string => typeof item === 'string')
            : [];
          broadcastOverlayEvent('clear', { clearedIds, all: clearedIds.length === 0 });
        }
        sendJson(res, 200, { ok: true, subscribers: sseClients.size });
        return;
      }

      // POST /api/overlays/clear
      if (method === 'POST' && pathname === '/api/overlays/clear') {
        const result = await overlayStore.clearOverlay();
        broadcastOverlayEvent('clear', { clearedIds: result.clearedIds, all: true });
        sendJson(res, 200, { ok: true, clearedIds: result.clearedIds });
        return;
      }

      // POST /api/overlays/:id/clear or DELETE /api/overlays/:id
      const overlayClearMatch =
        method === 'POST'
          ? pathname.match(/^\/api\/overlays\/([^/]+)\/clear$/)
          : method === 'DELETE'
            ? pathname.match(/^\/api\/overlays\/([^/]+)$/)
            : null;
      if (overlayClearMatch?.[1]) {
        const id = safeDecodeParam(overlayClearMatch[1]);
        if (!id) {
          sendJson(res, 400, { ok: false, error: 'Invalid overlay ID' });
          return;
        }
        const result = await overlayStore.clearOverlay(id);
        if (result.clearedIds.length === 0) {
          sendJson(res, 404, { ok: false, error: 'Overlay not found' });
          return;
        }
        broadcastOverlayEvent('clear', { clearedIds: result.clearedIds, all: false });
        sendJson(res, 200, { ok: true, clearedIds: result.clearedIds });
        return;
      }

      // GET /api/overlays/latest
      if (method === 'GET' && pathname === '/api/overlays/latest') {
        const targetUrl = url.searchParams.get('url') ?? undefined;
        const overlay = await overlayStore.getLatestOverlay({ url: targetUrl });
        if (!overlay) {
          sendJson(res, 404, { ok: false, error: 'No matching overlay found' });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          overlay,
          markdown: formatOverlaySummaryMarkdown(overlay),
        });
        return;
      }

      // GET /api/overlays
      if (method === 'GET' && pathname === '/api/overlays') {
        const targetUrl = url.searchParams.get('url') ?? undefined;
        const limitRaw = url.searchParams.get('limit');
        const limit =
          limitRaw !== null && Number.isFinite(Number(limitRaw)) && Number(limitRaw) > 0
            ? Math.floor(Number(limitRaw))
            : undefined;
        const overlays = await overlayStore.listOverlays({ url: targetUrl, limit });
        sendJson(res, 200, { ok: true, overlays });
        return;
      }

      // POST /api/overlays
      if (method === 'POST' && pathname === '/api/overlays') {
        const body = await readJsonBody(req);
        const overlay = await overlayStore.saveOverlay(body);
        broadcastOverlayEvent('overlay', { overlay });
        sendJson(res, 201, {
          ok: true,
          overlay,
          markdown: formatOverlaySummaryMarkdown(overlay),
        });
        return;
      }

      // POST /api/staging
      if (method === 'POST' && pathname === '/api/staging') {
        const body = (await readJsonBody(req)) as { imageBase64?: unknown; label?: unknown };
        if (typeof body?.imageBase64 !== 'string' || body.imageBase64.trim().length === 0) {
          sendJson(res, 400, { ok: false, error: 'imageBase64 is required' });
          return;
        }
        const buffer = decodeBase64Image(body.imageBase64);
        const label = typeof body.label === 'string' ? body.label : undefined;
        const info = await store.stageImage(buffer, label);
        sendJson(res, 201, {
          ok: true,
          stageId: info.stageId,
          url: `/annotate?stage=${encodeURIComponent(info.stageId)}`,
          width: info.width,
          height: info.height,
        });
        return;
      }

      // GET /api/staging/:stageId
      const stagingMatch = pathname.match(/^\/api\/staging\/([^/]+)$/);
      if (method === 'GET' && stagingMatch?.[1]) {
        const stageId = safeDecodeParam(stagingMatch[1]);
        if (!stageId) {
          sendJson(res, 400, { ok: false, error: 'Invalid stage ID' });
          return;
        }
        const staged = await store.getStagedImage(stageId);
        if (!staged) {
          sendJson(res, 404, { ok: false, error: 'Staged image not found' });
          return;
        }
        if (url.searchParams.get('raw') === '1') {
          sendText(res, 200, 'image/png', staged.buffer);
          return;
        }
        sendJson(res, 200, {
          ok: true,
          stageId: staged.stageId,
          label: staged.label,
          width: staged.width,
          height: staged.height,
          imageBase64: staged.buffer.toString('base64'),
        });
        return;
      }

      // GET / -> Unified M3 Workbench
      if (method === 'GET' && pathname === '/') {
        sendText(res, 200, 'text/html; charset=utf-8', renderWorkbenchHtml(requestLocale(req)));
        return;
      }

      // GET /favicon.ico -> avoid noisy 404s in browser consoles
      if (method === 'GET' && pathname === '/favicon.ico') {
        res.statusCode = 204;
        res.end();
        return;
      }

      // GET /annotate & static assets under packages/annotator/dist
      if (method === 'GET' && (pathname === '/annotate' || pathname === '/annotate/')) {
        const served = await tryServeAnnotatorAsset(res, annotatorDistDir, 'index.html');
        if (!served) {
          sendText(res, 200, 'text/html; charset=utf-8', renderFallbackAnnotatorHtml(requestLocale(req)));
        }
        return;
      }

      if (method === 'GET' && !pathname.startsWith('/api/')) {
        const assetPath = pathname.startsWith('/annotate/')
          ? pathname.slice('/annotate/'.length)
          : pathname.slice(1);
        if (await tryServeAnnotatorAsset(res, annotatorDistDir, assetPath)) {
          return;
        }
      }

      sendJson(res, 404, { ok: false, error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      if (err instanceof BatchValidationError || err instanceof HttpBodyError) {
        sendJson(res, err.statusCode, { ok: false, error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, 500, { ok: false, error: message });
    }
  });

  const listen = (): Promise<{ port: number; host: string; url: string }> =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(configuredPort, host, () => {
        server.removeListener('error', reject);
        const addr = server.address() as AddressInfo | null;
        activePort = addr?.port ?? configuredPort;
        resolve({
          port: activePort,
          host,
          url: `http://${host}:${activePort}`,
        });
      });
    });

  const close = (): Promise<void> =>
    new Promise((resolve, reject) => {
      clearInterval(sseKeepaliveTimer);
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // Ignore already-closed SSE connections
        }
      }
      sseClients.clear();
      if (!server.listening) {
        resolve();
        return;
      }
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
      server.closeAllConnections?.();
    });

  return {
    server,
    store,
    overlayStore,
    get port() {
      return activePort;
    },
    listen,
    close,
  };
}
