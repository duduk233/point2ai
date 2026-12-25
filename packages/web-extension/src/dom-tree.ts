import type { ViewportRectLike } from './utils.js';

/**
 * Same-origin iframes and shadow roots are separate trees with their own coordinate space
 * or selector scope. These helpers let the picker treat the page as one composed tree.
 */

const PICKER_HOST_ID = 'point2ai-shadow-host';
const AI_OVERLAY_HOST_ID = 'point2ai-ai-overlay-host';
const POINT2AI_HOST_SELECTOR = `#${PICKER_HOST_ID}, #${AI_OVERLAY_HOST_ID}`;

export function isPoint2AiElement(el: Element): boolean {
  return Boolean(el.closest?.(POINT2AI_HOST_SELECTOR));
}

export function getShadowRoot(el: Element): ShadowRoot | null {
  if (el.shadowRoot) return el.shadowRoot;
  // Closed author roots are readable from a content script; UA roots (inputs, video) are not.
  try {
    return chrome.dom.openOrClosedShadowRoot(el as HTMLElement);
  } catch {
    return null;
  }
}

export function getShadowHost(el: Element): Element | null {
  const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
  return (root as ShadowRoot | null)?.host ?? null;
}

/** Parent element, stepping out of a shadow root into its host. */
export function getComposedParent(el: Element): Element | null {
  return el.parentElement ?? getShadowHost(el);
}

export function isFrameElement(el: Element): el is HTMLIFrameElement {
  return el.tagName === 'IFRAME' || el.tagName === 'FRAME';
}

/** Null for cross-origin and sandboxed frames, whose content is out of reach. */
export function getFrameDocument(el: Element): Document | null {
  if (!isFrameElement(el)) return null;
  try {
    return el.contentDocument;
  } catch {
    return null;
  }
}

/** The <iframe> hosting this element's document, or null for the page itself. */
export function getHostFrame(el: Element): Element | null {
  const view = el.ownerDocument?.defaultView;
  if (!view || view === window) return null;
  try {
    return view.frameElement;
  } catch {
    return null;
  }
}

interface FrameTransform {
  left: number;
  top: number;
  scaleX: number;
  scaleY: number;
}

/** Maps a frame's inner viewport onto its embedding document's viewport. */
function getFrameTransform(frame: Element): FrameTransform {
  const el = frame as HTMLElement;
  const rect = el.getBoundingClientRect();
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  const scaleX = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1;
  const scaleY = el.offsetHeight > 0 ? rect.height / el.offsetHeight : 1;
  return {
    left: rect.left + (el.clientLeft + (parseFloat(style?.paddingLeft ?? '') || 0)) * scaleX,
    top: rect.top + (el.clientTop + (parseFloat(style?.paddingTop ?? '') || 0)) * scaleY,
    scaleX,
    scaleY,
  };
}

/** getBoundingClientRect in the coordinates of the page viewport, however deep the element is. */
export function getViewportRect(el: Element): ViewportRectLike {
  const own = el.getBoundingClientRect();
  let { left, top, width, height } = own;
  for (let frame = getHostFrame(el); frame; frame = getHostFrame(frame)) {
    const t = getFrameTransform(frame);
    left = t.left + left * t.scaleX;
    top = t.top + top * t.scaleY;
    width *= t.scaleX;
    height *= t.scaleY;
  }
  return { left, top, width, height, right: left + width, bottom: top + height };
}

export function toFramePoint(frame: Element, x: number, y: number): { x: number; y: number } {
  const t = getFrameTransform(frame);
  return { x: (x - t.left) / t.scaleX, y: (y - t.top) / t.scaleY };
}

/** Deepest pickable element under a point, descending through shadow roots and frames. */
export function pickElementAt(root: Document | ShadowRoot, x: number, y: number): Element | null {
  const hit = root
    .elementsFromPoint(x, y)
    .find(
      (el) =>
        el.tagName !== 'HTML' &&
        !isPoint2AiElement(el) &&
        // ShadowRoot.elementsFromPoint also reports elements of the outer tree.
        (root.nodeType === Node.DOCUMENT_NODE || el.getRootNode() === root),
    );
  if (!hit) return null;

  const shadow = getShadowRoot(hit);
  if (shadow) {
    const inner = pickElementAt(shadow, x, y);
    if (inner) return inner;
  }

  const frameDoc = getFrameDocument(hit);
  if (frameDoc) {
    const point = toFramePoint(hit, x, y);
    return pickElementAt(frameDoc, point.x, point.y) ?? hit;
  }
  return hit;
}

/**
 * Pre-order walk that enters shadow roots but stays within one document. Runs on every step
 * of a drag, so closed roots, whose lookup is slow, are only sought on custom elements.
 */
export function* walkComposedTree(root: Element): Generator<Element> {
  const stack: Array<Element | null> = [root.firstElementChild];
  while (stack.length > 0) {
    const el = stack.pop();
    if (!el) continue;
    stack.push(el.nextElementSibling);
    if (el.id === PICKER_HOST_ID || el.id === AI_OVERLAY_HOST_ID) continue;
    yield el;
    stack.push(el.firstElementChild);
    const shadow = el.shadowRoot ?? (el.tagName.includes('-') ? getShadowRoot(el) : null);
    if (shadow) stack.push(shadow.firstElementChild);
  }
}

/** Closest element containing all the given ones; for a single element, its parent. */
export function findCommonContainer(elements: readonly Element[]): Element | null {
  const [first, ...rest] = elements;
  if (!first || rest.some((el) => el.ownerDocument !== first.ownerDocument)) return null;

  const otherChains = rest.map((el) => {
    const chain = new Set<Element>();
    for (let p = getComposedParent(el); p; p = getComposedParent(p)) chain.add(p);
    return chain;
  });
  for (let p = getComposedParent(first); p && p.tagName !== 'HTML'; p = getComposedParent(p)) {
    const candidate = p;
    if (otherChains.every((chain) => chain.has(candidate))) return candidate;
  }
  return null;
}

/** Nearest ancestor a wheel gesture would scroll, within the element's own document. */
export function findScrollable(el: Element, deltaX: number, deltaY: number): Element | null {
  const doc = el.ownerDocument;
  const canMove = (node: Element): boolean =>
    (deltaY > 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 1) ||
    (deltaY < 0 && node.scrollTop > 0) ||
    (deltaX > 0 && node.scrollLeft + node.clientWidth < node.scrollWidth - 1) ||
    (deltaX < 0 && node.scrollLeft > 0);

  for (let node: Element | null = el; node; node = getComposedParent(node)) {
    if (node === doc.body || node === doc.documentElement) break;
    const overflow = doc.defaultView?.getComputedStyle(node);
    if (
      overflow &&
      /auto|scroll/.test(`${overflow.overflowX} ${overflow.overflowY}`) &&
      canMove(node)
    ) {
      return node;
    }
  }
  const page = doc.scrollingElement;
  return page && canMove(page) ? page : null;
}
