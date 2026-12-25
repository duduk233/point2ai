import { isPoint2AiElement } from './dom-tree.js';

export interface ContextTarget {
  element: Element;
  at: number;
}

interface ContextWindow extends Window {
  __POINT2AI_CONTEXT_TARGET__?: ContextTarget;
  __POINT2AI_CONTEXT_TRACKED__?: boolean;
}

/**
 * Remembers what was last right-clicked, because the context-menu API never says which
 * element it was. Stored on the top window so a same-origin iframe can report to it too.
 */
export function trackContextTarget(): void {
  const win = window as ContextWindow;
  if (win.__POINT2AI_CONTEXT_TRACKED__) return;
  win.__POINT2AI_CONTEXT_TRACKED__ = true;

  document.addEventListener(
    'contextmenu',
    (event) => {
      const path = event.composedPath();
      const element = path[0];
      if (!(element instanceof Element)) return;
      if (path.some((node) => node instanceof Element && isPoint2AiElement(node))) return;
      try {
        (window.top as ContextWindow).__POINT2AI_CONTEXT_TARGET__ = { element, at: Date.now() };
      } catch {
        // Cross-origin iframe: the page picker could not use this element anyway
      }
    },
    true,
  );
}

export function getContextTarget(maxAgeMs = 15_000): Element | null {
  const last = (window as ContextWindow).__POINT2AI_CONTEXT_TARGET__;
  if (!last || Date.now() - last.at > maxAgeMs || !last.element.isConnected) return null;
  return last.element;
}
