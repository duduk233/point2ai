import type { SourceLocation } from '@point2ai/protocol';
import {
  PROBE_ATTACH_EVENT,
  PROBE_REQUEST_EVENT,
  PROBE_RESPONSE_EVENT,
  type ProbeRequestDetail,
  type ProbeResponseDetail,
} from './probe-protocol.js';
import { parseOwnerStack, type StackFrame } from './source-frames.js';
import type { ProbedSource } from './source-resolver.js';

const PROBE_VERSION = 2;
const MAX_FRAMES = 12;

interface ProbeWindow extends Window {
  __POINT2AI_PAGE_PROBE__?: boolean | number;
}

interface ReactDebugSource {
  fileName?: string;
  lineNumber?: number;
  columnNumber?: number;
}

interface ReactFiber {
  type?: unknown;
  /** React 18 and earlier, when the JSX transform embeds locations. */
  _debugSource?: ReactDebugSource;
  /** React 19+: an Error captured where the JSX was created. */
  _debugStack?: { stack?: unknown } | null;
  _debugOwner?: ReactFiber | null;
  return?: ReactFiber | null;
  /** Owners rendered as Server Components are plain records instead of fibers. */
  name?: unknown;
  debugStack?: { stack?: unknown } | null;
  owner?: ReactFiber | null;
}

interface Vue3Component {
  type?: {
    __file?: string;
    name?: string;
    __name?: string;
  };
  parent?: Vue3Component | null;
}

interface Vue2Instance {
  $options?: {
    __file?: string;
    name?: string;
  };
  $parent?: Vue2Instance | null;
}

interface SvelteMeta {
  loc?: {
    file?: string;
    line?: number;
    char?: number;
  };
}

function parseSourceAttr(raw: string, framework?: string): SourceLocation | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const match = /^(.*):(\d+)(?::(\d+))?$/.exec(trimmed);
  if (match && match[1]) {
    const line = Number.parseInt(match[2] ?? '', 10);
    const col = match[3] ? Number.parseInt(match[3], 10) : undefined;
    return {
      file: match[1],
      line: Number.isFinite(line) && line > 0 ? line : undefined,
      column: col !== undefined && Number.isFinite(col) && col > 0 ? col : undefined,
      framework,
    };
  }

  // Generic attributes such as data-source are also used for unrelated values.
  return /\.[a-z0-9]{1,8}$/i.test(trimmed) ? { file: trimmed, framework } : undefined;
}

function probeAttributes(el: Element): SourceLocation | undefined {
  let current: Element | null = el;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const astroFile = current.getAttribute('data-astro-source-file');
    if (astroFile) {
      const astroLoc = current.getAttribute('data-astro-source-loc') ?? '';
      const locMatch = /^(\d+)(?::(\d+))?$/.exec(astroLoc.trim());
      return {
        file: astroFile,
        line: locMatch?.[1] ? Number.parseInt(locMatch[1], 10) : undefined,
        column: locMatch?.[2] ? Number.parseInt(locMatch[2], 10) : undefined,
        framework: 'astro',
      };
    }

    for (const attr of ['data-v-inspector', 'data-source', 'data-loc', 'data-source-loc'] as const) {
      const val = current.getAttribute(attr);
      if (val) {
        const parsed = parseSourceAttr(val);
        if (parsed) return parsed;
      }
    }

    current = current.parentElement;
  }
  return undefined;
}

function getComponentName(type: unknown): string | undefined {
  if (typeof type === 'function') {
    const fn = type as { displayName?: string; name?: string };
    return fn.displayName || fn.name || undefined;
  }
  if (typeof type === 'object' && type !== null) {
    const obj = type as {
      displayName?: string;
      name?: string;
      render?: { displayName?: string; name?: string };
      type?: { displayName?: string; name?: string };
    };
    return (
      obj.displayName ||
      obj.name ||
      obj.render?.displayName ||
      obj.render?.name ||
      obj.type?.displayName ||
      obj.type?.name ||
      undefined
    );
  }
  return undefined;
}

function probeReactFiber(el: Element): ProbedSource | undefined {
  const record = el as unknown as Record<string, unknown>;
  const fiberKey = Object.keys(record).find(
    (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'),
  );
  if (!fiberKey) return undefined;

  let fiber = record[fiberKey] as ReactFiber | null | undefined;
  let componentName: string | undefined;
  const frames: StackFrame[] = [];

  for (let step = 0; fiber && step < 25; step += 1) {
    if (!componentName) {
      const candidate =
        getComponentName(fiber.type) ?? (typeof fiber.name === 'string' ? fiber.name : undefined);
      if (candidate && /^[A-Z]/.test(candidate)) {
        componentName = candidate;
      }
    }

    const src = fiber._debugSource;
    if (src && typeof src.fileName === 'string' && src.fileName.trim()) {
      return {
        location: {
          file: src.fileName.trim(),
          line:
            typeof src.lineNumber === 'number' && src.lineNumber > 0 ? src.lineNumber : undefined,
          column:
            typeof src.columnNumber === 'number' && src.columnNumber > 0
              ? src.columnNumber
              : undefined,
          componentName,
          framework: 'react',
        },
      };
    }

    const stack = (fiber._debugStack ?? fiber.debugStack)?.stack;
    if (typeof stack === 'string' && frames.length < MAX_FRAMES) {
      frames.push(...parseOwnerStack(stack).slice(0, MAX_FRAMES - frames.length));
    }

    fiber = fiber._debugOwner ?? fiber.owner ?? fiber.return;
  }

  if (!componentName && frames.length === 0) return undefined;
  return {
    location: { componentName, framework: 'react' },
    ...(frames.length > 0 ? { frames } : {}),
  };
}

function probeVue(el: Element): SourceLocation | undefined {
  const record = el as unknown as Record<string, unknown>;
  let vue3 = record.__vueParentComponent as Vue3Component | null | undefined;
  for (let step = 0; vue3 && step < 12; step += 1) {
    const file = vue3.type?.__file;
    const name = vue3.type?.name || vue3.type?.__name;
    if (file && typeof file === 'string') {
      return {
        file,
        componentName: typeof name === 'string' ? name : undefined,
        framework: 'vue',
      };
    }
    vue3 = vue3.parent;
  }

  let vue2 = record.__vue__ as Vue2Instance | null | undefined;
  for (let step = 0; vue2 && step < 12; step += 1) {
    const file = vue2.$options?.__file;
    const name = vue2.$options?.name;
    if (file && typeof file === 'string') {
      return {
        file,
        componentName: typeof name === 'string' ? name : undefined,
        framework: 'vue',
      };
    }
    vue2 = vue2.$parent;
  }

  return undefined;
}

function probeSvelte(el: Element): SourceLocation | undefined {
  const record = el as unknown as Record<string, unknown>;
  const meta = record.__svelte_meta as SvelteMeta | undefined;
  if (meta?.loc?.file) {
    return {
      file: meta.loc.file,
      line: typeof meta.loc.line === 'number' && meta.loc.line > 0 ? meta.loc.line : undefined,
      column: typeof meta.loc.char === 'number' && meta.loc.char > 0 ? meta.loc.char : undefined,
      framework: 'svelte',
    };
  }
  return undefined;
}

function probeElement(el: Element): ProbedSource | undefined {
  const fromAttr = probeAttributes(el);
  if (fromAttr) return { location: fromAttr };

  let current: Element | null = el;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const react = probeReactFiber(current);
    if (react) return react;

    const location = probeVue(current) ?? probeSvelte(current);
    if (location) return { location };

    current = current.parentElement;
  }

  return undefined;
}

function onProbeRequest(event: Event): void {
  const requestId = (event as CustomEvent<ProbeRequestDetail>).detail?.requestId;
  if (!requestId || !/^[a-zA-Z0-9_-]+$/.test(requestId)) return;

  let source: ProbedSource | undefined;
  try {
    // The event is composed, so this is the real element even inside an open shadow root.
    source = probeElement(event.composedPath()[0] as Element);
  } catch {
    source = undefined;
  }
  document.dispatchEvent(
    new CustomEvent<ProbeResponseDetail>(PROBE_RESPONSE_EVENT, { detail: { requestId, source } }),
  );
}

function listen(doc: Document): void {
  doc.addEventListener(PROBE_REQUEST_EVENT, onProbeRequest);
  doc.addEventListener(PROBE_ATTACH_EVENT, (event) => {
    try {
      const inner = (event.composedPath()[0] as HTMLIFrameElement).contentDocument;
      if (inner) listen(inner);
    } catch {
      // Cross-origin frame
    }
  });
}

(function initPageProbe() {
  const win = window as ProbeWindow;
  if (win.__POINT2AI_PAGE_PROBE__ === PROBE_VERSION) return;
  win.__POINT2AI_PAGE_PROBE__ = PROBE_VERSION;
  listen(document);
})();
