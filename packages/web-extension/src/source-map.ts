export interface RawSourceMap {
  sources?: Array<string | null>;
  sourceRoot?: string;
  mappings?: string;
  ignoreList?: number[];
  x_google_ignoreList?: number[];
  sections?: Array<{ offset: { line: number; column: number }; map: RawSourceMap }>;
}

export interface OriginalPosition {
  source: string;
  /** 1-based. */
  line: number;
  column: number;
  ignored: boolean;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_VALUE = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE64.length; i += 1) BASE64_VALUE[BASE64.charCodeAt(i)] = i;

const SEMICOLON = 59;
const COMMA = 44;

/** Looks up one 1-based generated position (the convention V8 stack traces use). */
export function findOriginalPosition(
  map: RawSourceMap,
  line: number,
  column: number,
): OriginalPosition | null {
  if (map.sections) {
    let match: { offset: { line: number; column: number }; map: RawSourceMap } | undefined;
    for (const section of map.sections) {
      const { offset } = section;
      if (offset.line > line - 1 || (offset.line === line - 1 && offset.column > column - 1)) break;
      match = section;
    }
    if (!match) return null;
    const { offset } = match;
    return findOriginalPosition(
      match.map,
      line - offset.line,
      offset.line === line - 1 ? column - offset.column : column,
    );
  }

  const { mappings = '', sources = [] } = map;
  const field = [0, 0, 0, 0, 0];
  let genLine = 1;
  let segment = 0;
  let value = 0;
  let shift = 0;
  let best: { source: number; line: number; column: number } | null = null;

  const endSegment = (): boolean => {
    // Returns true once the segments have passed the requested column.
    if (segment === 0) return false;
    if (genLine === line) {
      if (field[0]! > column - 1) return true;
      best = segment >= 4 ? { source: field[1]!, line: field[2]!, column: field[3]! } : null;
    }
    segment = 0;
    return false;
  };

  for (let i = 0; i <= mappings.length; i += 1) {
    const code = i < mappings.length ? mappings.charCodeAt(i) : SEMICOLON;
    if (code === COMMA || code === SEMICOLON) {
      if (endSegment()) break;
      if (code === SEMICOLON) {
        if (genLine >= line) break;
        genLine += 1;
        field[0] = 0;
      }
      continue;
    }
    const digit = code < 128 ? BASE64_VALUE[code]! : -1;
    if (digit < 0) return null;
    value += (digit & 31) << shift;
    if (digit & 32) {
      shift += 5;
      continue;
    }
    if (segment < 5) field[segment]! += value & 1 ? -(value >>> 1) : value >>> 1;
    segment += 1;
    value = 0;
    shift = 0;
  }

  const found = best as { source: number; line: number; column: number } | null;
  const source = found ? sources[found.source] : null;
  if (!found || !source) return null;
  return {
    source: map.sourceRoot && !/^(?:[a-z][a-z+.-]*:|\/)/i.test(source)
      ? `${map.sourceRoot.replace(/\/$/, '')}/${source}`
      : source,
    line: found.line + 1,
    column: found.column + 1,
    ignored: (map.ignoreList ?? map.x_google_ignoreList ?? []).includes(found.source),
  };
}
