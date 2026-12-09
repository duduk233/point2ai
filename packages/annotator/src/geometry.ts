import type { RectPx } from '@point2ai/protocol';

export interface Point2D {
  x: number;
  y: number;
}

export interface Size2D {
  width: number;
  height: number;
}

export interface ViewportTransform {
  panX: number;
  panY: number;
  scale: number;
}

export type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se';

export function clamp(value: number, min: number, max: number): number {
  if (min > max) return min;
  return Math.max(min, Math.min(max, value));
}

function safeBounds(bounds: Size2D): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round(bounds.width)),
    height: Math.max(1, Math.round(bounds.height)),
  };
}

export function screenToImage(screenPt: Point2D, transform: ViewportTransform): Point2D {
  const scale = transform.scale > 0 ? transform.scale : 1;
  return {
    x: (screenPt.x - transform.panX) / scale,
    y: (screenPt.y - transform.panY) / scale,
  };
}

export function imageToScreen(imagePt: Point2D, transform: ViewportTransform): Point2D {
  const scale = transform.scale > 0 ? transform.scale : 1;
  return {
    x: transform.panX + imagePt.x * scale,
    y: transform.panY + imagePt.y * scale,
  };
}

export function clampPointToImage(pt: Point2D, bounds: Size2D): Point2D {
  const { width, height } = safeBounds(bounds);
  return {
    x: clamp(Math.round(pt.x), 0, width - 1),
    y: clamp(Math.round(pt.y), 0, height - 1),
  };
}

export function clampBoxToImage(rect: RectPx, bounds: Size2D, minSize = 4): RectPx {
  const { width, height } = safeBounds(bounds);
  const effMinW = Math.max(1, Math.min(minSize, width));
  const effMinH = Math.max(1, Math.min(minSize, height));

  const x = clamp(Math.round(rect.x), 0, width - effMinW);
  const y = clamp(Math.round(rect.y), 0, height - effMinH);
  const w = clamp(Math.round(rect.w), effMinW, width - x);
  const h = clamp(Math.round(rect.h), effMinH, height - y);
  return { x, y, w, h };
}

export function rectFromDrag(
  start: Point2D,
  current: Point2D,
  bounds: Size2D,
  minSize = 4,
): RectPx | null {
  const { width, height } = safeBounds(bounds);
  const x1 = clamp(Math.round(Math.min(start.x, current.x)), 0, width);
  const y1 = clamp(Math.round(Math.min(start.y, current.y)), 0, height);
  const x2 = clamp(Math.round(Math.max(start.x, current.x)), 0, width);
  const y2 = clamp(Math.round(Math.max(start.y, current.y)), 0, height);

  const w = x2 - x1;
  const h = y2 - y1;
  if (w < minSize || h < minSize) {
    return null;
  }
  return { x: x1, y: y1, w, h };
}

export function moveRect(rect: RectPx, deltaX: number, deltaY: number, bounds: Size2D): RectPx {
  const { width, height } = safeBounds(bounds);
  const w = clamp(Math.round(rect.w), 1, width);
  const h = clamp(Math.round(rect.h), 1, height);
  const x = clamp(Math.round(rect.x + deltaX), 0, width - w);
  const y = clamp(Math.round(rect.y + deltaY), 0, height - h);
  return { x, y, w, h };
}

export function movePoint(pt: Point2D, deltaX: number, deltaY: number, bounds: Size2D): Point2D {
  return clampPointToImage({ x: pt.x + deltaX, y: pt.y + deltaY }, bounds);
}

export function resizeRect(
  rect: RectPx,
  handle: ResizeHandle,
  deltaX: number,
  deltaY: number,
  bounds: Size2D,
  minSize = 4,
): RectPx {
  const { width, height } = safeBounds(bounds);
  const base = clampBoxToImage(rect, { width, height }, minSize);
  const effMinW = Math.max(1, Math.min(minSize, width));
  const effMinH = Math.max(1, Math.min(minSize, height));

  let left = base.x;
  let top = base.y;
  let right = base.x + base.w;
  let bottom = base.y + base.h;

  const movesLeft = handle === 'nw' || handle === 'sw';
  const movesTop = handle === 'nw' || handle === 'ne';

  if (movesLeft) {
    left = clamp(Math.round(base.x + deltaX), 0, right - effMinW);
  } else {
    right = clamp(Math.round(base.x + base.w + deltaX), left + effMinW, width);
  }

  if (movesTop) {
    top = clamp(Math.round(base.y + deltaY), 0, bottom - effMinH);
  } else {
    bottom = clamp(Math.round(base.y + base.h + deltaY), top + effMinH, height);
  }

  return {
    x: left,
    y: top,
    w: right - left,
    h: bottom - top,
  };
}

export function fitImageToViewport(
  imageSize: Size2D,
  viewportSize: Size2D,
  padding = 32,
): ViewportTransform {
  const { width: imgW, height: imgH } = safeBounds(imageSize);
  const vpW = Math.max(1, viewportSize.width);
  const vpH = Math.max(1, viewportSize.height);
  const availW = Math.max(1, vpW - padding * 2);
  const availH = Math.max(1, vpH - padding * 2);

  const rawScale = Math.min(availW / imgW, availH / imgH);
  const scale = clamp(Math.min(1, rawScale), 0.05, 8);
  const panX = (vpW - imgW * scale) / 2;
  const panY = (vpH - imgH * scale) / 2;

  return { panX, panY, scale };
}

export interface PopoverLayoutInput {
  anchorRect: { left: number; top: number; width: number; height: number };
  popoverSize: Size2D;
  viewportSize: Size2D;
  margin?: number;
  gap?: number;
  rightObstruction?: number;
}

export function computePopoverPosition(input: PopoverLayoutInput): Point2D {
  const margin = input.margin ?? 12;
  const gap = input.gap ?? 14;
  const rightObstruction = Math.max(0, input.rightObstruction ?? 0);
  const { anchorRect, popoverSize, viewportSize } = input;

  const rightLimit = viewportSize.width - margin - rightObstruction;
  const maxLeft = Math.max(margin, rightLimit - popoverSize.width);
  const maxTop = Math.max(margin, viewportSize.height - margin - popoverSize.height);

  let left = anchorRect.left + anchorRect.width + gap;
  let top = anchorRect.top;

  if (left + popoverSize.width > rightLimit) {
    const leftCandidate = anchorRect.left - popoverSize.width - gap;
    if (leftCandidate >= margin) {
      left = leftCandidate;
    } else {
      left = anchorRect.left;
      const belowTop = anchorRect.top + anchorRect.height + gap;
      top =
        belowTop + popoverSize.height <= viewportSize.height - margin
          ? belowTop
          : anchorRect.top - popoverSize.height - gap;
    }
  }

  return {
    x: clamp(left, margin, maxLeft),
    y: clamp(top, margin, maxTop),
  };
}

export function isMacPlatform(platform = '', userAgent = ''): boolean {
  const combined = `${platform} ${userAgent}`;
  return /mac|iphone|ipad|ipod/i.test(combined);
}

export function zoomAroundPoint(
  transform: ViewportTransform,
  nextScale: number,
  anchorScreen: Point2D,
  minScale = 0.1,
  maxScale = 8,
): ViewportTransform {
  const clampedScale = clamp(nextScale, minScale, maxScale);
  const imagePt = screenToImage(anchorScreen, transform);
  return {
    panX: anchorScreen.x - imagePt.x * clampedScale,
    panY: anchorScreen.y - imagePt.y * clampedScale,
    scale: clampedScale,
  };
}
