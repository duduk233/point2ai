import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampRect,
  formatBatchListMarkdown,
  formatBatchMarkdown,
  normalizeRect,
  validateSubmitRequest,
  type AnnotationBatch,
} from '../src/index.js';

test('clampRect and normalizeRect keep bounds within image dimensions', () => {
  const clamped = clampRect({ x: -10, y: 20, w: 500, h: 100 }, 200, 100);
  assert.deepEqual(clamped, { x: 0, y: 20, w: 200, h: 80 });

  const norm = normalizeRect(clamped, 200, 100);
  assert.deepEqual(norm, { x: 0, y: 0.2, w: 1, h: 0.8 });
});

test('validateSubmitRequest accepts valid web payload and formats text-first markdown', () => {
  const res = validateSubmitRequest({
    mode: 'web',
    context: {
      url: 'http://localhost:3000/dashboard',
      title: 'Dashboard',
      viewport: { width: 1440, height: 900, dpr: 2 },
    },
    items: [
      {
        note: '按钮间距改成 12px',
        target: {
          kind: 'web',
          selector: 'button[data-testid="save"]',
          breadcrumb: ['main', 'footer.actions', 'button'],
          tagName: 'button',
          rect: { x: 100, y: 200, w: 88, h: 36 },
          computedStyles: { display: 'inline-flex', padding: '6px 12px' },
          outerHtmlSnippet: '<button data-testid="save">保存</button>',
          sourceLocation: {
            file: 'src/Footer.tsx',
            line: 42,
            componentName: 'Footer',
            framework: 'react',
          },
        },
      },
    ],
  });

  assert.equal(res.ok, true);
  if (!res.ok || res.data.mode !== 'web') return;

  const batch: AnnotationBatch = {
    id: 'b_20261210_034000_abcd',
    version: 1,
    mode: 'web',
    status: 'open',
    createdAt: '2026-12-10T03:40:00.000Z',
    updatedAt: '2026-12-10T03:40:00.000Z',
    context: {
      ...res.data.context,
      cleanScreenshotPath: '/tmp/point2ai/original.png',
    },
    items: [
      {
        id: 'item_1',
        index: 1,
        note: res.data.items[0]!.note,
        target: res.data.items[0]!.target,
        createdAt: '2026-12-10T03:40:00.000Z',
      },
    ],
    summary: '1 annotation',
  };

  const md = formatBatchMarkdown(batch);
  assert.match(md, /### #1 按钮间距改成 12px/);
  assert.match(md, /button\[data-testid="save"\]/);
  assert.match(md, /src\/Footer\.tsx:42/);
  assert.match(md, /干净参考图\(按需读取\): `\/tmp\/point2ai\/original\.png`/);
});

test('validateSubmitRequest rejects empty items and formats image batch', () => {
  const bad = validateSubmitRequest({
    mode: 'image',
    context: { source: 'capture', width: 100, height: 100 },
    items: [],
    originalImageBase64: 'AA==',
  });
  assert.equal(bad.ok, false);

  const listMd = formatBatchListMarkdown([]);
  assert.equal(listMd, '暂无批注记录。');
});
