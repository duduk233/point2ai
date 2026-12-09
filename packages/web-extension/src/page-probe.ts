import type { SourceLocation } from '@point2ai/protocol';

interface ProbeWindow extends Window {
  __POINT2AI_PAGE_PROBE__?: boolean;
}

interface ReactDebugSource {
  fileName?: string;
  lineNumber?: number;
  columnNumber?: number;
}

interface ReactFiber {
  type?: unknown;
  _debugSource?: ReactDebugSource;
  _debugOwner?: ReactFiber | null;
  return?: ReactFiber | null;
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

  return { file: trimmed, framework };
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

    for (const attr of ['data-source', 'data-loc', 'data-source-loc'] as const) {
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

function probeReactFiber(el: Element): SourceLocation | undefined {
  const record = el as unknown as Record<string, unknown>;
  const fiberKey = Object.keys(record).find(
    (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'),
  );
  if (!fiberKey) return undefined;

  let fiber = record[fiberKey] as ReactFiber | null | undefined;
  let componentName: string | undefined;

  for (let step = 0; fiber && step < 25; step += 1) {
    if (!componentName) {
      const candidate = getComponentName(fiber.type);
      if (candidate && /^[A-Z]/.test(candidate)) {
        componentName = candidate;
      }
    }

    const src = fiber._debugSource;
    if (src && typeof src.fileName === 'string' && src.fileName.trim()) {
      return {
        file: src.fileName.trim(),
        line: typeof src.lineNumber === 'number' && src.lineNumber > 0 ? src.lineNumber : undefined,
        column:
          typeof src.columnNumber === 'number' && src.columnNumber > 0
            ? src.columnNumber
            : undefined,
        componentName,
        framework: 'react',
      };
    }

    fiber = fiber._debugOwner ?? fiber.return;
  }

  if (componentName) {
    return {
      file: `<${componentName}>`,
      componentName,
      framework: 'react',
    };
  }

  return undefined;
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

function probeElement(el: Element): SourceLocation | undefined {
  const fromAttr = probeAttributes(el);
  if (fromAttr) return fromAttr;

  let current: Element | null = el;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const reactLoc = probeReactFiber(current);
    if (reactLoc) return reactLoc;

    const vueLoc = probeVue(current);
    if (vueLoc) return vueLoc;

    const svelteLoc = probeSvelte(current);
    if (svelteLoc) return svelteLoc;

    current = current.parentElement;
  }

  return undefined;
}

(function initPageProbe() {
  const win = window as ProbeWindow;
  if (win.__POINT2AI_PAGE_PROBE__) return;
  win.__POINT2AI_PAGE_PROBE__ = true;

  document.addEventListener('point2ai:probe-request', (event) => {
    const detail = (event as CustomEvent<{ requestId?: string }>).detail;
    const requestId = detail?.requestId;
    if (!requestId || !/^[a-zA-Z0-9_-]+$/.test(requestId)) return;

    let sourceLocation: SourceLocation | undefined;
    try {
      const target = document.querySelector(`[data-point2ai-probe="${requestId}"]`);
      if (target) {
        sourceLocation = probeElement(target);
      }
    } catch {
      sourceLocation = undefined;
    }

    document.dispatchEvent(
      new CustomEvent('point2ai:probe-response', {
        detail: { requestId, sourceLocation },
      }),
    );
  });
})();
