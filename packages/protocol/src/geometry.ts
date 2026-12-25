import { DEFAULT_LOCALE, type Locale } from './locale.js';
import type { ArrowPx, ImageShape, PointPx, RectPx } from './types.js';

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

export function rectFromArrow(arrow: ArrowPx): RectPx {
  const x = Math.round(Math.min(arrow.from.x, arrow.to.x));
  const y = Math.round(Math.min(arrow.from.y, arrow.to.y));
  const w = Math.max(1, Math.round(Math.abs(arrow.to.x - arrow.from.x)));
  const h = Math.max(1, Math.round(Math.abs(arrow.to.y - arrow.from.y)));
  return { x, y, w, h };
}

export function arrowFromDrag(
  start: Point2D,
  current: Point2D,
  bounds: Size2D,
  minLength = 8,
): ArrowPx | null {
  const from = clampPointToImage(start, bounds);
  const to = clampPointToImage(current, bounds);
  if (Math.hypot(to.x - from.x, to.y - from.y) < minLength) {
    return null;
  }
  return { from, to };
}

export function moveArrow(
  arrow: ArrowPx,
  deltaX: number,
  deltaY: number,
  bounds: Size2D,
): ArrowPx {
  const { width, height } = safeBounds(bounds);
  const minX = Math.min(arrow.from.x, arrow.to.x);
  const maxX = Math.max(arrow.from.x, arrow.to.x);
  const minY = Math.min(arrow.from.y, arrow.to.y);
  const maxY = Math.max(arrow.from.y, arrow.to.y);

  const clampedDx = clamp(Math.round(deltaX), -minX, width - 1 - maxX);
  const clampedDy = clamp(Math.round(deltaY), -minY, height - 1 - maxY);

  return {
    from: { x: Math.round(arrow.from.x + clampedDx), y: Math.round(arrow.from.y + clampedDy) },
    to: { x: Math.round(arrow.to.x + clampedDx), y: Math.round(arrow.to.y + clampedDy) },
  };
}

export function moveArrowEndpoint(
  arrow: ArrowPx,
  endpoint: 'from' | 'to',
  nextPt: Point2D,
  bounds: Size2D,
  minLength = 4,
): ArrowPx {
  const clamped = clampPointToImage(nextPt, bounds);
  const anchor = endpoint === 'from' ? arrow.to : arrow.from;
  if (Math.hypot(clamped.x - anchor.x, clamped.y - anchor.y) < minLength) {
    return {
      from: { ...arrow.from },
      to: { ...arrow.to },
    };
  }
  return endpoint === 'from'
    ? { from: clamped, to: { ...arrow.to } }
    : { from: { ...arrow.from }, to: clamped };
}

const DIRECTIONS: Record<Locale, { right: string; left: string; down: string; up: string; join: string; none: string }> = {
  zh: { right: '向右', left: '向左', down: '向下', up: '向上', join: '、', none: '原地' },
  en: { right: 'right', left: 'left', down: 'down', up: 'up', join: ', ', none: 'no movement' },
};

export function describeDisplacement(
  from: PointPx,
  to: PointPx,
  unit = 'px',
  locale: Locale = DEFAULT_LOCALE,
): string {
  const words = DIRECTIONS[locale];
  const dx = Math.round(to.x - from.x);
  const dy = Math.round(to.y - from.y);
  const parts: string[] = [];
  if (dx > 0) parts.push(`${words.right} ${dx} ${unit}`);
  else if (dx < 0) parts.push(`${words.left} ${Math.abs(dx)} ${unit}`);
  if (dy > 0) parts.push(`${words.down} ${dy} ${unit}`);
  else if (dy < 0) parts.push(`${words.up} ${Math.abs(dy)} ${unit}`);
  return parts.length > 0 ? parts.join(words.join) : words.none;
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

export interface ContextualCropOptions {
  /** Relative padding added on each side of a box target (default 0.15 = 15%). */
  boxPadRatio?: number;
  /** Maximum minimum-padding floor in pixels for box targets on full-sized images (default 24). */
  maxMinBoxPadPx?: number;
  /** Relative padding added around an arrow's start..end span (default 0.2 = 20%). */
  arrowPadRatio?: number;
  /** Maximum minimum-padding floor around arrow endpoints so the full source element is visible (default 64). */
  maxMinArrowPadPx?: number;
  /** Relative radius around a point target based on min(imageWidth, imageHeight) (default 0.08 = 8%). */
  pointRadiusRatio?: number;
  /** Minimum point crop radius in pixels (default 4). */
  minPointRadiusPx?: number;
  /** Maximum point crop radius in pixels (default 96). */
  maxPointRadiusPx?: number;
}

/**
 * Compute a clean contextual crop rectangle around an image target (`box`, `point`, or `arrow`),
 * expanding boxes by ~15% surrounding context, spanning arrows across `from..to` + surrounding margin,
 * and giving point targets a local neighborhood patch, strictly clamped inside `[0, imageWidth] × [0, imageHeight]`.
 */
export function computeContextualCropRect(
  target: { shape: ImageShape; px: RectPx; arrow?: ArrowPx },
  imageSize: Size2D,
  options: ContextualCropOptions = {},
): RectPx {
  const { width, height } = safeBounds(imageSize);
  const minDim = Math.min(width, height);

  if (target.shape === 'point') {
    const ratio = options.pointRadiusRatio ?? 0.08;
    const minR = options.minPointRadiusPx ?? 4;
    const maxR = options.maxPointRadiusPx ?? 96;
    const radius = clamp(
      Math.round(minDim * ratio),
      Math.min(minR, minDim),
      Math.max(minR, maxR),
    );
    const cx = clamp(Math.round(target.px.x), 0, width - 1);
    const cy = clamp(Math.round(target.px.y), 0, height - 1);
    const left = Math.max(0, cx - radius);
    const top = Math.max(0, cy - radius);
    const right = Math.min(width, cx + radius);
    const bottom = Math.min(height, cy + radius);
    return {
      x: left,
      y: top,
      w: Math.max(1, right - left),
      h: Math.max(1, bottom - top),
    };
  }

  if (target.shape === 'arrow') {
    const span = target.arrow ? rectFromArrow(target.arrow) : target.px;
    const ratio = options.arrowPadRatio ?? 0.2;
    const maxMinPad = options.maxMinArrowPadPx ?? 64;
    const minPad = Math.min(maxMinPad, Math.max(2, Math.round(minDim * 0.07)));
    const padX = Math.max(minPad, Math.round(span.w * ratio));
    const padY = Math.max(minPad, Math.round(span.h * ratio));

    const left = clamp(Math.round(span.x) - padX, 0, width - 1);
    const top = clamp(Math.round(span.y) - padY, 0, height - 1);
    const right = clamp(Math.round(span.x + span.w) + padX, left + 1, width);
    const bottom = clamp(Math.round(span.y + span.h) + padY, top + 1, height);
    return {
      x: left,
      y: top,
      w: right - left,
      h: bottom - top,
    };
  }

  const ratio = options.boxPadRatio ?? 0.15;
  const maxMinPad = options.maxMinBoxPadPx ?? 24;
  const minPad = Math.min(maxMinPad, Math.max(1, Math.round(minDim * 0.03)));
  const padX = Math.max(minPad, Math.round(target.px.w * ratio));
  const padY = Math.max(minPad, Math.round(target.px.h * ratio));

  const left = clamp(Math.round(target.px.x) - padX, 0, width - 1);
  const top = clamp(Math.round(target.px.y) - padY, 0, height - 1);
  const right = clamp(Math.round(target.px.x + target.px.w) + padX, left + 1, width);
  const bottom = clamp(Math.round(target.px.y + target.px.h) + padY, top + 1, height);

  return {
    x: left,
    y: top,
    w: right - left,
    h: bottom - top,
  };
}

/**
 * Distance between two boxes along the axis that separates them. Null when they overlap
 * or sit diagonally, where a single number would be misleading.
 */
export function measureGap(a: RectPx, b: RectPx): { axis: 'x' | 'y'; px: number } | null {
  const x = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
  const y = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
  if (x >= 0 && y < 0) return { axis: 'x', px: x };
  if (y >= 0 && x < 0) return { axis: 'y', px: y };
  return null;
}
