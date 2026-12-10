import type {
  AnnotationBatch,
  BatchSummary,
  RectNorm,
  RectPx,
  SubmitBatchRequest,
} from './types.js';

export interface ValidationSuccess {
  ok: true;
  data: SubmitBatchRequest;
}

export interface ValidationFailure {
  ok: false;
  error: string;
}

export type ValidationResult = ValidationSuccess | ValidationFailure;

export function createBatchId(now = new Date()): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const date = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`;
  const time = `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  return `b_${date}_${time}_${rand}`;
}

export function sanitizeString(input: unknown, maxLength = 2000): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim();
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength)}…` : trimmed;
}

export function clampRect(rect: RectPx, maxWidth: number, maxHeight: number, minSize = 1): RectPx {
  const safeW = Math.max(1, Math.round(maxWidth));
  const safeH = Math.max(1, Math.round(maxHeight));
  const x = Math.max(0, Math.min(safeW - minSize, Math.round(rect.x)));
  const y = Math.max(0, Math.min(safeH - minSize, Math.round(rect.y)));
  const w = Math.max(minSize, Math.min(safeW - x, Math.round(rect.w)));
  const h = Math.max(minSize, Math.min(safeH - y, Math.round(rect.h)));
  return { x, y, w, h };
}

export function normalizeRect(rect: RectPx, width: number, height: number): RectNorm {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const round4 = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 10000) / 10000;
  return {
    x: round4(rect.x / safeW),
    y: round4(rect.y / safeH),
    w: round4(rect.w / safeW),
    h: round4(rect.h / safeH),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteRect(value: unknown, allowZeroSize: boolean): value is RectPx {
  if (!isRecord(value)) return false;
  const { x, y, w, h } = value;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof w !== 'number' ||
    typeof h !== 'number'
  ) {
    return false;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
    return false;
  }
  return allowZeroSize ? w >= 0 && h >= 0 : w > 0 && h > 0;
}

function sanitizeStringRecord(value: unknown, maxEntries = 24): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(value)) {
    if (count >= maxEntries) break;
    if (typeof v === 'string' && v.trim().length > 0) {
      out[sanitizeString(k, 64)] = sanitizeString(v, 240);
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

export function validateSubmitRequest(payload: unknown): ValidationResult {
  if (!isRecord(payload)) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }

  const { mode, context, items } = payload;
  if (mode !== 'web' && mode !== 'image') {
    return { ok: false, error: 'mode must be "web" or "image"' };
  }
  if (!isRecord(context)) {
    return { ok: false, error: 'context must be an object' };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: 'items must be a non-empty array' };
  }

  if (mode === 'web') {
    const url = sanitizeString(context.url, 2048);
    if (!url) return { ok: false, error: 'web context.url is required' };
    const viewportRaw = context.viewport;
    if (
      !isRecord(viewportRaw) ||
      typeof viewportRaw.width !== 'number' ||
      typeof viewportRaw.height !== 'number' ||
      viewportRaw.width <= 0 ||
      viewportRaw.height <= 0
    ) {
      return { ok: false, error: 'web context.viewport must have positive width and height' };
    }
    const dpr =
      typeof viewportRaw.dpr === 'number' && Number.isFinite(viewportRaw.dpr) && viewportRaw.dpr > 0
        ? viewportRaw.dpr
        : 1;

    const validatedItems = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!isRecord(item)) return { ok: false, error: `items[${i}] must be an object` };
      const note = sanitizeString(item.note, 4000);
      if (!note) return { ok: false, error: `items[${i}].note is required` };

      const target = item.target;
      if (!isRecord(target) || target.kind !== 'web') {
        return { ok: false, error: `items[${i}].target must have kind="web"` };
      }
      const selector = sanitizeString(target.selector, 512);
      const tagName = sanitizeString(target.tagName, 32).toLowerCase();
      if (!selector || !tagName) {
        return { ok: false, error: `items[${i}].target requires selector and tagName` };
      }
      if (!isFiniteRect(target.rect, true)) {
        return { ok: false, error: `items[${i}].target.rect is invalid` };
      }

      const breadcrumb = Array.isArray(target.breadcrumb)
        ? target.breadcrumb
            .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
            .slice(-6)
            .map((b) => sanitizeString(b, 80))
        : [];

      let sourceLocation = undefined;
      if (isRecord(target.sourceLocation) && typeof target.sourceLocation.file === 'string') {
        const file = sanitizeString(target.sourceLocation.file, 512);
        if (file) {
          sourceLocation = {
            file,
            line:
              typeof target.sourceLocation.line === 'number' && target.sourceLocation.line > 0
                ? Math.round(target.sourceLocation.line)
                : undefined,
            column:
              typeof target.sourceLocation.column === 'number' && target.sourceLocation.column > 0
                ? Math.round(target.sourceLocation.column)
                : undefined,
            componentName:
              typeof target.sourceLocation.componentName === 'string'
                ? sanitizeString(target.sourceLocation.componentName, 120)
                : undefined,
            framework:
              typeof target.sourceLocation.framework === 'string'
                ? sanitizeString(target.sourceLocation.framework, 40)
                : undefined,
          };
        }
      }

      validatedItems.push({
        note,
        target: {
          kind: 'web' as const,
          selector,
          breadcrumb,
          tagName,
          rect: {
            x: Math.round(target.rect.x),
            y: Math.round(target.rect.y),
            w: Math.round(target.rect.w),
            h: Math.round(target.rect.h),
          },
          textPreview:
            typeof target.textPreview === 'string'
              ? sanitizeString(target.textPreview, 160)
              : undefined,
          attributes: sanitizeStringRecord(target.attributes, 16),
          computedStyles: sanitizeStringRecord(target.computedStyles, 24),
          outerHtmlSnippet: sanitizeString(target.outerHtmlSnippet ?? '', 1400),
          sourceLocation,
        },
      });
    }

    const cleanScreenshotBase64 =
      typeof payload.cleanScreenshotBase64 === 'string' && payload.cleanScreenshotBase64.length > 0
        ? payload.cleanScreenshotBase64
        : undefined;

    return {
      ok: true,
      data: {
        mode: 'web',
        context: {
          url,
          title: sanitizeString(context.title ?? '', 300),
          viewport: {
            width: Math.round(viewportRaw.width),
            height: Math.round(viewportRaw.height),
            dpr,
          },
          userAgent:
            typeof context.userAgent === 'string' ? sanitizeString(context.userAgent, 300) : undefined,
        },
        items: validatedItems,
        cleanScreenshotBase64,
      },
    };
  }

  // mode === 'image'
  const source = context.source;
  if (source !== 'capture' && source !== 'paste' && source !== 'file') {
    return { ok: false, error: 'image context.source must be "capture", "paste", or "file"' };
  }
  const width = context.width;
  const height = context.height;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { ok: false, error: 'image context.width and height must be positive numbers' };
  }
  const originalImageBase64 = payload.originalImageBase64;
  if (typeof originalImageBase64 !== 'string' || originalImageBase64.trim().length === 0) {
    return { ok: false, error: 'originalImageBase64 is required for image mode' };
  }

  const imgW = Math.round(width);
  const imgH = Math.round(height);
  const validatedItems = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!isRecord(item)) return { ok: false, error: `items[${i}] must be an object` };
    const note = sanitizeString(item.note, 4000);
    if (!note) return { ok: false, error: `items[${i}].note is required` };

    const target = item.target;
    if (!isRecord(target) || target.kind !== 'image') {
      return { ok: false, error: `items[${i}].target must have kind="image"` };
    }
    const shape: 'box' | 'point' = target.shape === 'point' ? 'point' : 'box';
    if (!isFiniteRect(target.px, shape === 'point')) {
      return { ok: false, error: `items[${i}].target.px is invalid` };
    }

    const px =
      shape === 'box'
        ? clampRect(target.px, imgW, imgH, 1)
        : {
            x: Math.max(0, Math.min(imgW - 1, Math.round(target.px.x))),
            y: Math.max(0, Math.min(imgH - 1, Math.round(target.px.y))),
            w: 0,
            h: 0,
          };

    validatedItems.push({
      note,
      target: {
        kind: 'image' as const,
        shape,
        px,
        norm: normalizeRect(px, imgW, imgH),
      },
    });
  }

  return {
    ok: true,
    data: {
      mode: 'image',
      context: {
        source,
        sourceLabel:
          typeof context.sourceLabel === 'string'
            ? sanitizeString(context.sourceLabel, 240)
            : undefined,
        width: imgW,
        height: imgH,
        dpr:
          typeof context.dpr === 'number' && Number.isFinite(context.dpr) && context.dpr > 0
            ? context.dpr
            : undefined,
      },
      items: validatedItems,
      originalImageBase64,
    },
  };
}

export function buildBatchSummary(batch: AnnotationBatch): BatchSummary {
  const previewNotes = batch.items.slice(0, 3).map((item) => sanitizeString(item.note, 80));

  if (batch.mode === 'web') {
    const ctx = batch.context;
    return {
      id: batch.id,
      mode: batch.mode,
      status: batch.status,
      createdAt: batch.createdAt,
      updatedAt: batch.updatedAt,
      itemCount: batch.items.length,
      title: ctx.title || ctx.url || 'Web Annotation',
      targetLabel: ctx.url,
      previewNotes,
    };
  }

  const ctx = batch.context;
  return {
    id: batch.id,
    mode: batch.mode,
    status: batch.status,
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
    itemCount: batch.items.length,
    title: ctx.sourceLabel || `Image (${ctx.width}x${ctx.height})`,
    targetLabel: `${ctx.source} ${ctx.width}x${ctx.height}`,
    previewNotes,
  };
}
