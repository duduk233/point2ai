import {
  formatBatchMarkdown,
  redactHtml,
  redactText,
  redactUrl,
  toDraftBatch,
  type SubmitWebBatchRequest,
  type WebScopeStep,
} from '@point2ai/protocol';
import { getComposedParent, getHostFrame, getShadowHost } from './dom-tree.js';

const CURATED_STYLE_PROPS = [
  'display',
  'position',
  'width',
  'height',
  'padding',
  'margin',
  'gap',
  'font-size',
  'font-weight',
  'color',
  'background-color',
  'border',
  'border-radius',
] as const;

const LAYOUT_STYLE_PROPS = [
  'display',
  'flex-direction',
  'flex-wrap',
  'justify-content',
  'align-items',
  'gap',
  'grid-template-columns',
  'padding',
  'width',
] as const;

const CURATED_ATTRIBUTES = [
  'id',
  'type',
  'name',
  'role',
  'aria-label',
  'placeholder',
  'href',
  'alt',
  'title',
  'data-testid',
  'data-test',
  'data-cy',
  'disabled',
] as const;

const ZERO_DEFAULT_PROPS = new Set(['margin', 'padding', 'gap', 'border-radius']);

function escapeCssIdent(value: string): string {
  if (typeof globalThis.CSS !== 'undefined' && typeof globalThis.CSS.escape === 'function') {
    return globalThis.CSS.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** The tree a selector is resolved in: the shadow root when there is one, else the document. */
function getSelectorRoot(el: Element): ParentNode | null {
  if (typeof el.getRootNode === 'function') {
    const root = el.getRootNode() as Partial<ParentNode>;
    if (typeof root.querySelectorAll === 'function') return root as ParentNode;
  }
  return el.ownerDocument;
}

function isUniqueSelector(root: ParentNode | null, selector: string): boolean {
  if (!root) return false;
  try {
    return root.querySelectorAll(selector).length === 1;
  } catch {
    return false;
  }
}

function isCleanClassToken(token: string): boolean {
  if (!token || token.length > 32) return false;
  if (/[:[\]/!@]/.test(token)) return false;
  if (/^(css|sc|jsx|svelte|astro|emotion)-[a-z0-9_-]{4,}$/i.test(token)) return false;
  if (/^_[a-z0-9]{5,}$/i.test(token)) return false;
  return /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(token);
}

function getCleanClasses(el: Element): string[] {
  const out: string[] = [];
  if (!el.classList) return out;
  for (let i = 0; i < el.classList.length; i += 1) {
    const cls = el.classList[i];
    if (cls && isCleanClassToken(cls)) {
      out.push(cls);
      if (out.length >= 2) break;
    }
  }
  return out;
}

function getNthOfTypeIndex(el: Element): { index: number; hasSameTagSibling: boolean } {
  const parent = el.parentNode as ParentNode | null;
  if (!parent?.children) return { index: 1, hasSameTagSibling: false };
  const tag = el.tagName;
  let index = 0;
  let sameTagCount = 0;
  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i];
    if (child && child.tagName === tag) {
      sameTagCount += 1;
      if (child === el) {
        index = sameTagCount;
      }
    }
  }
  return { index: Math.max(1, index), hasSameTagSibling: sameTagCount > 1 };
}

function buildSegment(el: Element, forceNth: boolean): string {
  const tag = el.tagName.toLowerCase();
  if (el.id && !/\s/.test(el.id)) {
    return `#${escapeCssIdent(el.id)}`;
  }

  for (const attr of ['data-testid', 'data-test', 'data-cy'] as const) {
    const val = el.getAttribute(attr);
    if (val && val.trim().length > 0 && val.length <= 80) {
      return `${tag}[${attr}="${escapeAttrValue(val.trim())}"]`;
    }
  }

  const classes = getCleanClasses(el);
  let segment = classes.length > 0 ? `${tag}.${classes.map(escapeCssIdent).join('.')}` : tag;

  if (forceNth || classes.length === 0) {
    const { index, hasSameTagSibling } = getNthOfTypeIndex(el);
    if (hasSameTagSibling) {
      segment += `:nth-of-type(${index})`;
    }
  }

  return segment;
}

export function buildCssSelector(el: Element): string {
  const root = getSelectorRoot(el);
  const tag = el.tagName.toLowerCase();

  if (el.id && !/\s/.test(el.id)) {
    const idSel = `#${escapeCssIdent(el.id)}`;
    if (!root || isUniqueSelector(root, idSel)) {
      return idSel;
    }
  }

  for (const attr of ['data-testid', 'data-test', 'data-cy', 'aria-label'] as const) {
    const raw = el.getAttribute(attr);
    if (raw && raw.trim().length > 0 && raw.length <= 80) {
      const attrSel = `${tag}[${attr}="${escapeAttrValue(raw.trim())}"]`;
      if (isUniqueSelector(root, attrSel)) {
        return attrSel;
      }
    }
  }

  const classes = getCleanClasses(el);
  if (classes.length > 0) {
    const classSel = `${tag}.${classes.map(escapeCssIdent).join('.')}`;
    if (isUniqueSelector(root, classSel)) {
      return classSel;
    }
  }

  const segments: string[] = [];
  let current: Element | null = el;
  let depth = 0;

  while (current && depth < 6) {
    const curTag = current.tagName.toLowerCase();
    if (curTag === 'html') break;

    if (current.id && !/\s/.test(current.id)) {
      const idSel = `#${escapeCssIdent(current.id)}`;
      if (isUniqueSelector(root, idSel)) {
        segments.unshift(idSel);
        const candidate = segments.join(' > ');
        if (isUniqueSelector(root, candidate)) {
          return candidate;
        }
        break;
      }
    }

    let seg = buildSegment(current, false);
    segments.unshift(seg);

    const candidate = segments.join(' > ');
    if (isUniqueSelector(root, candidate)) {
      return candidate;
    }

    const nthSeg = buildSegment(current, true);
    if (nthSeg !== seg) {
      segments[0] = nthSeg;
      const nthCandidate = segments.join(' > ');
      if (isUniqueSelector(root, nthCandidate)) {
        return nthCandidate;
      }
    }

    if (curTag === 'body') break;
    current = current.parentElement;
    depth += 1;
  }

  return segments.join(' > ') || tag;
}

function formatBreadcrumbLabel(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (el.id && !/\s/.test(el.id)) {
    const id = el.id.length > 24 ? `${el.id.slice(0, 24)}…` : el.id;
    return `${tag}#${id}`;
  }
  const classes = getCleanClasses(el);
  if (classes.length > 0 && classes[0]) {
    const cls = classes[0].length > 24 ? `${classes[0].slice(0, 24)}…` : classes[0];
    return `${tag}.${cls}`;
  }
  return tag;
}

/** Boundaries between the page document and the element, outermost first. */
export function buildScope(el: Element): WebScopeStep[] | undefined {
  const steps: WebScopeStep[] = [];
  let current = el;
  for (let depth = 0; depth < 8; depth += 1) {
    const host = getShadowHost(current);
    const frame = host ? null : getHostFrame(current);
    const boundary = host ?? frame;
    if (!boundary) break;
    steps.unshift(
      frame
        ? { kind: 'iframe', selector: buildCssSelector(frame), url: redactUrl(current.ownerDocument.URL) }
        : { kind: 'shadow', selector: buildCssSelector(boundary) },
    );
    current = boundary;
  }
  return steps.length > 0 ? steps : undefined;
}

export function buildBreadcrumb(el: Element): string[] {
  const chain: string[] = [];
  let current: Element | null = el;
  while (current && current.tagName.toLowerCase() !== 'html') {
    chain.unshift(formatBreadcrumbLabel(current));
    current = getComposedParent(current);
  }
  return chain.slice(-6);
}

function isMeaninglessStyleValue(prop: string, value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  if (v === 'none' || v === 'normal' || v === 'auto') return true;
  if (v === 'rgba(0, 0, 0, 0)' || v === 'transparent') return true;
  if (prop === 'position' && v === 'static') return true;
  if (prop === 'flex-wrap' && v === 'nowrap') return true;
  if (ZERO_DEFAULT_PROPS.has(prop) && (v === '0px' || v === '0')) return true;
  if (prop === 'border' && /^0px\s+none\b/i.test(v)) return true;
  return false;
}

/** Layout rules a container imposes on its children, e.g. the `gap` between two buttons. */
export function extractLayoutStyles(el: Element): Record<string, string> | undefined {
  const styles = pickComputedStyles(el, LAYOUT_STYLE_PROPS);
  if (styles && !/flex/.test(styles.display ?? '')) {
    delete styles['flex-direction'];
  }
  return styles;
}

export function extractComputedStyles(el: Element): Record<string, string> | undefined {
  return pickComputedStyles(el, CURATED_STYLE_PROPS);
}

function pickComputedStyles(
  el: Element,
  props: readonly string[],
): Record<string, string> | undefined {
  const view = el.ownerDocument?.defaultView;
  if (!view || typeof view.getComputedStyle !== 'function') {
    return undefined;
  }

  const computed = view.getComputedStyle(el);
  const out: Record<string, string> = {};
  let count = 0;

  for (const prop of props) {
    const raw = computed.getPropertyValue(prop);
    if (!isMeaninglessStyleValue(prop, raw)) {
      out[prop] = raw.trim();
      count += 1;
    }
  }

  return count > 0 ? out : undefined;
}

export function extractAttributes(el: Element): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  let count = 0;

  for (const attr of CURATED_ATTRIBUTES) {
    if (!el.hasAttribute(attr)) continue;
    const raw = el.getAttribute(attr);
    if (raw === null) continue;
    const trimmed = raw.trim();
    if (attr === 'href') {
      const url = /^data:/i.test(trimmed) ? 'data:…' : redactUrl(trimmed);
      out[attr] = url.length > 160 ? `${url.slice(0, 159)}…` : url;
    } else if (trimmed.length === 0 && attr === 'disabled') {
      out[attr] = 'true';
    } else if (trimmed.length > 0) {
      const text = redactText(trimmed);
      out[attr] = text.length > 160 ? `${text.slice(0, 159)}…` : text;
    } else {
      continue;
    }
    count += 1;
  }

  return count > 0 ? out : undefined;
}

export function extractTextPreview(el: Element, maxLen = 160): string | undefined {
  // The text of a form field is what someone typed into it.
  if (/^(?:input|textarea)$/i.test(el.tagName)) return undefined;
  const raw =
    typeof (el as HTMLElement).innerText === 'string'
      ? (el as HTMLElement).innerText
      : (el.textContent ?? '');
  const collapsed = redactText(raw.replace(/\s+/g, ' ').trim());
  if (!collapsed) return undefined;
  return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 1)}…` : collapsed;
}

export function sanitizeOuterHtmlString(html: string, maxLen = 1200): string {
  if (!html) return '';

  let cleaned = html
    // Strip executable or styling blocks before trimming
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    // Strip inline event handlers
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Trim oversized SVG path/polygon coordinate data while preserving tag structure
    .replace(/(<path\b[^>]*?\sd\s*=\s*")([^"]{32,})(")/gi, '$1…$3')
    .replace(/(<path\b[^>]*?\sd\s*=\s*')([^']{32,})(')/gi, '$1…$3')
    // Neutralize embedded data: URLs
    .replace(/data:[^\s"'<>)]+/gi, 'data:…')
    // Collapse excess whitespace
    .replace(/\s+/g, ' ')
    .trim();

  cleaned = redactHtml(cleaned);

  if (maxLen > 0 && cleaned.length > maxLen) {
    const sliceLen = Math.max(0, maxLen - 1);
    cleaned = `${cleaned.slice(0, sliceLen).trimEnd()}…`;
  }

  return cleaned;
}

export function sanitizeOuterHtml(el: Element, maxLen = 1200): string {
  return sanitizeOuterHtmlString(el.outerHTML || '', maxLen);
}

/** The prompt as one paste-ready text, used for the clipboard and the preview alike. */
export function renderWebBatchText(req: SubmitWebBatchRequest): string {
  return formatBatchMarkdown(
    toDraftBatch({ mode: 'web', locale: req.locale, context: req.context, items: req.items }),
    { textOnly: true },
  );
}
