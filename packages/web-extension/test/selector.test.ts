import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSubmitRequest, type SubmitWebBatchRequest } from '@point2ai/protocol';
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

  assert.equal(md.includes('## [point2ai] Web 批注 (`offline`)'), true);
  assert.equal(md.includes('- 页面: http://localhost:3000/dashboard (Dashboard)'), true);
  assert.equal(md.includes('- 视口: 1440x900 (DPR 2)'), true);
  assert.equal(md.includes('### #1 按钮右侧内边距太小，建议改成 16px'), true);
  assert.equal(
    md.includes('- 定位: `button.primary` (`body > main > header > button.primary`)'),
    true,
  );
  assert.equal(md.includes('- 位置尺寸: `x:120, y:48, w:96, h:36`'), true);
  assert.equal(md.includes('- 文本预览: "Save Changes"'), true);
  assert.equal(
    md.includes('- 源码线索: `src/components/SaveButton.tsx:24:7` (SaveButton) [react]'),
    true,
  );
  assert.equal(md.includes('- 局部 DOM: `<button class="primary">Save Changes</button>`'), true);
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
  assert.match(withShot, /`待提交预览`/);
  assert.match(withShot, /### #1 把主按钮改成胶囊圆角/);
  assert.match(withShot, /`button#submit`/);
  assert.match(withShot, /提交后自动截取无标注页面原图/);

  const withoutShot = renderWebBatchMarkdownPreview(req, { attachScreenshot: false });
  assert.doesNotMatch(withoutShot, /干净参考图/);
});
