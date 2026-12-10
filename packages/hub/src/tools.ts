import {
  formatBatchListMarkdown,
  formatBatchMarkdown,
  type AnnotationBatch,
  type AnnotationMode,
  type BatchStatus,
  type BatchSummary,
} from '@point2ai/protocol';
import type { BatchStore } from './store.js';

export interface HubHealthInfo {
  ok: boolean;
  port: number;
  homeDir: string;
  openCount: number;
}

export async function fetchHubHealth(port: number, timeoutMs = 1000): Promise<HubHealthInfo | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as HubHealthInfo;
  } catch {
    return null;
  }
}

export async function isHubHealthy(port: number, timeoutMs = 600): Promise<boolean> {
  return (await fetchHubHealth(port, timeoutMs)) !== null;
}

export interface BatchToolService {
  getLatest: (args: { mode?: AnnotationMode; onlyOpen?: boolean }) => Promise<{
    found: boolean;
    batch?: AnnotationBatch;
    markdown: string;
  }>;
  listBatches: (args: {
    limit?: number;
    status?: BatchStatus;
    mode?: AnnotationMode;
    defaultLimit?: number;
  }) => Promise<{
    count: number;
    summaries: BatchSummary[];
    markdown: string;
  }>;
  getBatch: (id: string) => Promise<{
    batch: AnnotationBatch;
    markdown: string;
  } | null>;
  resolveBatch: (args: { id?: string; resolvedBy?: string }) => Promise<{
    resolved: boolean;
    batch?: AnnotationBatch;
    message: string;
  }>;
}

export function createBatchToolService(store: BatchStore): BatchToolService {
  return {
    async getLatest(args) {
      const batch = await store.getLatest({
        mode: args.mode,
        onlyOpen: args.onlyOpen === true,
      });
      if (!batch) {
        return { found: false, markdown: '暂无匹配的 point2ai 批注记录。' };
      }
      return { found: true, batch, markdown: formatBatchMarkdown(batch) };
    },

    async listBatches(args) {
      const fallback = args.defaultLimit ?? 20;
      const limit =
        typeof args.limit === 'number' && Number.isFinite(args.limit) && args.limit > 0
          ? Math.min(50, Math.floor(args.limit))
          : fallback;
      const summaries = await store.listBatches({
        limit,
        status: args.status,
        mode: args.mode,
      });
      return {
        count: summaries.length,
        summaries,
        markdown: formatBatchListMarkdown(summaries),
      };
    },

    async getBatch(id) {
      const cleanId = id.trim();
      if (!cleanId) return null;
      const batch = await store.getBatch(cleanId);
      if (!batch) return null;
      return { batch, markdown: formatBatchMarkdown(batch) };
    },

    async resolveBatch(args) {
      const cleanId = typeof args.id === 'string' && args.id.trim().length > 0 ? args.id.trim() : undefined;
      const resolvedBy =
        typeof args.resolvedBy === 'string' && args.resolvedBy.trim().length > 0
          ? args.resolvedBy.trim()
          : undefined;
      const updated = await store.resolveBatch(cleanId, resolvedBy);
      if (!updated) {
        return {
          resolved: false,
          message: cleanId ? `Batch not found: ${cleanId}` : '当前没有可标记为已处理的批注批次。',
        };
      }
      return {
        resolved: true,
        batch: updated,
        message: `Resolved batch ${updated.id} (status: ${updated.status}, resolvedAt: ${updated.resolvedAt ?? updated.updatedAt}).`,
      };
    },
  };
}
