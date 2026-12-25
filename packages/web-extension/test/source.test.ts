import assert from 'node:assert/strict';
import test from 'node:test';
import { namesSourceModule, parseOwnerStack, toProjectPath } from '../src/source-frames.js';
import { findOriginalPosition, type RawSourceMap } from '../src/source-map.js';
import { SourceResolver } from '../src/source-resolver.js';

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function vlq(value: number): string {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = '';
  do {
    const digit = rest & 31;
    rest >>>= 5;
    out += BASE64[rest > 0 ? digit | 32 : digit];
  } while (rest > 0);
  return out;
}

/** Builds `mappings` from absolute 0-based [genLine, genCol, source, line, col] rows. */
function encodeMappings(rows: Array<[number, number, number, number, number]>): string {
  const lines: string[][] = [];
  let source = 0;
  let line = 0;
  let col = 0;
  let prevGenLine = -1;
  let genCol = 0;
  for (const row of rows) {
    while (lines.length <= row[0]) lines.push([]);
    if (row[0] !== prevGenLine) genCol = 0;
    lines[row[0]]!.push(
      vlq(row[1] - genCol) + vlq(row[2] - source) + vlq(row[3] - line) + vlq(row[4] - col),
    );
    [prevGenLine, genCol, source, line, col] = row;
  }
  return lines.map((segments) => segments.join(',')).join(';');
}

test('parseOwnerStack keeps app frames and stops at the React renderer', () => {
  const frames = parseOwnerStack(
    [
      'Error: react-stack-top-frame',
      '    at exports.jsxDEV (http://localhost:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=1:250:30)',
      '    at PayButton (http://localhost:5173/src/PayButton.tsx?t=17:21:12)',
      '    at http://localhost:5173/src/App.tsx:8:3',
      '    at Object.react_stack_bottom_frame (http://localhost:5173/node_modules/.vite/deps/react-dom.js:1:1)',
      '    at renderElsewhere (http://localhost:5173/src/Other.tsx:1:1)',
    ].join('\n'),
  );
  assert.deepEqual(frames, [
    { url: 'http://localhost:5173/src/PayButton.tsx?t=17', line: 21, column: 12 },
    { url: 'http://localhost:5173/src/App.tsx', line: 8, column: 3 },
  ]);
});

test('toProjectPath undoes the URL schemes of common dev servers', () => {
  const cases: Array<[string, string]> = [
    ['http://localhost:5173/src/App.tsx?t=1', 'src/App.tsx'],
    ['http://localhost:5173/@fs/work/ui/Button.tsx', '/work/ui/Button.tsx'],
    ['webpack-internal:///(app-pages-browser)/./app/page.tsx', 'app/page.tsx'],
    ['webpack://my-app/./src/App.jsx?1234', 'src/App.jsx'],
    ['turbopack:///[project]/app/%5Bid%5D/page.tsx', 'app/[id]/page.tsx'],
    ['rsc://React/Server/webpack-internal:///(rsc)/./app/layout.tsx?3', 'app/layout.tsx'],
    ['file:///work/app/page.tsx', '/work/app/page.tsx'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(toProjectPath(input), expected);
  }
  assert.equal(namesSourceModule('http://localhost:5173/src/App.tsx'), true);
  assert.equal(namesSourceModule('http://localhost:3000/static/js/bundle.js'), false);
  assert.equal(namesSourceModule('webpack-internal:///./node_modules/lib/index.js'), false);
});

test('findOriginalPosition picks the closest mapping on the line, including sectioned maps', () => {
  const map: RawSourceMap = {
    sources: ['a.tsx', 'b.tsx'],
    mappings: encodeMappings([
      [0, 0, 0, 0, 0],
      [2, 4, 0, 9, 2],
      [2, 20, 1, 40, 6],
      [3, 0, 0, 1, 0],
    ]),
  };
  assert.deepEqual(findOriginalPosition(map, 3, 11), {
    source: 'a.tsx',
    line: 10,
    column: 3,
    ignored: false,
  });
  assert.equal(findOriginalPosition(map, 3, 25)?.source, 'b.tsx');
  assert.equal(findOriginalPosition(map, 3, 25)?.line, 41);
  assert.equal(findOriginalPosition(map, 3, 2), null);
  assert.equal(findOriginalPosition(map, 99, 1), null);

  const sectioned: RawSourceMap = {
    sections: [
      { offset: { line: 0, column: 0 }, map: { sources: ['x.ts'], mappings: 'AAAA' } },
      { offset: { line: 100, column: 0 }, map },
    ],
  };
  assert.equal(findOriginalPosition(sectioned, 103, 25)?.line, 41);
});

test('SourceResolver reports a path at once and the exact line after the source map loads', async () => {
  const script = 'http://localhost:5173/src/PayButton.tsx';
  const map: RawSourceMap = {
    sources: ['PayButton.tsx'],
    mappings: encodeMappings([[20, 0, 0, 6, 4]]),
  };
  const requests: string[] = [];
  let notified = 0;
  const resolver = new SourceResolver(
    () => (notified += 1),
    async (url) => {
      requests.push(url);
      return `code\n//# sourceMappingURL=data:application/json;base64,${btoa(JSON.stringify(map))}\n`;
    },
  );
  const probed = {
    location: { componentName: 'PayButton', framework: 'react' as const },
    frames: [{ url: script, line: 21, column: 12 }],
  };

  // Line 21 belongs to the compiled module, so it must not be presented as a source line.
  assert.deepEqual(resolver.locate(probed), {
    componentName: 'PayButton',
    framework: 'react',
    file: 'src/PayButton.tsx',
  });
  await resolver.whenSettled(1000);
  assert.equal(notified, 1);
  assert.deepEqual(resolver.locate(probed), {
    componentName: 'PayButton',
    framework: 'react',
    file: 'src/PayButton.tsx',
    line: 7,
    column: 5,
  });
  assert.deepEqual(requests, [script]);
});

test('SourceResolver walks past library frames and survives missing maps', async () => {
  const libMap: RawSourceMap = {
    sources: ['webpack://app/./node_modules/ui-kit/Button.js'],
    mappings: 'AAAA',
  };
  const appMap: RawSourceMap = { sources: ['webpack://app/./src/Cart.jsx'], mappings: 'AAAA' };
  const files: Record<string, string> = {
    'http://localhost:3000/lib.js': 'x\n//# sourceMappingURL=lib.js.map',
    'http://localhost:3000/lib.js.map': JSON.stringify(libMap),
    'http://localhost:3000/app.js': 'x\n//# sourceMappingURL=app.js.map',
    'http://localhost:3000/app.js.map': JSON.stringify(appMap),
  };
  const resolver = new SourceResolver(undefined, async (url) => files[url] ?? null);
  const frames = [
    { url: 'http://localhost:3000/gone.js', line: 1, column: 1 },
    { url: 'http://localhost:3000/lib.js', line: 1, column: 1 },
    { url: 'http://localhost:3000/app.js', line: 1, column: 1 },
  ];
  assert.equal(resolver.locate({ frames }), undefined);
  await resolver.whenSettled(1000);
  assert.deepEqual(resolver.locate({ frames }), { file: 'src/Cart.jsx', line: 1, column: 1 });
});
