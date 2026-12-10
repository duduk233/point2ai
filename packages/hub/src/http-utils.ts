import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';

export const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;
export const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;
export const DEFAULT_MAX_JSON_BODY_BYTES = 30 * 1024 * 1024;

export class HttpBodyError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export function isConfinedPath(rootDir: string, candidate: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(candidate);
  return resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`);
}

export function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  options: { noStore?: boolean } = {},
): void {
  if (res.headersSent) return;
  const payload = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (options.noStore) {
    res.setHeader('Cache-Control', 'no-store');
  }
  res.end(payload);
}

export function sendPng(
  res: ServerResponse,
  buf: Buffer,
  options: { noStore?: boolean } = {},
): void {
  if (res.headersSent) return;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'image/png');
  if (options.noStore) {
    res.setHeader('Cache-Control', 'no-store');
  }
  res.end(buf);
}

export async function readJsonBody(
  req: IncomingMessage,
  options: { maxBytes?: number; allowEmpty?: boolean } = {},
): Promise<unknown> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_JSON_BODY_BYTES;
  const allowEmpty = options.allowEmpty ?? false;
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      const limitMb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
      throw new HttpBodyError(413, `Request body exceeds ${limitMb}MB limit`);
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    if (allowEmpty) return {};
    throw new HttpBodyError(400, 'Request body must not be empty');
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpBodyError(400, 'Invalid JSON body');
  }
}

export function safeDecodeParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export async function serveBatchAssetFile(
  res: ServerResponse,
  homeDir: string,
  rawId: string,
  rawFile: string,
  isCrop: boolean,
  options: { noStore?: boolean } = {},
): Promise<void> {
  const id = safeDecodeParam(rawId);
  const file = safeDecodeParam(rawFile);

  if (
    !id ||
    !file ||
    !SAFE_ID_RE.test(id) ||
    !SAFE_FILENAME_RE.test(file) ||
    file === '.' ||
    file === '..' ||
    file.includes('..')
  ) {
    sendJson(res, 400, { ok: false, error: 'Invalid batch asset identifier' }, options);
    return;
  }

  const batchAssetRoot = path.resolve(homeDir, 'assets', id);
  const target = isCrop
    ? path.resolve(batchAssetRoot, 'crops', file)
    : path.resolve(batchAssetRoot, file);

  if (!isConfinedPath(batchAssetRoot, target)) {
    sendJson(res, 400, { ok: false, error: 'Invalid batch asset path' }, options);
    return;
  }

  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) {
      sendJson(res, 404, { ok: false, error: 'Asset not found' }, options);
      return;
    }
    const data = await fs.readFile(target);
    sendPng(res, data, options);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      sendJson(res, 404, { ok: false, error: 'Asset not found' }, options);
      return;
    }
    throw err;
  }
}
