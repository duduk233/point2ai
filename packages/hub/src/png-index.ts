import type { ArrowPx, ImageShape, RectPx } from '@point2ai/protocol';
import { decodePngPixels, encodePng, type DecodedPng } from './png-crop.js';

export interface IndexMarkerItem {
  index: number;
  shape: ImageShape;
  px: RectPx;
  arrow?: ArrowPx;
}

export interface RenderIndexPngOptions {
  /** Maximum long-edge dimension of the generated index thumbnail (default 1280). */
  maxDimension?: number;
}

export interface RenderedIndexPng {
  buffer: Buffer;
  width: number;
  height: number;
  scale: number;
}

const ACCENT_R = 217;
const ACCENT_G = 48;
const ACCENT_B = 37;

/** 5×7 bitmap glyphs for digits 0–9. */
const DIGIT_GLYPHS_5X7: Record<string, readonly number[]> = {
  '0': [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  '1': [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  '2': [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
  '3': [0b01110, 0b10001, 0b00001, 0b00110, 0b00001, 0b10001, 0b01110],
  '4': [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
  '5': [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
  '6': [0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110],
  '7': [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
  '8': [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
  '9': [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100],
};

function clampInt(v: number, min: number, max: number): number {
  if (min > max) return min;
  return Math.max(min, Math.min(max, v));
}

function readSourceRgba(
  src: DecodedPng,
  x: number,
  y: number,
): [number, number, number, number] {
  const idx = (y * src.width + x) * src.channels;
  switch (src.colorType) {
    case 0: {
      const g = src.pixels[idx]!;
      return [g, g, g, 255];
    }
    case 2:
      return [src.pixels[idx]!, src.pixels[idx + 1]!, src.pixels[idx + 2]!, 255];
    case 4: {
      const g = src.pixels[idx]!;
      return [g, g, g, src.pixels[idx + 1]!];
    }
    case 6:
      return [
        src.pixels[idx]!,
        src.pixels[idx + 1]!,
        src.pixels[idx + 2]!,
        src.pixels[idx + 3]!,
      ];
  }
}

function resampleToRgba(
  src: DecodedPng,
  dstW: number,
  dstH: number,
): Uint8Array {
  const out = new Uint8Array(dstW * dstH * 4);

  if (dstW === src.width && dstH === src.height) {
    for (let y = 0; y < dstH; y += 1) {
      for (let x = 0; x < dstW; x += 1) {
        const [r, g, b, a] = readSourceRgba(src, x, y);
        const o = (y * dstW + x) * 4;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = a;
      }
    }
    return out;
  }

  const ratioX = src.width / dstW;
  const ratioY = src.height / dstH;

  for (let dy = 0; dy < dstH; dy += 1) {
    const sy0 = Math.floor(dy * ratioY);
    const sy1 = Math.min(src.height, Math.max(sy0 + 1, Math.ceil((dy + 1) * ratioY)));
    for (let dx = 0; dx < dstW; dx += 1) {
      const sx0 = Math.floor(dx * ratioX);
      const sx1 = Math.min(src.width, Math.max(sx0 + 1, Math.ceil((dx + 1) * ratioX)));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let count = 0;

      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          const [r, g, b, a] = readSourceRgba(src, sx, sy);
          sumR += r;
          sumG += g;
          sumB += b;
          sumA += a;
          count += 1;
        }
      }

      const o = (dy * dstW + dx) * 4;
      out[o] = Math.round(sumR / count);
      out[o + 1] = Math.round(sumG / count);
      out[o + 2] = Math.round(sumB / count);
      out[o + 3] = Math.round(sumA / count);
    }
  }

  return out;
}

function blendPixel(
  pixels: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
): void {
  if (x < 0 || y < 0 || x >= w || y >= h || alpha <= 0) return;
  const o = (y * w + x) * 4;
  if (alpha >= 1) {
    pixels[o] = r;
    pixels[o + 1] = g;
    pixels[o + 2] = b;
    pixels[o + 3] = 255;
    return;
  }
  const inv = 1 - alpha;
  pixels[o] = Math.round(pixels[o]! * inv + r * alpha);
  pixels[o + 1] = Math.round(pixels[o + 1]! * inv + g * alpha);
  pixels[o + 2] = Math.round(pixels[o + 2]! * inv + b * alpha);
  pixels[o + 3] = Math.max(pixels[o + 3]!, Math.round(255 * alpha));
}

function fillRect(
  pixels: Uint8Array,
  w: number,
  h: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
  alpha = 1,
): void {
  const x0 = Math.max(0, rx);
  const y0 = Math.max(0, ry);
  const x1 = Math.min(w, rx + rw);
  const y1 = Math.min(h, ry + rh);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      blendPixel(pixels, w, h, x, y, r, g, b, alpha);
    }
  }
}

function strokeRectBorder(
  pixels: Uint8Array,
  w: number,
  h: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  thickness: number,
  r: number,
  g: number,
  b: number,
  alpha = 1,
): void {
  if (thickness <= 0 || x2 <= x1 || y2 <= y1) return;
  const bw = x2 - x1;
  const bh = y2 - y1;
  // Top and bottom bands
  fillRect(pixels, w, h, x1, y1, bw, thickness, r, g, b, alpha);
  fillRect(pixels, w, h, x1, y2 - thickness, bw, thickness, r, g, b, alpha);
  // Left and right bands
  fillRect(pixels, w, h, x1, y1 + thickness, thickness, Math.max(0, bh - thickness * 2), r, g, b, alpha);
  fillRect(
    pixels,
    w,
    h,
    x2 - thickness,
    y1 + thickness,
    thickness,
    Math.max(0, bh - thickness * 2),
    r,
    g,
    b,
    alpha,
  );
}

function fillRoundedRect(
  pixels: Uint8Array,
  w: number,
  h: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  radius: number,
  r: number,
  g: number,
  b: number,
): void {
  const rad = Math.max(0, Math.min(radius, Math.floor(Math.min(rw, rh) / 2)));
  const x0 = Math.max(0, rx);
  const y0 = Math.max(0, ry);
  const x1 = Math.min(w, rx + rw);
  const y1 = Math.min(h, ry + rh);

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const lx = x - rx;
      const ly = y - ry;
      let cx = lx;
      let cy = ly;
      if (lx < rad) cx = rad;
      else if (lx >= rw - rad) cx = rw - rad - 1;
      if (ly < rad) cy = rad;
      else if (ly >= rh - rad) cy = rh - rad - 1;

      const dx = lx - cx;
      const dy = ly - cy;
      if (dx * dx + dy * dy <= rad * rad + 0.5) {
        blendPixel(pixels, w, h, x, y, r, g, b, 1);
      }
    }
  }
}

function drawRing(
  pixels: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  r: number,
  g: number,
  b: number,
): void {
  const rOutSq = (outerR + 0.35) * (outerR + 0.35);
  const rInSq = Math.max(0, innerR - 0.35) * Math.max(0, innerR - 0.35);
  const minX = Math.max(0, Math.floor(cx - outerR - 1));
  const maxX = Math.min(w - 1, Math.ceil(cx + outerR + 1));
  const minY = Math.max(0, Math.floor(cy - outerR - 1));
  const maxY = Math.min(h - 1, Math.ceil(cy + outerR + 1));

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const distSq = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (distSq >= rInSq && distSq <= rOutSq) {
        blendPixel(pixels, w, h, x, y, r, g, b, 1);
      }
    }
  }
}

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function distToTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): number {
  const edgeDist = Math.min(
    distToSegment(px, py, ax, ay, bx, by),
    distToSegment(px, py, bx, by, cx, cy),
    distToSegment(px, py, cx, cy, ax, ay),
  );
  return pointInTriangle(px, py, ax, ay, bx, by, cx, cy) ? -edgeDist : edgeDist;
}

function drawArrowSdf(
  pixels: Uint8Array,
  w: number,
  h: number,
  fx: number,
  fy: number,
  tx: number,
  ty: number,
  strokeScale: number,
  isTinyCanvas: boolean,
): void {
  const vx = tx - fx;
  const vy = ty - fy;
  const len = Math.hypot(vx, vy);
  if (len < 1.5) {
    fillRect(pixels, w, h, Math.round(fx) - 1, Math.round(fy) - 1, 3, 3, ACCENT_R, ACCENT_G, ACCENT_B, 1);
    return;
  }

  const ux = vx / len;
  const uy = vy / len;
  const nx = -uy;
  const ny = ux;

  const headLen = Math.min(len * 0.55, isTinyCanvas ? 5 : 13 * strokeScale);
  const headHalfW = isTinyCanvas ? 2.8 : 6.5 * strokeScale;
  const shaftR = isTinyCanvas ? 0.75 : 1.6 * strokeScale;
  const tailR = isTinyCanvas ? 1.4 : 3.4 * strokeScale;
  const halo = isTinyCanvas ? 0.6 : 1.35 * strokeScale;

  const bx = tx - ux * headLen;
  const by = ty - uy * headLen;
  const lx = bx + nx * headHalfW;
  const ly = by + ny * headHalfW;
  const rx = bx - nx * headHalfW;
  const ry = by - ny * headHalfW;

  const pad = Math.ceil(Math.max(tailR, headHalfW) + halo + 2);
  const minX = Math.max(0, Math.floor(Math.min(fx, tx, lx, rx) - pad));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(fx, tx, lx, rx) + pad));
  const minY = Math.max(0, Math.floor(Math.min(fy, ty, ly, ry) - pad));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(fy, ty, ly, ry) + pad));

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dOrigin = Math.hypot(x - fx, y - fy) - tailR;
      const dShaft = distToSegment(x, y, fx, fy, bx, by) - shaftR;
      const dHead = distToTriangle(x, y, tx, ty, lx, ly, rx, ry);
      const d = Math.min(dOrigin, dShaft, dHead);

      if (d <= halo + 0.5) {
        const haloAlpha = Math.max(0, Math.min(1, halo + 0.5 - d));
        blendPixel(pixels, w, h, x, y, 255, 255, 255, haloAlpha * 0.96);
      }
      if (d <= 0.5) {
        const fgAlpha = Math.max(0, Math.min(1, 0.5 - d));
        blendPixel(pixels, w, h, x, y, ACCENT_R, ACCENT_G, ACCENT_B, fgAlpha);
      }
    }
  }
}

function drawDigits(
  pixels: Uint8Array,
  w: number,
  h: number,
  text: string,
  startX: number,
  startY: number,
  fontScale: number,
): void {
  const charGap = fontScale;
  let cursorX = startX;

  for (const ch of text) {
    const glyph = DIGIT_GLYPHS_5X7[ch];
    if (!glyph) continue;
    for (let row = 0; row < 7; row += 1) {
      const bits = glyph[row]!;
      for (let col = 0; col < 5; col += 1) {
        if ((bits & (1 << (4 - col))) !== 0) {
          fillRect(
            pixels,
            w,
            h,
            cursorX + col * fontScale,
            startY + row * fontScale,
            fontScale,
            fontScale,
            255,
            255,
            255,
            1,
          );
        }
      }
    }
    cursorX += 5 * fontScale + charGap;
  }
}

function rectsOverlap(a: RectPx, b: RectPx): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function chooseBadgePosition(
  anchor: { x1: number; y1: number; x2: number; y2: number },
  badgeW: number,
  badgeH: number,
  canvasW: number,
  canvasH: number,
  gap: number,
  placed: readonly RectPx[],
): { x: number; y: number } {
  const margin = Math.min(2, Math.floor(Math.min(canvasW, canvasH) / 8));
  const maxX = Math.max(margin, canvasW - badgeW - margin);
  const maxY = Math.max(margin, canvasH - badgeH - margin);

  const candidates: Array<{ x: number; y: number }> = [
    // 1. Above-left of target
    { x: anchor.x1, y: anchor.y1 - badgeH - gap },
    // 2. Below-left of target
    { x: anchor.x1, y: anchor.y2 + gap },
    // 3. Left-top of target
    { x: anchor.x1 - badgeW - gap, y: anchor.y1 },
    // 4. Right-top of target
    { x: anchor.x2 + gap, y: anchor.y1 },
    // 5. Fallback inside top-left corner
    { x: anchor.x1 + margin, y: anchor.y1 + margin },
  ];

  const fitsInCanvas = (pt: { x: number; y: number }) =>
    pt.x >= margin &&
    pt.y >= margin &&
    pt.x + badgeW <= canvasW - margin &&
    pt.y + badgeH <= canvasH - margin;

  for (const cand of candidates) {
    if (!fitsInCanvas(cand)) continue;
    const rect: RectPx = { x: cand.x, y: cand.y, w: badgeW, h: badgeH };
    if (!placed.some((p) => rectsOverlap(rect, p))) {
      return cand;
    }
  }

  // Clamp best candidate and nudge downward/rightward if colliding with an earlier badge
  let bx = clampInt(candidates[0]!.x, margin, maxX);
  let by = clampInt(
    anchor.y1 - badgeH - gap >= margin ? anchor.y1 - badgeH - gap : anchor.y2 + gap,
    margin,
    maxY,
  );

  for (const prev of placed) {
    if (rectsOverlap({ x: bx, y: by, w: badgeW, h: badgeH }, prev)) {
      if (prev.x + prev.w + gap + badgeW <= canvasW - margin) {
        bx = prev.x + prev.w + gap;
      } else {
        by = clampInt(prev.y + prev.h + gap, margin, maxY);
      }
    }
  }

  return { x: bx, y: by };
}

/**
 * Render an independent Set-of-Mark index overview PNG (`index.png`) with crisp numbered
 * bounding boxes / point rings (`1`, `2`, ...) while keeping `original.png` 100% untouched.
 */
export function renderIndexPngBuffer(
  buf: Buffer,
  items: readonly IndexMarkerItem[],
  options: RenderIndexPngOptions = {},
): RenderedIndexPng {
  const decoded = decodePngPixels(buf);
  const maxDimension = Math.max(64, Math.round(options.maxDimension ?? 1280));
  const srcMax = Math.max(decoded.width, decoded.height);
  const scale = srcMax > maxDimension ? maxDimension / srcMax : 1;
  const dstW = Math.max(1, Math.round(decoded.width * scale));
  const dstH = Math.max(1, Math.round(decoded.height * scale));

  const pixels = resampleToRgba(decoded, dstW, dstH);

  const minSide = Math.min(dstW, dstH);
  const maxSide = Math.max(dstW, dstH);
  const isTinyCanvas = minSide < 48;
  const strokeScale = maxSide >= 960 ? 2 : 1;

  // Pass 1: Draw all box borders and point rings first so badges always sit cleanly on top
  const anchors: Array<{ item: IndexMarkerItem; x1: number; y1: number; x2: number; y2: number }> =
    [];

  for (const item of items) {
    if (item.shape === 'box') {
      const x1 = clampInt(Math.round(item.px.x * scale), 0, dstW - 1);
      const y1 = clampInt(Math.round(item.px.y * scale), 0, dstH - 1);
      const x2 = clampInt(Math.max(x1 + 1, Math.round((item.px.x + item.px.w) * scale)), 1, dstW);
      const y2 = clampInt(Math.max(y1 + 1, Math.round((item.px.y + item.px.h) * scale)), 1, dstH);

      if (!isTinyCanvas && x2 - x1 >= 24 && y2 - y1 >= 24) {
        fillRect(pixels, dstW, dstH, x1, y1, x2 - x1, y2 - y1, ACCENT_R, ACCENT_G, ACCENT_B, 0.06);
      }

      const redThick = isTinyCanvas ? 1 : 2 * strokeScale;
      const haloThick = isTinyCanvas ? 0 : strokeScale;
      const totalOutset = redThick + haloThick;

      // Outset border around [x1, y1, x2, y2] so small targets inside the box are not covered
      const ox1 = Math.max(0, x1 - totalOutset);
      const oy1 = Math.max(0, y1 - totalOutset);
      const ox2 = Math.min(dstW, x2 + totalOutset);
      const oy2 = Math.min(dstH, y2 + totalOutset);

      if (haloThick > 0) {
        strokeRectBorder(pixels, dstW, dstH, ox1, oy1, ox2, oy2, totalOutset, 255, 255, 255, 0.95);
      }
      const rx1 = Math.max(0, x1 - redThick);
      const ry1 = Math.max(0, y1 - redThick);
      const rx2 = Math.min(dstW, x2 + redThick);
      const ry2 = Math.min(dstH, y2 + redThick);
      strokeRectBorder(
        pixels,
        dstW,
        dstH,
        rx1,
        ry1,
        rx2,
        ry2,
        redThick,
        ACCENT_R,
        ACCENT_G,
        ACCENT_B,
        1,
      );

      anchors.push({ item, x1: ox1, y1: oy1, x2: ox2, y2: oy2 });
    } else if (item.shape === 'arrow') {
      const rawFrom = item.arrow?.from ?? { x: item.px.x, y: item.px.y };
      const rawTo = item.arrow?.to ?? { x: item.px.x + item.px.w, y: item.px.y + item.px.h };
      const fx = clampInt(Math.round(rawFrom.x * scale), 0, dstW - 1);
      const fy = clampInt(Math.round(rawFrom.y * scale), 0, dstH - 1);
      const tx = clampInt(Math.round(rawTo.x * scale), 0, dstW - 1);
      const ty = clampInt(Math.round(rawTo.y * scale), 0, dstH - 1);

      drawArrowSdf(pixels, dstW, dstH, fx, fy, tx, ty, strokeScale, isTinyCanvas);

      const pad = isTinyCanvas ? 2 : 5 * strokeScale;
      anchors.push({
        item,
        x1: Math.max(0, fx - pad),
        y1: Math.max(0, fy - pad),
        x2: Math.min(dstW, fx + pad + 1),
        y2: Math.min(dstH, fy + pad + 1),
      });
    } else {
      const cx = clampInt(Math.round(item.px.x * scale), 0, dstW - 1);
      const cy = clampInt(Math.round(item.px.y * scale), 0, dstH - 1);

      if (isTinyCanvas) {
        fillRect(pixels, dstW, dstH, cx - 1, cy - 1, 3, 3, 255, 255, 255, 1);
        blendPixel(pixels, dstW, dstH, cx, cy, ACCENT_R, ACCENT_G, ACCENT_B, 1);
        anchors.push({
          item,
          x1: Math.max(0, cx - 1),
          y1: Math.max(0, cy - 1),
          x2: Math.min(dstW, cx + 2),
          y2: Math.min(dstH, cy + 2),
        });
      } else {
        const innerR = 4 * strokeScale;
        const outerR = 7 * strokeScale;
        const haloR = outerR + strokeScale;
        drawRing(pixels, dstW, dstH, cx, cy, Math.max(0, innerR - strokeScale), haloR, 255, 255, 255);
        drawRing(pixels, dstW, dstH, cx, cy, innerR, outerR, ACCENT_R, ACCENT_G, ACCENT_B);
        drawRing(pixels, dstW, dstH, cx, cy, 0, strokeScale, ACCENT_R, ACCENT_G, ACCENT_B);
        anchors.push({
          item,
          x1: Math.max(0, cx - haloR),
          y1: Math.max(0, cy - haloR),
          x2: Math.min(dstW, cx + haloR + 1),
          y2: Math.min(dstH, cy + haloR + 1),
        });
      }
    }
  }

  // Pass 2: Draw numbered badges when canvas has room for legible 5x7 glyphs
  if (minSide >= 20) {
    const fontScale = minSide < 48 ? 1 : maxSide >= 640 ? 3 : 2;
    const border = minSide < 48 ? 1 : strokeScale;
    const padX = minSide < 48 ? 2 : 3 * strokeScale;
    const padY = minSide < 48 ? 1 : 2 * strokeScale;
    const gap = minSide < 48 ? 1 : 2 * strokeScale;
    const placedBadges: RectPx[] = [];

    for (const anchor of anchors) {
      const label = String(Math.max(1, Math.round(anchor.item.index))).replace(/[^0-9]/g, '') || '1';
      const textW = label.length * 5 * fontScale + Math.max(0, label.length - 1) * fontScale;
      const textH = 7 * fontScale;
      const innerW = Math.max(textW + padX * 2, textH + padY * 2);
      const innerH = textH + padY * 2;
      const badgeW = innerW + border * 2;
      const badgeH = innerH + border * 2;

      if (badgeW > dstW || badgeH > dstH) continue;

      const pos = chooseBadgePosition(anchor, badgeW, badgeH, dstW, dstH, gap, placedBadges);
      placedBadges.push({ x: pos.x, y: pos.y, w: badgeW, h: badgeH });

      const radius = Math.max(2, Math.round(badgeH * 0.28));
      fillRoundedRect(pixels, dstW, dstH, pos.x, pos.y, badgeW, badgeH, radius, 255, 255, 255);
      fillRoundedRect(
        pixels,
        dstW,
        dstH,
        pos.x + border,
        pos.y + border,
        innerW,
        innerH,
        Math.max(1, radius - border),
        ACCENT_R,
        ACCENT_G,
        ACCENT_B,
      );

      const textX = pos.x + Math.floor((badgeW - textW) / 2);
      const textY = pos.y + Math.floor((badgeH - textH) / 2);
      drawDigits(pixels, dstW, dstH, label, textX, textY, fontScale);
    }
  }

  return {
    buffer: encodePng(dstW, dstH, 6, pixels),
    width: dstW,
    height: dstH,
    scale,
  };
}
