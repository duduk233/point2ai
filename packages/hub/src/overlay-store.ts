import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createOverlayId,
  isOverlayExpired,
  matchesOverlayUrlPattern,
  validatePushOverlayRequest,
  type AgentOverlayPayload,
} from '@point2ai/protocol';
import { resolveHubConfig } from './config.js';
import { BatchValidationError } from './store.js';

const SAFE_OVERLAY_ID_RE = /^[a-zA-Z0-9_-]+$/;
const DEFAULT_MAX_OVERLAYS = 20;

export interface OverlayStoreOptions {
  homeDir?: string;
  maxOverlays?: number;
}

export interface ListOverlaysOptions {
  url?: string;
  limit?: number;
}

export interface ClearOverlayResult {
  clearedIds: string[];
}

async function atomicWriteJson(filePath: string, payload: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  const tmpPath = `${filePath}.${suffix}.tmp`;
  await fs.writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  await fs.rename(tmpPath, filePath);
}

async function readJsonIfExists<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

export class OverlayStore {
  readonly homeDir: string;
  readonly overlaysDir: string;
  readonly maxOverlays: number;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(options: OverlayStoreOptions = {}) {
    const cfg = resolveHubConfig({ homeDir: options.homeDir });
    this.homeDir = cfg.homeDir;
    this.overlaysDir = path.join(this.homeDir, 'overlays');
    this.maxOverlays =
      typeof options.maxOverlays === 'number' && options.maxOverlays > 0
        ? Math.floor(options.maxOverlays)
        : DEFAULT_MAX_OVERLAYS;
  }

  private enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.writeQueue.then(fn, fn);
    this.writeQueue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private overlayPath(id: string): string {
    if (!SAFE_OVERLAY_ID_RE.test(id)) {
      throw new BatchValidationError(`Invalid overlay ID: ${id}`);
    }
    return path.join(this.overlaysDir, `${id}.json`);
  }

  async saveOverlay(rawRequest: unknown): Promise<AgentOverlayPayload> {
    const validated = validatePushOverlayRequest(rawRequest);
    if (!validated.ok) {
      throw new BatchValidationError(validated.error);
    }

    return this.enqueueWrite(async () => {
      const now = new Date();
      const id = createOverlayId(now);
      const overlay: AgentOverlayPayload = {
        id,
        version: 1,
        createdAt: now.toISOString(),
        ...validated.data,
      };

      await atomicWriteJson(this.overlayPath(id), overlay);
      await this.pruneOverflow();
      return overlay;
    });
  }

  async getOverlay(id: string): Promise<AgentOverlayPayload | null> {
    if (!SAFE_OVERLAY_ID_RE.test(id)) return null;
    const found = await readJsonIfExists<AgentOverlayPayload>(this.overlayPath(id));
    if (!found) return null;
    if (isOverlayExpired(found)) {
      await fs.rm(this.overlayPath(id), { force: true }).catch(() => undefined);
      return null;
    }
    return found;
  }

  async listOverlays(options: ListOverlaysOptions = {}): Promise<AgentOverlayPayload[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.overlaysDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw err;
    }

    const nowMs = Date.now();
    const results: AgentOverlayPayload[] = [];
    const expiredFiles: string[] = [];

    for (const name of entries) {
      if (!name.endsWith('.json')) continue;
      const fullPath = path.join(this.overlaysDir, name);
      try {
        const parsed = await readJsonIfExists<AgentOverlayPayload>(fullPath);
        if (!parsed || typeof parsed.id !== 'string' || !Array.isArray(parsed.annotations)) {
          continue;
        }
        if (isOverlayExpired(parsed, nowMs)) {
          expiredFiles.push(fullPath);
          continue;
        }
        if (options.url && !matchesOverlayUrlPattern(options.url, parsed.urlPattern)) {
          continue;
        }
        results.push(parsed);
      } catch {
        // Ignore malformed files on disk
      }
    }

    if (expiredFiles.length > 0) {
      await Promise.all(expiredFiles.map((f) => fs.rm(f, { force: true }).catch(() => undefined)));
    }

    results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    if (typeof options.limit === 'number' && options.limit > 0) {
      return results.slice(0, Math.floor(options.limit));
    }
    return results;
  }

  async getLatestOverlay(options: { url?: string } = {}): Promise<AgentOverlayPayload | null> {
    const items = await this.listOverlays({ url: options.url, limit: 1 });
    return items[0] ?? null;
  }

  async clearOverlay(id?: string): Promise<ClearOverlayResult> {
    return this.enqueueWrite(async () => {
      if (id !== undefined) {
        if (!SAFE_OVERLAY_ID_RE.test(id)) {
          return { clearedIds: [] };
        }
        const target = this.overlayPath(id);
        const existed = await readJsonIfExists<AgentOverlayPayload>(target);
        if (!existed) {
          return { clearedIds: [] };
        }
        await fs.rm(target, { force: true });
        return { clearedIds: [id] };
      }

      const existing = await this.listOverlays();
      const clearedIds = existing.map((ov) => ov.id);
      await Promise.all(
        clearedIds.map((ovId) => fs.rm(this.overlayPath(ovId), { force: true }).catch(() => undefined)),
      );
      return { clearedIds };
    });
  }

  private async pruneOverflow(): Promise<void> {
    const all = await this.listOverlays();
    if (all.length <= this.maxOverlays) return;
    const toRemove = all.slice(this.maxOverlays);
    await Promise.all(
      toRemove.map((ov) => fs.rm(this.overlayPath(ov.id), { force: true }).catch(() => undefined)),
    );
  }
}
