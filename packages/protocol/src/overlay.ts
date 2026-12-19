import type { RectPx } from './types.js';
import { sanitizeString } from './validation.js';

export type AgentOverlayKind = 'changed' | 'question' | 'warning' | 'info' | 'highlight';

export const AGENT_OVERLAY_KINDS: readonly AgentOverlayKind[] = [
  'changed',
  'question',
  'warning',
  'info',
  'highlight',
] as const;

export const MAX_OVERLAY_ANNOTATIONS = 32;
export const MAX_OVERLAY_TTL_MS = 24 * 60 * 60 * 1000;

export interface AgentOverlayAnnotationInput {
  id?: string;
  selector?: string;
  textMatch?: string;
  rect?: RectPx;
  kind?: AgentOverlayKind;
  label: string;
  detail?: string;
  sourceHint?: string;
  allowReply?: boolean;
  replyPlaceholder?: string;
}

export interface AgentOverlayAnnotation {
  id: string;
  selector?: string;
  textMatch?: string;
  rect?: RectPx;
  kind: AgentOverlayKind;
  label: string;
  detail?: string;
  sourceHint?: string;
  allowReply: boolean;
  replyPlaceholder?: string;
}

export interface PushOverlayRequest {
  urlPattern?: string;
  title?: string;
  createdBy?: string;
  ttlMs?: number;
  annotations: AgentOverlayAnnotation[];
}

export interface AgentOverlayPayload {
  id: string;
  version: 1;
  urlPattern?: string;
  title?: string;
  createdBy?: string;
  createdAt: string;
  ttlMs?: number;
  annotations: AgentOverlayAnnotation[];
}

export interface OverlayValidationSuccess {
  ok: true;
  data: PushOverlayRequest;
}

export interface OverlayValidationFailure {
  ok: false;
  error: string;
}

export type OverlayValidationResult = OverlayValidationSuccess | OverlayValidationFailure;

const SAFE_OVERLAY_ITEM_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAgentOverlayKind(value: unknown): value is AgentOverlayKind {
  return (
    value === 'changed' ||
    value === 'question' ||
    value === 'warning' ||
    value === 'info' ||
    value === 'highlight'
  );
}

function sanitizeRectPx(raw: unknown): RectPx | undefined {
  if (!isRecord(raw)) return undefined;
  const { x, y, w, h } = raw;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof w !== 'number' ||
    typeof h !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    w <= 0 ||
    h <= 0
  ) {
    return undefined;
  }
  return {
    x: Math.round(x),
    y: Math.round(y),
    w: Math.max(1, Math.round(w)),
    h: Math.max(1, Math.round(h)),
  };
}

export function createOverlayId(now = new Date()): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const date = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`;
  const time = `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  return `ovl_${date}_${time}_${rand}`;
}

export function validatePushOverlayRequest(raw: unknown): OverlayValidationResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Overlay payload must be a JSON object' };
  }

  if (!Array.isArray(raw.annotations) || raw.annotations.length === 0) {
    return { ok: false, error: 'annotations must be a non-empty array' };
  }

  if (raw.annotations.length > MAX_OVERLAY_ANNOTATIONS) {
    return {
      ok: false,
      error: `annotations exceeds maximum limit of ${MAX_OVERLAY_ANNOTATIONS}`,
    };
  }

  const seenIds = new Set<string>();
  const annotations: AgentOverlayAnnotation[] = [];

  for (let i = 0; i < raw.annotations.length; i += 1) {
    const entry = raw.annotations[i];
    if (!isRecord(entry)) {
      return { ok: false, error: `annotations[${i}] must be an object` };
    }

    const label = sanitizeString(entry.label, 300);
    if (!label) {
      return { ok: false, error: `annotations[${i}].label is required` };
    }

    const selector =
      typeof entry.selector === 'string' ? sanitizeString(entry.selector, 512) : '';
    const textMatch =
      typeof entry.textMatch === 'string' ? sanitizeString(entry.textMatch, 200) : '';
    const rect = sanitizeRectPx(entry.rect);

    if (!selector && !textMatch && !rect) {
      return {
        ok: false,
        error: `annotations[${i}] must specify at least one target: selector, textMatch, or rect`,
      };
    }

    if (entry.kind !== undefined && !isAgentOverlayKind(entry.kind)) {
      return {
        ok: false,
        error: `annotations[${i}].kind must be one of: ${AGENT_OVERLAY_KINDS.join(', ')}`,
      };
    }
    const kind: AgentOverlayKind = isAgentOverlayKind(entry.kind) ? entry.kind : 'info';

    let id = `ann_${i + 1}`;
    if (typeof entry.id === 'string' && entry.id.trim().length > 0) {
      const candidate = entry.id.trim();
      if (!SAFE_OVERLAY_ITEM_ID_RE.test(candidate)) {
        return {
          ok: false,
          error: `annotations[${i}].id contains invalid characters`,
        };
      }
      id = candidate;
    }
    while (seenIds.has(id)) {
      id = `${id}_${i + 1}`;
    }
    seenIds.add(id);

    const detail =
      typeof entry.detail === 'string' ? sanitizeString(entry.detail, 2000) : '';
    const sourceHint =
      typeof entry.sourceHint === 'string' ? sanitizeString(entry.sourceHint, 300) : '';
    const replyPlaceholder =
      typeof entry.replyPlaceholder === 'string'
        ? sanitizeString(entry.replyPlaceholder, 160)
        : '';
    const allowReply =
      typeof entry.allowReply === 'boolean' ? entry.allowReply : kind === 'question';

    annotations.push({
      id,
      kind,
      label,
      allowReply,
      ...(selector ? { selector } : {}),
      ...(textMatch ? { textMatch } : {}),
      ...(rect ? { rect } : {}),
      ...(detail ? { detail } : {}),
      ...(sourceHint ? { sourceHint } : {}),
      ...(replyPlaceholder ? { replyPlaceholder } : {}),
    });
  }

  const urlPattern =
    typeof raw.urlPattern === 'string' ? sanitizeString(raw.urlPattern, 512) : '';
  const title = typeof raw.title === 'string' ? sanitizeString(raw.title, 200) : '';
  const createdBy =
    typeof raw.createdBy === 'string' ? sanitizeString(raw.createdBy, 120) : '';

  let ttlMs: number | undefined;
  if (raw.ttlMs !== undefined) {
    if (typeof raw.ttlMs !== 'number' || !Number.isFinite(raw.ttlMs) || raw.ttlMs <= 0) {
      return { ok: false, error: 'ttlMs must be a positive number' };
    }
    ttlMs = Math.min(Math.round(raw.ttlMs), MAX_OVERLAY_TTL_MS);
  }

  return {
    ok: true,
    data: {
      annotations,
      ...(urlPattern ? { urlPattern } : {}),
      ...(title ? { title } : {}),
      ...(createdBy ? { createdBy } : {}),
      ...(ttlMs !== undefined ? { ttlMs } : {}),
    },
  };
}

/**
 * Safe wildcard/prefix URL matcher (no regex backtracking / ReDoS).
 * - Empty/undefined pattern matches any URL.
 * - Patterns containing `*` match segments in order.
 * - Patterns without `*` match exact URL or prefix.
 */
export function matchesOverlayUrlPattern(pageUrl: string, urlPattern?: string): boolean {
  const pattern = urlPattern?.trim();
  if (!pattern || pattern === '*') return true;
  const normalizedUrl = pageUrl.trim();
  if (!normalizedUrl) return false;

  if (!pattern.includes('*')) {
    return normalizedUrl === pattern || normalizedUrl.startsWith(pattern);
  }

  const parts = pattern.split('*');
  let cursor = 0;

  if (parts[0] && !normalizedUrl.startsWith(parts[0])) {
    return false;
  }
  cursor = parts[0]?.length ?? 0;

  for (let i = 1; i < parts.length - 1; i += 1) {
    const seg = parts[i];
    if (!seg) continue;
    const found = normalizedUrl.indexOf(seg, cursor);
    if (found === -1) return false;
    cursor = found + seg.length;
  }

  const last = parts[parts.length - 1];
  if (last) {
    const idx = normalizedUrl.lastIndexOf(last);
    if (idx === -1 || idx < cursor || idx + last.length !== normalizedUrl.length) {
      return false;
    }
  }

  return true;
}

export function isOverlayExpired(overlay: AgentOverlayPayload, nowMs = Date.now()): boolean {
  if (overlay.ttlMs === undefined) return false;
  const createdMs = Date.parse(overlay.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return createdMs + overlay.ttlMs <= nowMs;
}

export function formatOverlaySummaryMarkdown(overlay: AgentOverlayPayload): string {
  const lines: string[] = [];
  const heading = overlay.title ? `AI Overlay \`${overlay.id}\` — ${overlay.title}` : `AI Overlay \`${overlay.id}\``;
  lines.push(`# ${heading}`);
  lines.push('');
  lines.push(`- **Overlay ID**: \`${overlay.id}\``);
  if (overlay.urlPattern) {
    lines.push(`- **URL Pattern**: \`${overlay.urlPattern}\``);
  }
  if (overlay.createdBy) {
    lines.push(`- **Created By**: ${overlay.createdBy}`);
  }
  lines.push(`- **Annotations**: ${overlay.annotations.length}`);
  lines.push('');

  for (let i = 0; i < overlay.annotations.length; i += 1) {
    const item = overlay.annotations[i]!;
    const target = item.selector
      ? `\`${item.selector}\``
      : item.textMatch
        ? `text="${item.textMatch}"`
        : item.rect
          ? `rect(${item.rect.x},${item.rect.y},${item.rect.w}x${item.rect.h})`
          : '(unknown)';
    const source = item.sourceHint ? ` (${item.sourceHint})` : '';
    lines.push(`${i + 1}. **[${item.kind}]** ${target}${source} — ${item.label}`);
  }

  return lines.join('\n');
}

export function formatOverlayListMarkdown(overlays: AgentOverlayPayload[]): string {
  if (overlays.length === 0) {
    return 'No active AI overlays.';
  }
  const lines: string[] = [
    '| Overlay ID | Title | URL Pattern | Items | Created At |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const ov of overlays) {
    const title = (ov.title ?? '(untitled)').replace(/\|/g, '\\|');
    const pat = (ov.urlPattern ?? '*').replace(/\|/g, '\\|');
    lines.push(`| \`${ov.id}\` | ${title} | \`${pat}\` | ${ov.annotations.length} | ${ov.createdAt} |`);
  }
  return lines.join('\n');
}
