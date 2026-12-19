import type { SourceLocation } from '@point2ai/protocol';

export const CURSOR_STYLE_ID = 'point2ai-cursor-style';
export const PICKING_ATTR = 'data-point2ai-picking';

let probeInjected = false;
let webMcpInjected = false;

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
  (document.head || document.documentElement).appendChild(styleEl);
}

export function unmountCursorStyle(): void {
  document.documentElement.removeAttribute(PICKING_ATTR);
  document.getElementById(CURSOR_STYLE_ID)?.remove();
}

export function ensurePageProbeScript(): boolean {
  if (probeInjected) return true;
  if (document.querySelector('script[data-point2ai-probe-script="1"]')) {
    probeInjected = true;
    return true;
  }

  try {
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('page-probe.js');
    script.dataset.point2aiProbeScript = '1';
    script.async = false;
    (document.head || document.documentElement).appendChild(script);
    probeInjected = true;
    return true;
  } catch {
    // Non-fatal if CSP blocks external extension script
    return false;
  }
}

export function ensureWebMcpScript(): boolean {
  if (webMcpInjected) return true;
  if (document.querySelector('script[data-point2ai-webmcp-script="1"]')) {
    webMcpInjected = true;
    return true;
  }

  try {
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('webmcp.js');
    script.dataset.point2aiWebmcpScript = '1';
    script.async = false;
    (document.head || document.documentElement).appendChild(script);
    webMcpInjected = true;
    return true;
  } catch {
    // Non-fatal if CSP blocks external extension script
    return false;
  }
}

export function probeElementSourceLocation(el: Element): SourceLocation | undefined {
  const reqId = `p2a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  let result: SourceLocation | undefined;

  const onResponse = (event: Event) => {
    const detail = (event as CustomEvent<{ requestId?: string; sourceLocation?: SourceLocation }>)
      .detail;
    if (detail?.requestId === reqId) {
      result = detail.sourceLocation;
    }
  };

  document.addEventListener('point2ai:probe-response', onResponse);
  el.setAttribute('data-point2ai-probe', reqId);

  try {
    document.dispatchEvent(
      new CustomEvent('point2ai:probe-request', {
        detail: { requestId: reqId },
      }),
    );
  } finally {
    el.removeAttribute('data-point2ai-probe');
    document.removeEventListener('point2ai:probe-response', onResponse);
  }

  return result;
}
