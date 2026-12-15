import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { clampRect, type RectPx } from '@point2ai/protocol';
import { cropPngBuffer, isPngBuffer, parsePngHeader } from './png-crop.js';
import { renderIndexPngBuffer, type IndexMarkerItem } from './png-index.js';

const execFileAsync = promisify(execFile);

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface CropImageOptions {
  sourcePath: string;
  destPath: string;
  rect: RectPx;
}

async function getDimensionsViaSips(filePath: string): Promise<ImageDimensions> {
  const { stdout } = await execFileAsync('/usr/bin/sips', [
    '-g',
    'pixelWidth',
    '-g',
    'pixelHeight',
    filePath,
  ]);
  const widthMatch = stdout.match(/pixelWidth:\s*(\d+)/);
  const heightMatch = stdout.match(/pixelHeight:\s*(\d+)/);
  if (!widthMatch?.[1] || !heightMatch?.[1]) {
    throw new Error(`Unable to parse image dimensions from sips output for ${filePath}`);
  }
  return {
    width: Number.parseInt(widthMatch[1], 10),
    height: Number.parseInt(heightMatch[1], 10),
  };
}

export function getBufferDimensions(buf: Buffer): ImageDimensions | null {
  if (isPngBuffer(buf)) {
    const header = parsePngHeader(buf);
    return { width: header.width, height: header.height };
  }
  return null;
}

export async function getImageDimensions(filePath: string): Promise<ImageDimensions> {
  const handle = await fs.open(filePath, 'r');
  try {
    const headerBuf = Buffer.alloc(33);
    const { bytesRead } = await handle.read(headerBuf, 0, 33, 0);
    const slice = headerBuf.subarray(0, bytesRead);
    if (isPngBuffer(slice)) {
      const header = parsePngHeader(slice);
      return { width: header.width, height: header.height };
    }
  } finally {
    await handle.close();
  }

  if (process.platform === 'darwin') {
    return getDimensionsViaSips(filePath);
  }

  throw new Error(`Unsupported image format for dimension inspection: ${filePath}`);
}

export async function cropCleanImage(options: CropImageOptions): Promise<ImageDimensions> {
  const { sourcePath, destPath, rect } = options;
  await fs.mkdir(path.dirname(destPath), { recursive: true });

  const buf = await fs.readFile(sourcePath);
  if (isPngBuffer(buf)) {
    try {
      const cropped = cropPngBuffer(buf, rect);
      await fs.writeFile(destPath, cropped.buffer);
      return { width: cropped.width, height: cropped.height };
    } catch (pngErr) {
      if (process.platform !== 'darwin') {
        throw pngErr;
      }
      // Fallback to sips on macOS for non-8bit/indexed/interlaced PNGs
    }
  }

  if (process.platform === 'darwin') {
    const dims = await getImageDimensions(sourcePath);
    const clamped = clampRect(rect, dims.width, dims.height, 1);
    await execFileAsync('/usr/bin/sips', [
      '--cropOffset',
      String(clamped.y),
      String(clamped.x),
      '--cropToHeightWidth',
      String(clamped.h),
      String(clamped.w),
      sourcePath,
      '--out',
      destPath,
    ]);
    return { width: clamped.w, height: clamped.h };
  }

  throw new Error(`Cannot crop non-PNG image on platform ${process.platform}: ${sourcePath}`);
}

export interface RenderIndexImageOptions {
  sourcePath: string;
  destPath: string;
  items: readonly IndexMarkerItem[];
  maxDimension?: number;
}

export async function renderIndexImage(
  options: RenderIndexImageOptions,
): Promise<ImageDimensions> {
  const { sourcePath, destPath, items, maxDimension } = options;
  await fs.mkdir(path.dirname(destPath), { recursive: true });

  const buf = await fs.readFile(sourcePath);
  if (isPngBuffer(buf)) {
    try {
      const rendered = renderIndexPngBuffer(buf, items, { maxDimension });
      await fs.writeFile(destPath, rendered.buffer);
      return { width: rendered.width, height: rendered.height };
    } catch (pngErr) {
      if (process.platform !== 'darwin') {
        throw pngErr;
      }
    }
  }

  if (process.platform === 'darwin') {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-sips-norm-'));
    const normPath = path.join(tmpDir, 'normalized.png');
    try {
      await execFileAsync('/usr/bin/sips', ['-s', 'format', 'png', sourcePath, '--out', normPath]);
      const normBuf = await fs.readFile(normPath);
      const rendered = renderIndexPngBuffer(normBuf, items, { maxDimension });
      await fs.writeFile(destPath, rendered.buffer);
      return { width: rendered.width, height: rendered.height };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }

  throw new Error(
    `Cannot render index image for non-PNG source on platform ${process.platform}: ${sourcePath}`,
  );
}
