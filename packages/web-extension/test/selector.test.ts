import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSubmitRequest, type SubmitWebBatchRequest } from '@point2ai/protocol';
import {
  computeUnionRect,
  normalizeDragRect,
  selectRegionCandidates,
} from '../src/region.js';
import {
  buildBreadcrumb,
  renderWebBatchMarkdownFallback,
  renderWebBatchMarkdownPreview,
  sanitizeOuterHtmlString,
} from '../src/selector.js';

test('sanitizeOuterHtmlString strips scripts, styles, comments, inline handlers, data URLs, and oversized SVG paths', () => {
  const longPath = 'M10 10 '.repeat(20);
  const raw = `
    <div id="hero" onclick="alert(1)" data-test="ok">
      <!-- hidden comment -->
      <script>window.hacked = true;</script>
      <style>.x { color: red; }</style>
      <img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA" alt="logo" />
      <svg viewBox="0 0 24 24"><path d="${longPath}" fill="currentColor"></path></svg>
      <span>Hello   World</span>
    </div>
  `;

  const sanitized = sanitizeOuterHtmlString(raw, 1200);

  assert.equal(sanitized.includes('<script'), false);
  assert.equal(sanitized.includes('<style'), false);
  assert.equal(sanitized.includes('hidden comment'), false);
  assert.equal(sanitized.includes('onclick'), false);
  assert.equal(sanitized.includes('iVBORw0KGgo'), false);
  assert.equal(sanitized.includes('data:…'), true);
  assert.equal(sanitized.includes('d="…"'), true);
  assert.equal(sanitized.includes('<span>Hello World</span>'), true);
});

test('sanitizeOuterHtmlString respects maxLen and appends ellipsis', () => {
  const raw = `<button class="btn">${'a'.repeat(200)}</button>`;
  const sanitized = sanitizeOuterHtmlString(raw, 60);

  assert.equal(sanitized.length <= 60, true);
  assert.equal(sanitized.endsWith('…'), true);
});

test('renderWebBatchMarkdownFallback produces protocol-compliant markdown', () => {
  const req: SubmitWebBatchRequest = {
    mode: 'web',
    context: {
      url: 'http://localhost:3000/dashboard',
      title: 'Dashboard',
      viewport: { width: 1440, height: 900, dpr: 2 },
      userAgent: 'TestBrowser',
    },
    items: [
      {
        note: '按钮右侧内边距太小，建议改成 16px',
        target: {
          kind: 'web',
          selector: 'button.primary',
          breadcrumb: ['body', 'main', 'header', 'button.primary'],
          tagName: 'button',
          rect: { x: 120, y: 48, w: 96, h: 36 },
          textPreview: 'Save Changes',
          computedStyles: {
            display: 'inline-flex',
            padding: '0px 8px',
            'background-color': 'rgb(11, 87, 208)',
          },
          outerHtmlSnippet: '<button class="primary">Save Changes</button>',
          sourceLocation: {
            file: 'src/components/SaveButton.tsx',
            line: 24,
            column: 7,
            componentName: 'SaveButton',
            framework: 'react',
          },
        },
      },
    ],
  };

  const validation = validateSubmitRequest(req);
  assert.equal(validation.ok, true);

  const md = renderWebBatchMarkdownFallback(req);

  assert.equal(md.startsWith('# [point2ai]'), true);
  assert.match(md, /http:\/\/localhost:3000\/dashboard/);
  assert.match(md, /1440×900/);
  assert.match(md, /> 按钮右侧内边距太小，建议改成 16px/);
  assert.match(md, /`button\.primary`/);
  assert.match(md, /`body > main > header > button\.primary`/);
  assert.match(md, /120.*48.*96.*36/);
  assert.match(md, /`Save Changes`/);
  assert.match(md, /`src\/components\/SaveButton\.tsx:24:7`/);
  assert.match(md, /```html\n\s*<button class="primary">Save Changes<\/button>\n\s*```/);
  // Task content precedes metadata/footer.
  assert.ok(md.indexOf('> 按钮右侧内边距太小，建议改成 16px') < md.indexOf('---'));
  // Offline: not persisted, so no batch id / resolve instructions / assets.
  assert.doesNotMatch(md, /resolve/);
  assert.doesNotMatch(md, /__point2ai_pending__/);
  assert.doesNotMatch(md, /无标注页面截图/);
});

test('buildBreadcrumb formats up to 6 ancestor labels cleanly', () => {
  const makeNode = (tagName: string, id = '', classes: string[] = [], parent: Element | null = null) =>
    ({
      tagName,
      id,
      classList: classes,
      parentElement: parent,
    }) as unknown as Element;

  const html = makeNode('HTML');
  const body = makeNode('BODY', '', [], html);
  const app = makeNode('DIV', 'app', [], body);
  const main = makeNode('MAIN', '', ['content-area'], app);
  const section = makeNode('SECTION', '', [], main);
  const form = makeNode('FORM', '', ['checkout-form'], section);
  const div = makeNode('DIV', '', [], form);
  const btn = makeNode('BUTTON', 'submit-btn', ['primary'], div);

  const crumb = buildBreadcrumb(btn);
  assert.deepEqual(crumb, [
    'div#app',
    'main.content-area',
    'section',
    'form.checkout-form',
    'div',
    'button#submit-btn',
  ]);
});

test('renderWebBatchMarkdownPreview generates structured prompt with optional screenshot note', () => {
  const req: SubmitWebBatchRequest = {
    mode: 'web',
    context: {
      url: 'https://example.com/app',
      title: 'Example App',
      viewport: { width: 1280, height: 800, dpr: 2 },
      userAgent: 'test',
    },
    items: [
      {
        note: '把主按钮改成胶囊圆角',
        target: {
          kind: 'web',
          selector: 'button#submit',
          breadcrumb: ['main', 'button#submit'],
          tagName: 'button',
          rect: { x: 100, y: 200, w: 120, h: 40 },
          textPreview: '提交',
          outerHtmlSnippet: '<button id="submit">提交</button>',
        },
      },
    ],
  };

  const withShot = renderWebBatchMarkdownPreview(req, { attachScreenshot: true });
  assert.match(withShot, /> 把主按钮改成胶囊圆角/);
  assert.match(withShot, /`button#submit`/);
  assert.match(withShot, /无标注页面截图/);
  assert.doesNotMatch(withShot, /__point2ai_pending__/);
  assert.doesNotMatch(withShot, /resolve/);

  const withoutShot = renderWebBatchMarkdownPreview(req, { attachScreenshot: false });
  assert.doesNotMatch(withoutShot, /无标注页面截图/);
});

test('normalizeDragRect and computeUnionRect handle reverse drag and connected elements', () => {
  assert.deepEqual(normalizeDragRect(300, 220, 120, 80), { x: 120, y: 80, w: 180, h: 140 });
  assert.deepEqual(
    computeUnionRect([
      { x: 100, y: 50, w: 80, h: 32 },
      { x: 196, y: 54, w: 90, h: 36 },
    ]),
    { x: 100, y: 50, w: 186, h: 40 },
  );
  assert.equal(computeUnionRect([]), undefined);
});

test('selectRegionCandidates locks tight single button over plain wrapper and extracts multi-siblings', () => {
  const viewport = { width: 1280, height: 800 };

  // Wrapper div around single semantic button + inner span -> tight drag picks <button>
  const singleNodes = [
    { id: 1, parentId: null, tagName: 'section', rect: { x: 0, y: 0, w: 1280, h: 780 }, semanticScore: 1 },
    { id: 2, parentId: 1, tagName: 'div', rect: { x: 96, y: 96, w: 128, h: 44 }, semanticScore: 0 },
    { id: 3, parentId: 2, tagName: 'button', rect: { x: 100, y: 100, w: 120, h: 36 }, semanticScore: 5 },
    { id: 4, parentId: 3, tagName: 'span', rect: { x: 112, y: 108, w: 96, h: 20 }, semanticScore: 0 },
  ];
  assert.deepEqual(
    selectRegionCandidates({ x: 92, y: 92, w: 136, h: 52 }, singleNodes, viewport),
    [3],
  );

  // Drag covering two sibling buttons inside generic toolbar -> keeps both semantic buttons, drops generic container
  const multiNodes = [
    { id: 10, parentId: null, tagName: 'div', rect: { x: 40, y: 190, w: 280, h: 60 }, semanticScore: 0 },
    { id: 11, parentId: 10, tagName: 'button', rect: { x: 50, y: 200, w: 100, h: 36 }, semanticScore: 5 },
    { id: 12, parentId: 11, tagName: 'span', rect: { x: 60, y: 208, w: 80, h: 20 }, semanticScore: 0 },
    { id: 13, parentId: 10, tagName: 'button', rect: { x: 170, y: 200, w: 100, h: 36 }, semanticScore: 5 },
  ];
  assert.deepEqual(
    selectRegionCandidates({ x: 42, y: 192, w: 240, h: 52 }, multiNodes, viewport),
    [11, 13],
  );

  // Header container with id covering 12 interactive controls -> selects all 12 controls (not capped at 8, not collapsed to header)
  const navNodes = [
    { id: 100, parentId: null, tagName: 'header', rect: { x: 0, y: 0, w: 1280, h: 52 }, semanticScore: 3 },
    ...Array.from({ length: 12 }, (_, idx) => ({
      id: 101 + idx,
      parentId: 100,
      tagName: 'button',
      rect: { x: 16 + idx * 72, y: 10, w: 64, h: 32 },
      semanticScore: 5,
    })),
  ];
  assert.equal(
    selectRegionCandidates({ x: 8, y: 4, w: 890, h: 44 }, navNodes, viewport).length,
    12,
  );
});
