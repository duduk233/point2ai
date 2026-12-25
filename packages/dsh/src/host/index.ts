import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import {
  BatchStore,
  BatchValidationError,
  HttpBodyError,
  SAFE_ID_RE,
  copyToClipboard,
  createBatchToolService,
  createHubServer,
  isHubHealthy,
  readJsonBody,
  rejectCrossSiteRequest,
  resolveHubConfig,
  safeDecodeParam,
  sendJson,
  serveBatchAssetFile,
  type HubServerInstance,
  tr,
} from '@point2ai/hub';
import {
  formatBatchMarkdown,
  type AnnotationBatch,
  type AnnotationMode,
  type BatchStatus,
  type SubmitBatchRequest,
} from '@point2ai/protocol';

export const name = 'dsh-plugin-point2ai';
export const inject = ['tools', 'webServer'];
export const API_PREFIX = '/point2ai/api';

const MAX_SMALL_JSON_BYTES = 1024 * 1024;

export interface BatchAssetPreview {
  indexUrl?: string;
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

function buildAssetPreview(batch: AnnotationBatch): BatchAssetPreview {
  const cropUrls: string[] = [];
  let indexUrl: string | undefined;
  let originalUrl: string | undefined;

  if (batch.mode === 'image') {
    if (batch.context.indexImagePath) {
      indexUrl = `${API_PREFIX}/batches/${encodeURIComponent(batch.id)}/assets/index.png`;
    }
    if (batch.context.originalImagePath) {
      originalUrl = `${API_PREFIX}/batches/${encodeURIComponent(batch.id)}/assets/original.png`;
    }
    for (const item of batch.items) {
      if (item.target.cropPath) {
        const base = path.basename(item.target.cropPath);
        cropUrls.push(
          `${API_PREFIX}/batches/${encodeURIComponent(batch.id)}/assets/crops/${encodeURIComponent(base)}`,
        );
      }
    }
  } else if (batch.context.cleanScreenshotPath) {
    originalUrl = `${API_PREFIX}/batches/${encodeURIComponent(batch.id)}/assets/original.png`;
  }

  return { indexUrl, originalUrl, cropUrls };
}

function resolveEmbeddedAnnotatorDistDir(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.join(here, 'annotator');
  return existsSync(path.join(candidate, 'index.html')) ? candidate : undefined;
}

export function registerPoint2aiTools(ctx: Context, store: BatchStore): void {
  const service = createBatchToolService(store);

  ctx.tools.register(
    defineTool<{ mode?: AnnotationMode; onlyOpen?: boolean; includeJson?: boolean }, unknown>({
      name: 'point2ai_get_latest',
      description:
        tr('获取用户通过 point2ai（浏览器扩展或桌面截图画布）提交的最新待处理 UI 批注。返回纯文本优先的结构化 Markdown（包含精准 CSS 选择器/源码线索或像素坐标、干净原图与切片路径）。默认非破坏性只读。', 'Get the latest open UI annotations the user submitted through point2ai (browser extension or screenshot canvas). Returns structured Markdown with CSS selectors and source hints or pixel coordinates, plus paths to the unmarked original and crops. Read-only.'),
      parameters: {
        mode: {
          type: 'string',
          enum: ['web', 'image'],
          description: tr('可选按模式过滤：web（网页元素）或 image（桌面/静态图框选）。', 'Optional filter: web (page elements) or image (screenshots).'),
        },
        onlyOpen: {
          type: 'boolean',
          description: tr('默认为 true：只返回尚未标记为 resolved 的最新批注。传 false 可回看已完成的批次。', 'Defaults to true: only batches not yet resolved. Pass false to look back at finished ones.'),
        },
        includeJson: {
          type: 'boolean',
          description: tr('为 true 时额外附带原始 JSON 结构。', 'Also return the raw JSON.'),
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
        const result = await service.getLatest(args);
        if (!result.batch) {
          return { ok: true, found: false, markdown: result.markdown };
        }
        return args.includeJson
          ? { ok: true, found: true, markdown: result.markdown, batch: result.batch }
          : { ok: true, found: true, markdown: result.markdown };
      },
    }),
  );

  ctx.tools.register(
    defineTool<{ limit?: number; status?: BatchStatus; mode?: AnnotationMode }, unknown>({
      name: 'point2ai_list_batches',
      description: tr('列出最近的 point2ai UI 批注批次摘要列表（支持按状态和模式过滤）。', 'List recent point2ai annotation batches, optionally filtered by status and mode.'),
      parameters: {
        limit: {
          type: 'integer',
          description: tr('返回最大条数，默认 10，最多 50。', 'Maximum number of batches. Defaults to 10, at most 50.'),
        },
        status: {
          type: 'string',
          enum: ['open', 'resolved'],
          description: tr('按处理状态过滤：open 或 resolved。', 'Filter by status: open or resolved.'),
        },
        mode: {
          type: 'string',
          enum: ['web', 'image'],
          description: tr('按来源模式过滤：web 或 image。', 'Filter by mode: web or image.'),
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
        const result = await service.listBatches({
          ...args,
          defaultLimit: 10,
        });
        return {
          ok: true,
          count: result.count,
          markdown: result.markdown,
          batches: result.summaries,
        };
      },
    }),
  );

  ctx.tools.register(
    defineTool<{ id: string; includeJson?: boolean }, unknown>({
      name: 'point2ai_get_batch',
      description: tr('按批注批次 ID 读取完整的 point2ai 批注详情与定位信息。', 'Read one point2ai annotation batch in full by its ID.'),
      parameters: {
        id: {
          type: 'string',
          required: true,
          description: tr('批注批次 ID（例如 b_20261210_102756_ab12）。', 'Batch ID, for example b_20261210_102756_ab12.'),
        },
        includeJson: {
          type: 'boolean',
          description: tr('为 true 时额外返回完整 JSON。', 'Also return the full JSON.'),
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
        const found = await service.getBatch(args.id);
        if (!found) {
          throw new Error(`Batch not found: ${args.id}`);
        }
        return args.includeJson
          ? { ok: true, markdown: found.markdown, batch: found.batch }
          : { ok: true, markdown: found.markdown };
      },
    }),
  );

  ctx.tools.register(
    defineTool<{ id?: string; resolvedBy?: string }, unknown>({
      name: 'point2ai_resolve_batch',
      description: tr('在完成界面修改后，将指定（或最新待处理）的 point2ai 批注批次标记为 resolved。', 'After finishing the UI change, mark the given (or latest open) point2ai batch as resolved.'),
      parameters: {
        id: {
          type: 'string',
          description: tr('可选批次 ID；省略时默认标记最新一条未处理的批注。', 'Optional batch ID. Defaults to the latest open batch.'),
        },
        resolvedBy: {
          type: 'string',
          description: tr('可选处理方标识，默认为 deepseek-harness。', 'Optional name of who resolved it. Defaults to deepseek-harness.'),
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
        const result = await service.resolveBatch({
          id: args.id,
          resolvedBy: args.resolvedBy || 'deepseek-harness',
        });
        if (!result.batch) {
          return { ok: true, resolved: false, message: tr('当前没有可标记为已处理的批注批次。', 'There is no open batch to resolve.') };
        }
        return {
          ok: true,
          resolved: true,
          id: result.batch.id,
          status: result.batch.status,
          message: tr(`已将批注批次 ${result.batch.id} 标记为 resolved。`, `Batch ${result.batch.id} is now resolved.`),
        };
      },
    }),
  );
}

export interface CreateDshHandlerOptions {
  store: BatchStore;
  hubPort: number;
  noClipboard?: boolean;
}

export function createDshHandler(options: CreateDshHandlerOptions) {
  const { store, hubPort, noClipboard = false } = options;

  return async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // The host only fences its own /api channel; plugin prefix routes arrive unchecked.
    const rejection = rejectCrossSiteRequest(req);
    if (rejection) {
      sendJson(res, rejection.statusCode, { ok: false, error: rejection.error }, { noStore: true });
      return;
    }

    const method = req.method ?? 'GET';
    const rawUrl = req.url ?? '/';
    if (rawUrl.includes('..')) {
      sendJson(res, 400, { ok: false, error: 'Invalid path' }, { noStore: true });
      return;
    }

    const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
    const relPath = parsedUrl.pathname.startsWith(API_PREFIX)
      ? parsedUrl.pathname.slice(API_PREFIX.length) || '/'
      : parsedUrl.pathname;

    try {
      // GET /point2ai/api/status
      if (method === 'GET' && relPath === '/status') {
        const [all, hubOnline] = await Promise.all([
          store.listBatches({ limit: 50 }),
          isHubHealthy(hubPort),
        ]);
        const openCount = all.filter((b) => b.status === 'open').length;
        sendJson(
          res,
          200,
          {
            ok: true,
            hubPort,
            hubOnline,
            hubUrl: `http://127.0.0.1:${hubPort}`,
            openCount,
            totalCount: all.length,
          },
          { noStore: true },
        );
        return;
      }

      // POST /point2ai/api/batches
      if (method === 'POST' && relPath === '/batches') {
        const body = (await readJsonBody(req)) as SubmitBatchRequest;
        const { batch, markdown } = await store.saveBatch(body);
        const clipboardCopied = await copyToClipboard(markdown, { disabled: noClipboard });
        sendJson(res, 201, { ok: true, batch, markdown, clipboardCopied }, { noStore: true });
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
        sendJson(res, 200, { ok: true, batches: cards, openCount }, { noStore: true });
        return;
      }

      // GET /point2ai/api/batches/:id/assets/(crops/)?:file
      const assetMatch = relPath.match(/^\/batches\/([^/]+)\/assets\/(?:(crops)\/)?([^/]+)$/);
      if (method === 'GET' && assetMatch) {
        await serveBatchAssetFile(
          res,
          store.homeDir,
          assetMatch[1] ?? '',
          assetMatch[3] ?? '',
          assetMatch[2] === 'crops',
          { noStore: true },
        );
        return;
      }

      // GET /point2ai/api/batches/:id
      const getBatchMatch = relPath.match(/^\/batches\/([^/]+)$/);
      if (method === 'GET' && getBatchMatch?.[1]) {
        const id = safeDecodeParam(getBatchMatch[1]);
        if (!id || !SAFE_ID_RE.test(id)) {
          sendJson(res, 400, { ok: false, error: 'Invalid batch ID' }, { noStore: true });
          return;
        }
        const batch = await store.getBatch(id);
        if (!batch) {
          sendJson(res, 404, { ok: false, error: `Batch not found: ${id}` }, { noStore: true });
          return;
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            batch,
            markdown: formatBatchMarkdown(batch),
            assets: buildAssetPreview(batch),
          },
          { noStore: true },
        );
        return;
      }

      // POST /point2ai/api/batches/:id/resolve
      const resolveMatch = relPath.match(/^\/batches\/([^/]+)\/resolve$/);
      if (method === 'POST' && resolveMatch?.[1]) {
        const id = safeDecodeParam(resolveMatch[1]);
        if (!id || !SAFE_ID_RE.test(id)) {
          sendJson(res, 400, { ok: false, error: 'Invalid batch ID' }, { noStore: true });
          return;
        }
        const body = (await readJsonBody(req, {
          maxBytes: MAX_SMALL_JSON_BYTES,
          allowEmpty: true,
        })) as Record<string, unknown>;
        const resolvedBy =
          typeof body.resolvedBy === 'string' && body.resolvedBy.trim()
            ? body.resolvedBy.trim()
            : 'deepseek-harness';
        const batch = await store.resolveBatch(id, resolvedBy);
        if (!batch) {
          sendJson(res, 404, { ok: false, error: `Batch not found: ${id}` }, { noStore: true });
          return;
        }
        sendJson(res, 200, { ok: true, batch }, { noStore: true });
        return;
      }

      sendJson(res, 404, { ok: false, error: `Not found: ${method} ${relPath}` }, { noStore: true });
    } catch (err) {
      if (err instanceof BatchValidationError || err instanceof HttpBodyError) {
        sendJson(res, err.statusCode, { ok: false, error: err.message }, { noStore: true });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { ok: false, error: message }, { noStore: true });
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
            annotatorDistDir: resolveEmbeddedAnnotatorDistDir(),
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

  void ensureHub().catch((err) => {
    console.warn('[point2ai] failed to auto-start embedded hub:', err);
  });

  ctx.effect(() => {
    return () => {
      if (embeddedHub) {
        void embeddedHub.close();
        embeddedHub = null;
      }
    };
  }, 'point2ai: embedded hub cleanup');

  registerPoint2aiTools(ctx, store);

  const handler = createDshHandler({
    store,
    hubPort: config.port,
    noClipboard: config.noClipboard,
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
