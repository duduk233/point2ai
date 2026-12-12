import type { ImageAnnotationDraft } from './canvas.ts';

export type ImageDeliveryMode = 'annotated-image' | 'structured-text';

export interface AnnotatedImageResult {
  blob: Blob;
  width: number;
  height: number;
  fileName: string;
}

function clamp(v: number, min: number, max: number): number {
  return max < min ? min : Math.max(min, Math.min(max, v));
}

function buildFileName(sourceLabel?: string): string {
  const base = (sourceLabel || 'image')
    .trim()
    .replace(/\.[^./\\]+$/, '')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `annotated-${base || 'image'}.png`;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4,
): string[] {
  const lines: string[] = [];
  for (const para of text.trim().split(/\r?\n/)) {
    let cur = '';
    for (const ch of Array.from(para.trim())) {
      if (cur && ctx.measureText(cur + ch).width > maxWidth) {
        lines.push(cur);
        cur = ch;
        if (lines.length >= maxLines) break;
      } else {
        cur += ch;
      }
    }
    if (lines.length >= maxLines) break;
    if (cur) lines.push(cur);
  }
  return lines.slice(0, maxLines);
}

function drawOnCanvas(
  source: CanvasImageSource,
  w: number,
  h: number,
  items: readonly ImageAnnotationDraft[],
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布上下文');

  ctx.drawImage(source, 0, 0, w, h);

  const s = clamp(Math.max(w, h) / 960, 0.85, 2.2);
  const accent = '#d93025';
  const font = `600 ${Math.round(14 * s)}px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif`;
  const fontSize = Math.round(14 * s);
  const lineH = Math.round(fontSize * 1.35);
  const padX = Math.round(10 * s);
  const padY = Math.round(6 * s);
  const margin = Math.round(8 * s);
  const gap = Math.round(8 * s);
  const maxTextW = Math.max(120, Math.min(Math.round(320 * s), Math.round(w * 0.45)));

  const placed: Array<{ x: number; y: number; w: number; h: number }> = [];

  items.forEach((item, idx) => {
    const note = item.note.trim();
    if (!note) return;
    const tag = `#${idx + 1}`;

    ctx.save();
    // 1. Draw box or point marker
    if (item.shape === 'box') {
      const { x, y } = item.px;
      const bw = Math.max(4, item.px.w);
      const bh = Math.max(4, item.px.h);
      ctx.fillStyle = 'rgba(217, 48, 37, 0.08)';
      ctx.fillRect(x, y, bw, bh);
      ctx.lineWidth = Math.max(4, Math.round(4.5 * s));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.strokeRect(x, y, bw, bh);
      ctx.lineWidth = Math.max(2, Math.round(2.4 * s));
      ctx.strokeStyle = accent;
      ctx.strokeRect(x, y, bw, bh);
    } else {
      ctx.beginPath();
      ctx.arc(item.px.x, item.px.y, Math.round(10 * s), 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = Math.max(2, Math.round(2.4 * s));
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }

    // 2. Draw text callout bubble
    ctx.font = font;
    const lines = wrapText(ctx, `${tag} ${note}`, maxTextW);
    const boxW = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width)) + padX * 2);
    const boxH = Math.ceil(lines.length * lineH + padY * 2);

    const ax = item.px.x;
    const ay = item.shape === 'box' ? item.px.y : item.px.y - 12;
    const ah = item.shape === 'box' ? Math.max(4, item.px.h) : 24;

    let bx = Math.round(clamp(ax, margin, w - margin - boxW));
    let by = ay - boxH - gap >= margin ? ay - boxH - gap : ay + ah + gap;
    by = Math.round(clamp(by, margin, h - margin - boxH));

    // Simple downward nudge if overlapping a previously placed label
    for (const prev of placed) {
      const overlaps = bx < prev.x + prev.w && bx + boxW > prev.x && by < prev.y + prev.h && by + boxH > prev.y;
      if (overlaps) {
        by = Math.round(clamp(prev.y + prev.h + 4, margin, h - margin - boxH));
      }
    }
    placed.push({ x: bx, y: by, w: boxW, h: boxH });

    ctx.fillStyle = 'rgba(20, 22, 26, 0.92)';
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, Math.round(7 * s));
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, Math.round(1.5 * s));
    ctx.strokeStyle = accent;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    lines.forEach((line, i) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillText(line, bx + padX, by + padY + i * lineH + Math.round((lineH - fontSize) / 2));
    });
    ctx.restore();
  });

  return canvas;
}

export async function renderAnnotatedImageFromUrl(
  src: string,
  items: readonly ImageAnnotationDraft[],
  options?: { sourceLabel?: string; imgEl?: HTMLImageElement },
): Promise<AnnotatedImageResult> {
  const toResult = (canvas: HTMLCanvasElement): Promise<AnnotatedImageResult> =>
    new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('无法导出带标注 PNG 图片'));
          return;
        }
        resolve({
          blob,
          width: canvas.width,
          height: canvas.height,
          fileName: buildFileName(options?.sourceLabel),
        });
      }, 'image/png');
    });

  const imgEl = options?.imgEl;
  if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
    try {
      return await toResult(drawOnCanvas(imgEl, imgEl.naturalWidth, imgEl.naturalHeight, items));
    } catch {
      // Fallback for cross-origin tainted canvas
    }
  }

  const res = await fetch(src);
  if (!res.ok) throw new Error(`读取图片失败 (HTTP ${res.status})`);
  const bitmap = await createImageBitmap(await res.blob());
  try {
    return await toResult(drawOnCanvas(bitmap, bitmap.width, bitmap.height, items));
  } finally {
    bitmap.close();
  }
}
