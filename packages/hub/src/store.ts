import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildBatchSummary,
  computeContextualCropRect,
  createBatchId,
  formatBatchMarkdown,
  sanitizeString,
  validateSubmitRequest,
  type AnnotationBatch,
  type AnnotationItem,
  type AnnotationMode,
  type BatchStatus,
  type BatchSummary,
  type ImageAnnotationBatch,
  type ImageAnnotationItem,
  type ImageContext,
  type ImageTarget,
  type SubmitBatchRequest,
  type SubmitImageBatchRequest,
  type SubmitWebBatchRequest,
  type WebAnnotationBatch,
  type WebAnnotationItem,
  type WebContext,
} from '@point2ai/protocol';
import { resolveHubConfig } from './config.js';
import {
  cropCleanImage,
  getBufferDimensions,
  getImageDimensions,
  renderIndexImage,
} from './cropper.js';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const DATA_URL_BASE64_RE = /^data:image\/[a-zA-Z0-9.+-]+;base64,/i;
const MAX_STAGED_IMAGES = 20;

export class BatchValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'BatchValidationError';
  }
}

export interface BatchStoreOptions {
  homeDir?: string;
  maxBatches?: number;
}

export interface ListBatchesOptions {
  limit?: number;
  status?: BatchStatus;
  mode?: AnnotationMode;
}

export interface GetLatestOptions {
  mode?: AnnotationMode;
  onlyOpen?: boolean;
}

export interface SaveBatchResult {
  batch: AnnotationBatch;
  markdown: string;
}

export interface StagedImageInfo {
  stageId: string;
  label?: string;
  width: number;
  height: number;
  createdAt: string;
  filePath: string;
}

export interface StagedImageRecord extends Omit<StagedImageInfo, 'filePath'> {
  buffer: Buffer;
}

export function decodeBase64Image(input: string): Buffer {
  const cleaned = input.trim().replace(DATA_URL_BASE64_RE, '').replace(/\s+/g, '');
  if (!cleaned) {
    throw new BatchValidationError('Base64 image payload is empty');
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length === 0) {
    throw new BatchValidationError('Decoded image buffer is empty');
  }
  return buf;
}

async function atomicWriteFile(filePath: string, data: string | Uint8Array): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  const tmpPath = `${filePath}.${suffix}.tmp`;
  await fs.writeFile(tmpPath, data);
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

export class BatchStore {
  readonly homeDir: string;
  readonly maxBatches: number;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(options: BatchStoreOptions = {}) {
    const cfg = resolveHubConfig({
      homeDir: options.homeDir,
      maxBatches: options.maxBatches,
    });
    this.homeDir = cfg.homeDir;
    this.maxBatches = cfg.maxBatches;
  }

  private get batchesDir(): string {
    return path.join(this.homeDir, 'batches');
  }

  private get assetsDir(): string {
    return path.join(this.homeDir, 'assets');
  }

  private get stagingDir(): string {
    return path.join(this.homeDir, 'staging');
  }

  private get indexPath(): string {
    return path.join(this.homeDir, 'index.json');
  }

  private get latestPath(): string {
    return path.join(this.homeDir, 'latest.json');
  }

  private batchJsonPath(id: string): string {
    return path.join(this.batchesDir, `${id}.json`);
  }

  private batchAssetDir(id: string): string {
    return path.join(this.assetsDir, id);
  }

  private withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.catch(() => undefined);
    return next;
  }

  private async ensureLayout(): Promise<void> {
    await Promise.all([
      fs.mkdir(this.batchesDir, { recursive: true }),
      fs.mkdir(this.assetsDir, { recursive: true }),
      fs.mkdir(this.stagingDir, { recursive: true }),
    ]);
  }

  private async allocateBatchId(): Promise<string> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const candidate = createBatchId();
      try {
        await fs.access(this.batchJsonPath(candidate));
      } catch {
        return candidate;
      }
    }
    return `${createBatchId()}_${crypto.randomBytes(2).toString('hex')}`;
  }

  private async readAllSummariesFromDisk(): Promise<BatchSummary[]> {
    const indexed = await readJsonIfExists<BatchSummary[]>(this.indexPath);
    if (Array.isArray(indexed)) {
      return indexed;
    }
    return this.rebuildSummariesFromBatchesDir();
  }

  private async rebuildSummariesFromBatchesDir(): Promise<BatchSummary[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.batchesDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw err;
    }

    const batches: AnnotationBatch[] = [];
    for (const name of entries) {
      if (!name.endsWith('.json')) continue;
      const batch = await readJsonIfExists<AnnotationBatch>(path.join(this.batchesDir, name));
      if (batch && typeof batch.id === 'string') {
        batches.push(batch);
      }
    }
    batches.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return batches.map((b) => buildBatchSummary(b));
  }

  private async pruneOldBatches(summaries: BatchSummary[]): Promise<BatchSummary[]> {
    if (summaries.length <= this.maxBatches) {
      return summaries;
    }
    const kept = summaries.slice(0, this.maxBatches);
    const evicted = summaries.slice(this.maxBatches);
    for (const old of evicted) {
      if (!SAFE_ID_RE.test(old.id)) continue;
      await Promise.all([
        fs.rm(this.batchJsonPath(old.id), { force: true }),
        fs.rm(this.batchAssetDir(old.id), { recursive: true, force: true }),
      ]);
    }
    return kept;
  }

  saveBatch(req: SubmitBatchRequest): Promise<SaveBatchResult> {
    const validation = validateSubmitRequest(req);
    if (!validation.ok) {
      return Promise.reject(new BatchValidationError(validation.error));
    }
    const validated = validation.data;

    return this.withWriteLock(async () => {
      await this.ensureLayout();
      const id = await this.allocateBatchId();
      const now = new Date().toISOString();

      const batch =
        validated.mode === 'web'
          ? await this.buildWebBatch(id, now, validated)
          : await this.buildImageBatch(id, now, validated);

      const markdown = formatBatchMarkdown(batch);

      await atomicWriteFile(this.batchJsonPath(id), `${JSON.stringify(batch, null, 2)}\n`);

      const currentSummaries = await this.readAllSummariesFromDisk();
      const filtered = currentSummaries.filter((s) => s.id !== id);
      const updatedSummaries = await this.pruneOldBatches([buildBatchSummary(batch), ...filtered]);

      await atomicWriteFile(this.indexPath, `${JSON.stringify(updatedSummaries, null, 2)}\n`);
      await atomicWriteFile(this.latestPath, `${JSON.stringify(batch, null, 2)}\n`);

      return { batch, markdown };
    });
  }

  private async buildWebBatch(
    id: string,
    now: string,
    req: SubmitWebBatchRequest,
  ): Promise<WebAnnotationBatch> {
    let cleanScreenshotPath: string | undefined;
    if (req.cleanScreenshotBase64) {
      const buf = decodeBase64Image(req.cleanScreenshotBase64);
      cleanScreenshotPath = path.join(this.batchAssetDir(id), 'original.png');
      await atomicWriteFile(cleanScreenshotPath, buf);
    }

    const context: WebContext = {
      ...req.context,
      ...(cleanScreenshotPath ? { cleanScreenshotPath } : {}),
    };

    const items: WebAnnotationItem[] = req.items.map((item, idx) => ({
      id: `item_${idx + 1}`,
      index: idx + 1,
      note: item.note,
      target: item.target,
      createdAt: now,
    }));

    return {
      id,
      version: 1,
      mode: 'web',
      status: 'open',
      createdAt: now,
      updatedAt: now,
      context,
      items,
      summary: this.makeSummaryText('web', items),
    };
  }

  private async buildImageBatch(
    id: string,
    now: string,
    req: SubmitImageBatchRequest,
  ): Promise<ImageAnnotationBatch> {
    const originalBuf = decodeBase64Image(req.originalImageBase64);
    const assetDir = this.batchAssetDir(id);
    const originalPath = path.join(assetDir, 'original.png');
    await atomicWriteFile(originalPath, originalBuf);

    const detectedDims = getBufferDimensions(originalBuf);
    const imageDims = detectedDims ?? {
      width: req.context.width,
      height: req.context.height,
    };

    const cropsDir = path.join(assetDir, 'crops');
    const items: ImageAnnotationItem[] = [];

    for (let i = 0; i < req.items.length; i += 1) {
      const input = req.items[i]!;
      const index = i + 1;
      const cropRect = computeContextualCropRect(input.target, imageDims);
      const cropPath = path.join(cropsDir, `item-${index}.png`);
      await cropCleanImage({
        sourcePath: originalPath,
        destPath: cropPath,
        rect: cropRect,
      });
      const target: ImageTarget = { ...input.target, cropPath };

      items.push({
        id: `item_${index}`,
        index,
        note: input.note,
        target,
        createdAt: now,
      });
    }

    const indexPath = path.join(assetDir, 'index.png');
    await renderIndexImage({
      sourcePath: originalPath,
      destPath: indexPath,
      items: items.map((it) => ({
        index: it.index,
        shape: it.target.shape,
        px: it.target.px,
        arrow: it.target.arrow,
      })),
    });

    const context: ImageContext = {
      ...req.context,
      originalImagePath: originalPath,
      indexImagePath: indexPath,
    };

    return {
      id,
      version: 1,
      mode: 'image',
      status: 'open',
      createdAt: now,
      updatedAt: now,
      context,
      items,
      summary: this.makeSummaryText('image', items),
    };
  }

  private makeSummaryText(mode: AnnotationMode, items: AnnotationItem[]): string {
    const first = sanitizeString(items[0]?.note ?? '', 80);
    const noun = items.length === 1 ? 'annotation' : 'annotations';
    return first ? `${items.length} ${mode} ${noun}: ${first}` : `${items.length} ${mode} ${noun}`;
  }

  async getBatch(id: string): Promise<AnnotationBatch | null> {
    if (!SAFE_ID_RE.test(id)) {
      return null;
    }
    return readJsonIfExists<AnnotationBatch>(this.batchJsonPath(id));
  }

  async listBatches(options: ListBatchesOptions = {}): Promise<BatchSummary[]> {
    const summaries = await this.readAllSummariesFromDisk();
    let result = summaries;
    if (options.status) {
      result = result.filter((s) => s.status === options.status);
    }
    if (options.mode) {
      result = result.filter((s) => s.mode === options.mode);
    }
    if (options.limit !== undefined && options.limit > 0) {
      result = result.slice(0, options.limit);
    }
    return result;
  }

  async getLatest(options: GetLatestOptions = {}): Promise<AnnotationBatch | null> {
    if (!options.mode && !options.onlyOpen) {
      const latest = await readJsonIfExists<AnnotationBatch>(this.latestPath);
      if (latest) {
        return latest;
      }
    }

    const summaries = await this.listBatches({
      mode: options.mode,
      status: options.onlyOpen ? 'open' : undefined,
    });
    for (const summary of summaries) {
      const batch = await this.getBatch(summary.id);
      if (batch) {
        return batch;
      }
    }
    return null;
  }

  resolveBatch(id?: string, resolvedBy?: string): Promise<AnnotationBatch | null> {
    return this.withWriteLock(async () => {
      const target = id ? await this.getBatch(id) : await this.getLatest({ onlyOpen: true });
      if (!target) {
        return null;
      }

      const now = new Date().toISOString();
      const resolveFields = {
        status: 'resolved' as const,
        updatedAt: now,
        resolvedAt: target.resolvedAt ?? now,
        ...(resolvedBy ? { resolvedBy: sanitizeString(resolvedBy, 120) } : {}),
      };
      const updated: AnnotationBatch =
        target.mode === 'web'
          ? { ...target, ...resolveFields }
          : { ...target, ...resolveFields };

      await atomicWriteFile(this.batchJsonPath(updated.id), `${JSON.stringify(updated, null, 2)}\n`);

      const summaries = await this.readAllSummariesFromDisk();
      const updatedSummary = buildBatchSummary(updated);
      const nextSummaries = summaries.some((s) => s.id === updated.id)
        ? summaries.map((s) => (s.id === updated.id ? updatedSummary : s))
        : [updatedSummary, ...summaries];
      await atomicWriteFile(this.indexPath, `${JSON.stringify(nextSummaries, null, 2)}\n`);

      const currentLatest = await readJsonIfExists<AnnotationBatch>(this.latestPath);
      if (currentLatest?.id === updated.id) {
        await atomicWriteFile(this.latestPath, `${JSON.stringify(updated, null, 2)}\n`);
      }

      return updated;
    });
  }

  stageImage(buffer: Buffer, label?: string): Promise<StagedImageInfo> {
    if (buffer.length === 0) {
      return Promise.reject(new BatchValidationError('Staged image buffer is empty'));
    }

    return this.withWriteLock(async () => {
      await this.ensureLayout();
      const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
      const stageId = `stg_${stamp}_${crypto.randomBytes(3).toString('hex')}`;
      const pngPath = path.join(this.stagingDir, `${stageId}.png`);
      const metaPath = path.join(this.stagingDir, `${stageId}.json`);
      const createdAt = new Date().toISOString();

      await atomicWriteFile(pngPath, buffer);

      let width = 0;
      let height = 0;
      const bufDims = getBufferDimensions(buffer);
      if (bufDims) {
        width = bufDims.width;
        height = bufDims.height;
      } else {
        try {
          const dims = await getImageDimensions(pngPath);
          width = dims.width;
          height = dims.height;
        } catch {
          // Leave 0x0 if format cannot be inspected without external tools
        }
      }

      const cleanLabel = label ? sanitizeString(label, 240) : undefined;
      const meta = {
        stageId,
        ...(cleanLabel ? { label: cleanLabel } : {}),
        width,
        height,
        createdAt,
      };
      await atomicWriteFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`);

      await this.pruneStagingDir();

      return {
        ...meta,
        filePath: pngPath,
      };
    });
  }

  private async pruneStagingDir(): Promise<void> {
    const entries = await fs.readdir(this.stagingDir);
    const metaFiles = entries.filter((name) => name.endsWith('.json'));
    if (metaFiles.length <= MAX_STAGED_IMAGES) {
      return;
    }

    const records: Array<{ id: string; createdAt: string }> = [];
    for (const file of metaFiles) {
      const id = file.slice(0, -5);
      const meta = await readJsonIfExists<{ createdAt?: string }>(path.join(this.stagingDir, file));
      records.push({
        id,
        createdAt: meta?.createdAt ?? '',
      });
    }
    records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    for (const old of records.slice(MAX_STAGED_IMAGES)) {
      if (!SAFE_ID_RE.test(old.id)) continue;
      await Promise.all([
        fs.rm(path.join(this.stagingDir, `${old.id}.json`), { force: true }),
        fs.rm(path.join(this.stagingDir, `${old.id}.png`), { force: true }),
      ]);
    }
  }

  async getStagedImage(stageId: string): Promise<StagedImageRecord | null> {
    if (!SAFE_ID_RE.test(stageId)) {
      return null;
    }
    const metaPath = path.join(this.stagingDir, `${stageId}.json`);
    const pngPath = path.join(this.stagingDir, `${stageId}.png`);
    const meta = await readJsonIfExists<{
      stageId: string;
      label?: string;
      width: number;
      height: number;
      createdAt: string;
    }>(metaPath);
    if (!meta) {
      return null;
    }
    try {
      const buffer = await fs.readFile(pngPath);
      return {
        stageId: meta.stageId,
        ...(meta.label ? { label: meta.label } : {}),
        width: meta.width,
        height: meta.height,
        createdAt: meta.createdAt,
        buffer,
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }
}
