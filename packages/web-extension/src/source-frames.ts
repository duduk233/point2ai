/** One JSX creation site taken from a React owner stack, still in generated coordinates. */
export interface StackFrame {
  url: string;
  /** 1-based, as V8 prints them. */
  line: number;
  column: number;
}

const FRAME_RE = /^\s*at (?:(.*?) \()?(.+?):(\d+):(\d+)\)?\s*$/;
const JSX_FACTORY_RE = /(?:^|\.)_?(?:jsx|jsxs|jsxDEV|jsxsDEV|createElement|cloneElement)$/;
/** Everything below these belongs to React's renderer, not to the component. */
const RENDERER_RE = /react[-_]stack[-_]bottom[-_]frame|renderWithHooks|callComponent|UnknownOwner/;
const LIBRARY_RE =
  /\/node_modules\/|\/\.vite\/deps|\/@vite\/|\/@react-refresh|\/next\/dist\/|\/webpack\/(?:runtime|bootstrap)|^node:|^(?:chrome|moz)-extension:/;

export function parseOwnerStack(stack: string): StackFrame[] {
  const frames: StackFrame[] = [];
  for (const row of stack.split('\n')) {
    const match = FRAME_RE.exec(row);
    if (!match) continue;
    const [, fn = '', url = '', line, column] = match;
    if (RENDERER_RE.test(fn)) break;
    if (JSX_FACTORY_RE.test(fn) || url.includes('<anonymous>') || isLibraryPath(url)) continue;
    frames.push({ url, line: Number(line), column: Number(column) });
  }
  return frames;
}

export function isLibraryPath(path: string): boolean {
  return LIBRARY_RE.test(path);
}

/** Turns a bundler or dev-server URL into the path a developer would open in the project. */
export function toProjectPath(raw: string): string {
  let path = raw.replace(/^(?:rsc|about):\/\/React\/[^/]+\//, '');
  if (!path.startsWith('data:')) path = path.replace(/[?#].*$/, '');

  const fileUrl = /^file:\/\/(\/.*)$/.exec(path);
  const http = /^https?:\/\/[^/]+\/(.*)$/.exec(path);
  if (fileUrl) {
    path = fileUrl[1]!;
  } else if (http) {
    path = http[1]!.startsWith('@fs/') ? http[1]!.slice('@fs'.length) : http[1]!;
  }

  try {
    path = decodeURI(path);
  } catch {
    // Keep a stray percent sign as-is
  }
  if (!fileUrl && !http) {
    path = path
      .replace(/^(?:webpack-internal|webpack|turbopack):\/\/[^/]*\/+/, '')
      .replace(/^\([^)]*\)\//, '')
      .replace(/^\[project\]\//, '');
  }
  return path.replace(/^(?:\.\/)+/, '');
}

/**
 * Whether a generated URL already names one source module, so its path is worth reporting
 * even without a source map. Plain .js over HTTP is usually a bundle and says nothing.
 */
export function namesSourceModule(url: string): boolean {
  const path = toProjectPath(url);
  if (isLibraryPath(url) || isLibraryPath(`/${path}`)) return false;
  return /^https?:/.test(url)
    ? /\.(?:jsx|tsx|ts|mts|vue|svelte)$/.test(path)
    : /\.(?:jsx?|tsx?|mjs|mts|vue|svelte|mdx)$/.test(path);
}
