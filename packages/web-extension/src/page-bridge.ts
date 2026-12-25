import { getHostFrame } from './dom-tree.js';
import {
  PROBE_ATTACH_EVENT,
  PROBE_REQUEST_EVENT,
  PROBE_RESPONSE_EVENT,
  type ProbeResponseDetail,
} from './probe-protocol.js';
import type { ProbedSource } from './source-resolver.js';

export const CURSOR_STYLE_ID = 'point2ai-cursor-style';
export const PICKING_ATTR = 'data-point2ai-picking';

const FRAME_SHIELD_STYLE_ID = 'point2ai-frame-shield-style';

const probedDocuments = new WeakSet<Document>();

export function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function mountCursorStyle(): void {
  document.documentElement.setAttribute(PICKING_ATTR, '1');
  if (document.getElementById(CURSOR_STYLE_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = CURSOR_STYLE_ID;
  styleEl.textContent = `html[${PICKING_ATTR}="1"], html[${PICKING_ATTR}="1"] * { cursor: crosshair !important; }`;

  // Events inside an iframe never reach this document, so a click would operate the framed
  // page. While picking, frames let the pointer through and the picker resolves the target.
  const shieldEl = document.createElement('style');
  shieldEl.id = FRAME_SHIELD_STYLE_ID;
  shieldEl.textContent =
    ':is(iframe, frame, object, embed) { pointer-events: none !important; }';
  (document.head || document.documentElement).append(styleEl, shieldEl);
}

/** Runs a hit test with frames visible to it; see the shield rule in mountCursorStyle. */
export function withFramesHittable<T>(hitTest: () => T): T {
  const shield = document.getElementById(FRAME_SHIELD_STYLE_ID) as HTMLStyleElement | null;
  if (!shield?.sheet || !document.querySelector('iframe, frame, object, embed')) return hitTest();
  shield.sheet.disabled = true;
  try {
    return hitTest();
  } finally {
    shield.sheet.disabled = false;
  }
}

export function unmountCursorStyle(): void {
  document.documentElement.removeAttribute(PICKING_ATTR);
  document.getElementById(CURSOR_STYLE_ID)?.remove();
  document.getElementById(FRAME_SHIELD_STYLE_ID)?.remove();
}

/** Makes the MAIN-world probe listen inside every frame between the page and the element. */
function attachProbeToFrames(el: Element): void {
  const frame = getHostFrame(el);
  if (!frame || probedDocuments.has(el.ownerDocument)) return;
  attachProbeToFrames(frame);
  frame.dispatchEvent(new CustomEvent(PROBE_ATTACH_EVENT, { bubbles: true, composed: true }));
  probedDocuments.add(el.ownerDocument);
}

/** Synchronous round trip: the probe answers while the event is being dispatched. */
export function probeElementSource(el: Element): ProbedSource {
  const requestId = `p2a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  let result: ProbedSource | undefined;

  const onResponse = (event: Event) => {
    const detail = (event as CustomEvent<ProbeResponseDetail>).detail;
    if (detail?.requestId === requestId) result = detail.source;
  };

  document.addEventListener(PROBE_RESPONSE_EVENT, onResponse);
  try {
    attachProbeToFrames(el);
    el.dispatchEvent(
      new CustomEvent(PROBE_REQUEST_EVENT, { bubbles: true, composed: true, detail: { requestId } }),
    );
  } finally {
    document.removeEventListener(PROBE_RESPONSE_EVENT, onResponse);
  }
  return result ?? {};
}
