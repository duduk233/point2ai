import type { SourceLocation } from '@point2ai/protocol';
import { isLibraryPath, namesSourceModule, toProjectPath, type StackFrame } from './source-frames.js';
import { findOriginalPosition, type RawSourceMap } from './source-map.js';

/** What the page probe reports: a finished location, or frames that still need a source map. */
export interface ProbedSource {
  location?: SourceLocation;
  frames?: StackFrame[];
}

type LoadText = (url: string) => Promise<string | null>;

const MAX_SCRIPT_CHARS = 60_000_000;
const LOAD_TIMEOUT_MS = 4000;

async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

function decodeDataUrl(url: string): string | null {
  const comma = url.indexOf(',');
  if (comma === -1) return null;
  const body = url.slice(comma + 1);
  try {
    if (!/;base64$/i.test(url.slice(0, comma))) return decodeURIComponent(body);
    return new TextDecoder().decode(Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** Only dev builds expose stack frames, so production pages never trigger a request here. */
export class SourceResolver {
  private readonly maps = new Map<string, Promise<{ map: RawSourceMap; base: string } | null>>();
  private readonly resolved = new Map<string, SourceLocation | null>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly onResolved: () => void = () => undefined,
    private readonly loadText: LoadText = fetchText,
  ) {}

  /** Best answer available now. When it can be improved, `onResolved` fires once that is ready. */
  locate(source: ProbedSource): SourceLocation | undefined {
    const frames = source.frames ?? [];
    if (source.location?.file || frames.length === 0) return source.location;

    const key = frames.map((f) => `${f.url}:${f.line}:${f.column}`).join('|');
    const known = this.resolved.get(key);
    if (known === undefined && !this.pending.has(key)) {
      this.pending.set(
        key,
        this.resolveFrames(frames)
          .catch(() => null)
          .then((location) => {
            this.resolved.set(key, location);
            this.pending.delete(key);
            this.onResolved();
          }),
      );
    }

    const module = frames.find((f) => namesSourceModule(f.url));
    // Generated line numbers do not match the file on disk, so an unmapped module has none.
    const position = known ?? (module ? { file: toProjectPath(module.url) } : undefined);
    if (!position && !source.location) return undefined;
    return { ...source.location, ...position };
  }

  async whenSettled(timeoutMs: number): Promise<void> {
    if (this.pending.size === 0) return;
    await Promise.race([
      Promise.all(this.pending.values()),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  private async resolveFrames(frames: StackFrame[]): Promise<SourceLocation | null> {
    for (const frame of frames) {
      if (!/^https?:/.test(frame.url)) continue;
      const loaded = await this.loadMap(frame.url);
      if (!loaded) continue;
      const position = findOriginalPosition(loaded.map, frame.line, frame.column);
      if (!position || position.ignored) continue;

      let source = position.source;
      if (!/^[a-z][a-z+.-]*:/i.test(source) && !source.startsWith('/')) {
        source = new URL(source, loaded.base).href;
      }
      const file = toProjectPath(source);
      // Components rendered by a library: keep walking towards the app code that used them.
      if (isLibraryPath(source) || isLibraryPath(`/${file}`)) continue;
      return { file, line: position.line, column: position.column };
    }
    return null;
  }

  private loadMap(scriptUrl: string): Promise<{ map: RawSourceMap; base: string } | null> {
    const cached = this.maps.get(scriptUrl);
    if (cached) return cached;
    const task = this.readMap(scriptUrl).catch(() => null);
    this.maps.set(scriptUrl, task);
    return task;
  }

  private async readMap(scriptUrl: string): Promise<{ map: RawSourceMap; base: string } | null> {
    const code = await this.loadText(scriptUrl);
    if (!code || code.length > MAX_SCRIPT_CHARS) return null;
    const at = code.lastIndexOf('# sourceMappingURL=');
    if (at === -1) return null;
    const ref = /^\S+/.exec(code.slice(at + '# sourceMappingURL='.length))?.[0];
    if (!ref) return null;

    if (ref.startsWith('data:')) {
      const text = decodeDataUrl(ref);
      return text ? { map: JSON.parse(text) as RawSourceMap, base: scriptUrl } : null;
    }
    const mapUrl = new URL(ref, scriptUrl);
    if (!/^https?:$/.test(mapUrl.protocol)) return null;
    const text = await this.loadText(mapUrl.href);
    return text
      ? { map: JSON.parse(text.replace(/^\)\]\}'[^\n]*\n/, '')) as RawSourceMap, base: mapUrl.href }
      : null;
  }
}
