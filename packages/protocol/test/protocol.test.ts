import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PENDING_ASSET_PATH,
  buildBatchSummary,
  clampRect,
  formatBatchListMarkdown,
  formatBatchMarkdown,
  normalizeRect,
  toDraftBatch,
  validateSubmitRequest,
  type AnnotationBatch,
  type WebAnnotationBatch,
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
  assert.match(md, /^# \[point2ai\] UI 修改任务 · Web 页面 · 共 1 条批注/);
  assert.match(md, /\*\*修改要求：\*\*\n\n> 按钮间距改成 12px/);
  assert.match(md, /button\[data-testid="save"\]/);
  assert.match(md, /src\/Footer\.tsx:42/);
  assert.match(md, /无标注页面截图: `\/tmp\/point2ai\/original\.png`/);
  assert.match(md, /point2ai resolve b_20261210_034000_abcd/);
  // Task content precedes metadata.
  assert.ok(md.indexOf('修改要求') < md.indexOf('批次: `b_20261210_034000_abcd`'));
  // Source location is listed before the selector (locating priority).
  assert.ok(md.indexOf('源码线索') < md.indexOf('选择器'));
});

function makeWebBatch(note: string, outerHtmlSnippet: string): WebAnnotationBatch {
  return {
    id: 'b_x',
    version: 1,
    mode: 'web',
    status: 'resolved',
    createdAt: '2026-12-10T03:40:00.000Z',
    updatedAt: '2026-12-10T03:40:00.000Z',
    context: { url: 'http://localhost/', title: '', viewport: { width: 800, height: 600, dpr: 1 } },
    items: [
      {
        id: 'item_1',
        index: 1,
        note,
        target: {
          kind: 'web',
          selector: 'code.x',
          breadcrumb: [],
          tagName: 'code',
          rect: { x: 0, y: 0, w: 10, h: 10 },
          outerHtmlSnippet,
        },
        createdAt: '2026-12-10T03:40:00.000Z',
      },
    ],
    summary: '',
  };
}

test('formatBatchMarkdown keeps multi-line notes inside a blockquote', () => {
  const md = formatBatchMarkdown(makeWebBatch('第一行要求\n\n- 子项 A\n- 子项 B', '<code></code>'));
  assert.match(md, /> 第一行要求\n>\n> - 子项 A\n> - 子项 B/);
  // Resolved batches do not ask the AI to resolve again.
  assert.doesNotMatch(md, /point2ai resolve/);
});

test('formatBatchMarkdown escapes backticks in DOM and inline values', () => {
  const batch = makeWebBatch('修正代码块', '<code>```js\nconst a = `x`;```</code>');
  batch.items[0]!.target.selector = 'code`x';
  batch.items[0]!.target.textPreview = '`leading';
  const md = formatBatchMarkdown(batch);
  // Fence must be longer than the longest backtick run inside (3) -> 4.
  assert.match(md, /  ````html\n  <code>```js\n  const a = `x`;```<\/code>\n  ````/);
  assert.match(md, /``code`x``/);
  assert.match(md, /`` `leading ``/);
});

test('formatBatchMarkdown renders image batches with visual-first index/crop assets and [x1, y1, x2, y2] coordinates', () => {
  const batch: AnnotationBatch = {
    id: 'b_img',
    version: 1,
    mode: 'image',
    status: 'open',
    createdAt: '2026-12-10T03:40:00.000Z',
    updatedAt: '2026-12-10T03:40:00.000Z',
    context: {
      source: 'capture',
      width: 200,
      height: 100,
      originalImagePath: '/tmp/p2a/original.png',
      indexImagePath: '/tmp/p2a/index.png',
    },
    items: [
      {
        id: 'a',
        index: 1,
        note: '这个图标太小，和 #2 对齐',
        target: {
          kind: 'image',
          shape: 'box',
          px: { x: 10, y: 20, w: 40, h: 20 },
          norm: { x: 0.05, y: 0.2, w: 0.2, h: 0.2 },
          cropPath: '/tmp/p2a/crops/item-1.png',
        },
        createdAt: '2026-12-10T03:40:00.000Z',
      },
      {
        id: 'b',
        index: 2,
        note: '此处高光调淡',
        target: {
          kind: 'image',
          shape: 'point',
          px: { x: 150, y: 50, w: 0, h: 0 },
          norm: { x: 0.75, y: 0.5, w: 0, h: 0 },
          cropPath: '/tmp/p2a/crops/item-2.png',
        },
        createdAt: '2026-12-10T03:40:00.000Z',
      },
    ],
    summary: '',
  };

  const md = formatBatchMarkdown(batch);
  assert.match(md, /200×100 px/);
  assert.match(md, /`\/tmp\/p2a\/index\.png`/);
  assert.match(md, /`\/tmp\/p2a\/original\.png`/);
  assert.match(md, /`\[10, 20, 50, 40\]` px.*`\[5\.0%, 20\.0%, 25\.0%, 40\.0%\]`/);
  assert.match(md, /`\(150, 50\)` px.*`\(75\.0%, 50\.0%\)`/);
  // Visual crop precedes numeric coordinates within each item
  assert.ok(md.indexOf('item-1.png') < md.indexOf('[10, 20, 50, 40]'));
  assert.ok(md.indexOf('item-2.png') < md.indexOf('(150, 50)'));

  const preview = formatBatchMarkdown(batch, { draft: 'preview' });
  assert.doesNotMatch(preview, /\/tmp\/p2a/);
  assert.doesNotMatch(preview, /b_img/);
  assert.match(preview, /（提交后自动生成）/);

  const offline = formatBatchMarkdown(batch, { draft: 'offline' });
  assert.doesNotMatch(offline, /\/tmp\/p2a/);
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

test('toDraftBatch builds clean draft batches and resolves pending assets in preview mode', () => {
  const imgDraft = toDraftBatch({
    mode: 'image',
    context: { source: 'file', sourceLabel: 'mockup.png', width: 400, height: 200 },
    items: [
      { shape: 'box', px: { x: 20, y: 40, w: 100, h: 50 }, note: '  圆角改成 16px  ' },
      { shape: 'point', px: { x: 80, y: 60, w: 0, h: 0 }, note: '  点选调整颜色  ' },
      { shape: 'point', px: { x: 10, y: 10, w: 0, h: 0 }, note: '   ' },
    ],
  });
  assert.equal(imgDraft.context.originalImagePath, PENDING_ASSET_PATH);
  assert.equal(imgDraft.context.indexImagePath, PENDING_ASSET_PATH);
  assert.equal(imgDraft.items.length, 2);
  assert.equal(imgDraft.items[0]?.target.cropPath, PENDING_ASSET_PATH);
  assert.equal(imgDraft.items[1]?.target.cropPath, PENDING_ASSET_PATH);

  const imgPreview = formatBatchMarkdown(imgDraft, { draft: 'preview' });
  assert.doesNotMatch(imgPreview, new RegExp(PENDING_ASSET_PATH));
  assert.match(imgPreview, /> 圆角改成 16px/);
  assert.match(imgPreview, /（提交后自动生成）/);

  const webNoShot = toDraftBatch({
    mode: 'web',
    context: { url: 'https://example.com', title: 'Ex', viewport: { width: 1200, height: 800, dpr: 1 } },
    items: [
      {
        note: '对齐边距',
        target: {
          kind: 'web',
          selector: 'main > button',
          breadcrumb: ['main', 'button'],
          tagName: 'button',
          rect: { x: 0, y: 0, w: 80, h: 32 },
          outerHtmlSnippet: '<button>OK</button>',
        },
      },
    ],
    attachScreenshot: false,
  });
  assert.equal(webNoShot.context.cleanScreenshotPath, undefined);
});

test('formatBatchMarkdown honors resolveHint override and null omission', () => {
  const batch = makeWebBatch('更新配色', '<div/>');
  batch.status = 'open';

  const omitted = formatBatchMarkdown(batch, { resolveHint: null });
  assert.doesNotMatch(omitted, /闭环:/);

  const custom = formatBatchMarkdown(batch, { resolveHint: 'CUSTOM_DONE_HOOK' });
  assert.match(custom, /CUSTOM_DONE_HOOK/);
  assert.doesNotMatch(custom, /point2ai resolve/);
});

test('web region selections and reference-only items validate and render cleanly', () => {
  const res = validateSubmitRequest({
    mode: 'web',
    context: {
      url: 'http://localhost:3000/toolbar',
      title: 'Toolbar',
      viewport: { width: 1280, height: 800, dpr: 2 },
    },
    items: [
      {
        note: '   ',
        target: {
          kind: 'web',
          selector: 'button.primary',
          breadcrumb: ['header', 'div.actions', 'button.primary'],
          tagName: 'button',
          rect: { x: 10, y: 20, w: 200, h: 40 },
          selectionRect: { x: 4, y: 14, w: 212, h: 52 },
          outerHtmlSnippet: '<button class="primary">Save</button>',
          sourceLocation: { file: 'src/Toolbar.tsx', line: 15, componentName: 'ToolbarActions' },
          references: [
            {
              selector: 'button.primary',
              breadcrumb: ['div.actions', 'button.primary'],
              tagName: 'button',
              rect: { x: 10, y: 20, w: 92, h: 40 },
              textPreview: 'Save',
              outerHtmlSnippet: '<button class="primary">Save</button>',
              sourceLocation: { file: 'src/Toolbar.tsx', line: 15, componentName: 'SaveButton' },
            },
            {
              selector: 'button.secondary',
              breadcrumb: ['div.actions', 'button.secondary'],
              tagName: 'button',
              rect: { x: 112, y: 20, w: 98, h: 40 },
              textPreview: 'Cancel',
              outerHtmlSnippet: '<button class="secondary">Cancel</button>',
            },
          ],
        },
      },
    ],
  });

  assert.equal(res.ok, true);
  if (!res.ok || res.data.mode !== 'web') return;

  const draft = toDraftBatch({
    mode: 'web',
    context: res.data.context,
    items: res.data.items,
    attachScreenshot: false,
  });
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0]?.note, '');

  const summary = buildBatchSummary(draft);
  assert.deepEqual(summary.previewNotes, ['引用组件 ToolbarActions']);

  const md = formatBatchMarkdown(draft, { draft: 'offline' });
  assert.match(md, /\*\*组件引用（无附加修改说明）：\*\*/);
  assert.doesNotMatch(md, /\*\*修改要求：\*\*/);
  assert.match(md, /框选范围: x 4, y 14, 宽 212, 高 52/);
  assert.match(md, /包含组件引用（共 2 个）/);
  assert.match(md, /button\.primary/);
  assert.match(md, /button\.secondary/);
});

test('image and web arrow move annotations validate empty notes and format displacement vectors', () => {
  const imgRes = validateSubmitRequest({
    mode: 'image',
    context: { source: 'capture', width: 1000, height: 500 },
    items: [
      {
        note: '   ',
        target: {
          kind: 'image',
          shape: 'arrow',
          px: { x: 200, y: 100, w: 300, h: 50 },
          arrow: { from: { x: 200, y: 150 }, to: { x: 500, y: 100 } },
        },
      },
    ],
    originalImageBase64: 'AA==',
  });
  assert.equal(imgRes.ok, true);
  if (!imgRes.ok || imgRes.data.mode !== 'image') return;

  const draft = toDraftBatch({
    mode: 'image',
    context: imgRes.data.context,
    items: imgRes.data.items.map((it) => ({
      note: it.note,
      shape: it.target.shape,
      px: it.target.px,
      arrow: it.target.arrow,
    })),
  });
  assert.equal(draft.items.length, 1);
  const imgMd = formatBatchMarkdown(draft, { draft: 'preview' });
  assert.match(imgMd, /`\(200, 150\) → \(500, 100\)` px · 位移 `Δx \+300, Δy -50` px/);

  const webRes = validateSubmitRequest({
    mode: 'web',
    context: { url: 'http://localhost:3000/', title: 'App', viewport: { width: 1280, height: 800, dpr: 2 } },
    items: [
      {
        note: '',
        target: {
          kind: 'web',
          selector: 'button#cta',
          breadcrumb: ['header', 'button#cta'],
          tagName: 'button',
          rect: { x: 100, y: 40, w: 80, h: 32 },
          outerHtmlSnippet: '<button id="cta">Go</button>',
          move: { from: { x: 140, y: 56 }, to: { x: 420, y: 56 }, destinationSelector: 'div.header-right' },
        },
      },
    ],
  });
  assert.equal(webRes.ok, true);
  if (!webRes.ok || webRes.data.mode !== 'web') return;

  const webMd = formatBatchMarkdown(
    toDraftBatch({ mode: 'web', context: webRes.data.context, items: webRes.data.items }),
    { draft: 'offline' },
  );
  assert.match(webMd, /`\(140, 56\) → \(420, 56\)` CSS px · 位移 `Δx \+280, Δy 0` CSS px/);
  assert.match(webMd, /`div\.header-right`/);
});
