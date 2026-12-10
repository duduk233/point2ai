export interface ViewportRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export const RESTRICTED_PAGE_GUIDANCE =
  '当前系统页面不支持脚本拾取，请切换到普通网页或使用「图像批注」';

export function isMacOs(platformOrUa?: string): boolean {
  const source =
    platformOrUa ??
    (typeof navigator !== 'undefined' ? `${navigator.platform || ''} ${navigator.userAgent || ''}` : '');
  return /mac|iphone|ipad|ipod/i.test(source);
}

export function getSubmitShortcutLabel(isMac: boolean): string {
  return isMac ? '⌘↵' : 'Ctrl+Enter';
}

export function formatShortcutForDisplay(shortcut: string | undefined, isMac: boolean): string {
  const trimmed = shortcut?.trim() ?? '';
  if (!trimmed) return '';
  if (!isMac) return trimmed;
  return trimmed.replace(/\bAlt\b/gi, 'Option');
}

export function isRestrictedPageUrl(url: string | undefined): boolean {
  if (!url) return false;
  const lower = url.trim().toLowerCase();
  if (!lower) return false;

  const restrictedSchemes = [
    'chrome://',
    'edge://',
    'about:',
    'devtools://',
    'view-source:',
    'chrome-extension://',
    'extension://',
    'moz-extension://',
  ];
  if (restrictedSchemes.some((scheme) => lower.startsWith(scheme))) {
    return true;
  }

  if (
    lower.includes('chromewebstore.google.com') ||
    lower.includes('chrome.google.com/webstore') ||
    lower.includes('microsoftedge.microsoft.com/addons')
  ) {
    return true;
  }

  // Built-in PDF viewer or direct .pdf URL
  const pathWithoutQuery = lower.split(/[?#]/)[0] ?? '';
  if (pathWithoutQuery.endsWith('.pdf')) {
    return true;
  }

  return false;
}

export function formatToggleError(rawError: string, tabUrl?: string): string {
  if (isRestrictedPageUrl(tabUrl)) {
    return RESTRICTED_PAGE_GUIDANCE;
  }
  if (
    /cannot access|extensions gallery|chrome:\/\/|edge:\/\/|about:|devtools:|cannot be scripted|missing host permission|chrome-extension:\/\/|pdf/i.test(
      rawError,
    )
  ) {
    return RESTRICTED_PAGE_GUIDANCE;
  }
  return rawError.trim() || '无法在当前标签页启动拾取器';
}

export function isRectOutsideViewport(
  rect: ViewportRectLike,
  viewportWidth: number,
  viewportHeight: number,
): boolean {
  if (rect.width <= 0 && rect.height <= 0) {
    return true;
  }
  return (
    rect.bottom < 0 ||
    rect.top > viewportHeight ||
    rect.right < 0 ||
    rect.left > viewportWidth
  );
}

export function resolvePinPosition(
  rect: Pick<ViewportRectLike, 'left' | 'top'>,
  viewportWidth: number,
  viewportHeight: number,
  placedPins: ReadonlyArray<Point2D>,
): Point2D {
  const minX = 16;
  const maxX = Math.max(minX, viewportWidth - 16);
  const minY = 16;
  const maxY = Math.max(minY, viewportHeight - 16);

  let pinX = Math.max(minX, Math.min(maxX, rect.left));
  let pinY = Math.max(minY, Math.min(maxY, rect.top));

  for (let attempt = 0; attempt < 24; attempt += 1) {
    const collides = placedPins.some(
      (p) => Math.abs(p.x - pinX) < 18 && Math.abs(p.y - pinY) < 18,
    );
    if (!collides) break;

    if (pinX + 18 <= maxX) {
      pinX += 18;
    } else if (pinY + 18 <= maxY) {
      pinY += 18;
    } else {
      break;
    }
  }

  return { x: pinX, y: pinY };
}

export function computeHoverPillPosition(
  rect: Pick<ViewportRectLike, 'left' | 'top' | 'bottom'>,
  pillWidth: number,
  pillHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  hudReserveHeight: number,
): { left: number; top: number } {
  const safeW = Math.max(40, pillWidth);
  const safeH = Math.max(20, pillHeight);
  const maxLeft = Math.max(8, viewportWidth - safeW - 8);
  const maxTop = Math.max(8, viewportHeight - hudReserveHeight - safeH);

  let top = rect.top >= safeH + 14 ? rect.top - safeH - 6 : rect.bottom + 6;
  if (top > maxTop && rect.top >= safeH + 8) {
    top = rect.top - safeH - 6;
  }

  return {
    left: Math.max(8, Math.min(maxLeft, rect.left)),
    top: Math.max(8, Math.min(maxTop, top)),
  };
}

function rectsOverlap(
  ax1: number,
  ay1: number,
  ax2: number,
  ay2: number,
  bx1: number,
  by1: number,
  bx2: number,
  by2: number,
): boolean {
  return ax1 < bx2 && ax2 > bx1 && ay1 < by2 && ay2 > by1;
}

export function computePopoverPosition(
  rect: Pick<ViewportRectLike, 'left' | 'top' | 'right'> & { bottom?: number },
  pinPos: Point2D,
  popWidth: number,
  popHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  hudReserveHeight: number,
): { left: number; top: number } {
  const margin = 12;
  const gap = 16;
  const maxLeft = Math.max(margin, viewportWidth - popWidth - margin);
  const maxTop = Math.max(margin, viewportHeight - hudReserveHeight - popHeight);
  const clampLeft = (x: number) => Math.max(margin, Math.min(maxLeft, x));
  const clampTop = (y: number) => Math.max(margin, Math.min(maxTop, y));

  const tryRight = (): { left: number; top: number } | null =>
    rect.right + gap + popWidth <= viewportWidth - margin
      ? { left: rect.right + gap, top: clampTop(rect.top) }
      : null;

  const tryLeft = (): { left: number; top: number } | null =>
    rect.left - gap - popWidth >= margin
      ? { left: rect.left - gap - popWidth, top: clampTop(rect.top) }
      : null;

  const tryBelow = (): { left: number; top: number } | null =>
    typeof rect.bottom === 'number' && rect.bottom + gap <= maxTop
      ? { left: clampLeft(rect.left), top: rect.bottom + gap }
      : null;

  const tryAbove = (): { left: number; top: number } | null =>
    rect.top - gap - popHeight >= margin
      ? { left: clampLeft(rect.left), top: rect.top - gap - popHeight }
      : null;

  const isWide = rect.right - rect.left > viewportWidth * 0.5 && typeof rect.bottom === 'number';
  const candidates = isWide
    ? [tryBelow, tryAbove, tryRight, tryLeft]
    : [tryRight, tryLeft, tryBelow, tryAbove];

  for (const candidate of candidates) {
    const pos = candidate();
    if (pos) {
      return pos;
    }
  }

  // Fallback when target spans almost the entire viewport: place away from the #N pin
  let left = clampLeft(viewportWidth - popWidth - margin);
  let top = clampTop(rect.top);

  const pinRadius = 18;
  const overlapsPin = () =>
    rectsOverlap(
      left,
      top,
      left + popWidth,
      top + popHeight,
      pinPos.x - pinRadius,
      pinPos.y - pinRadius,
      pinPos.x + pinRadius,
      pinPos.y + pinRadius,
    );

  if (overlapsPin()) {
    const belowPinTop = pinPos.y + 22;
    const rightOfPinLeft = pinPos.x + 22;
    const abovePinTop = pinPos.y - 22 - popHeight;

    if (belowPinTop <= maxTop) {
      top = belowPinTop;
    } else if (rightOfPinLeft <= maxLeft) {
      left = rightOfPinLeft;
    } else if (abovePinTop >= margin) {
      top = abovePinTop;
    }
  }

  return {
    left: clampLeft(left),
    top: clampTop(top),
  };
}
