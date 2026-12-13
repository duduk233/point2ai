import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { BatchStore, encodePng } from '@point2ai/hub';

const REAL_DSH_TOOLS =
  '/opt/homebrew/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-tools/lib/index.js';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-tools') {
      if (existsSync(REAL_DSH_TOOLS)) {
        return { shortCircuit: true, url: pathToFileURL(REAL_DSH_TOOLS).href };
      }
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export function defineTool(opts){return opts;}',
      };
    }
    return nextResolve(specifier, context);
  },
});

const { createDshHandler, registerPoint2aiTools } = await import('../dist/index.js');
const {
  appendBatchToDraft,
  buildLiveImagePreviewMarkdown,
  clearImageDraft,
  DEFAULT_ANNOTATED_IMAGE_CAPTION,
  deliverAnnotatedImageToDshSession,
  deliverToDshSession,
  findDshImageLightbox,
  getImageDraft,
  isDshImageLightboxNode,
  resolveCurrentSessionId,
  saveImageDraft,
} = await import('../src/client/lightbox-utils.ts');

function makeMockRes() {
  let statusCode = 200;
  const headers = {};
  const chunks = [];
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      cb();
    },
  });
  res.statusCode = 200;
  Object.defineProperty(res, 'statusCode', {
    get: () => statusCode,
    set: (v) => {
      statusCode = v;
    },
  });
  res.setHeader = (k, v) => {
    headers[String(k).toLowerCase()] = String(v);
  };
  res.headersSent = false;
  return {
    res,
    get status() {
      return statusCode;
    },
    headers,
    get body() {
      return Buffer.concat(chunks);
    },
  };
}

test('dsh host tools and webServer API routes serve batches, clean PNG assets, and block traversal', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-dsh-test-'));
  try {
    const store = new BatchStore({ homeDir, maxBatches: 10 });
    const png = encodePng(12, 12, 2, new Uint8Array(12 * 12 * 3).fill(180));
    const saved = await store.saveBatch({
      mode: 'image',
      context: { source: 'capture', sourceLabel: 'dsh-test.png', width: 12, height: 12 },
      items: [
        {
          note: '按钮边距太窄',
          target: {
            kind: 'image',
            shape: 'box',
            px: { x: 2, y: 2, w: 6, h: 6 },
            norm: { x: 0.16, y: 0.16, w: 0.5, h: 0.5 },
          },
        },
      ],
      originalImageBase64: png.toString('base64'),
    });

    const tools = [];
    registerPoint2aiTools({ tools: { register: (t) => tools.push(t) } }, store);
    assert.deepEqual(
      tools.map((t) => t.name),
      ['point2ai_get_latest', 'point2ai_list_batches', 'point2ai_get_batch', 'point2ai_resolve_batch'],
    );

    const latestRes = await tools[0].execute({ onlyOpen: true }, {});
    assert.equal(latestRes.found, true);
    assert.match(latestRes.markdown, /按钮边距太窄/);

    const handler = createDshHandler({
      store,
      hubPort: 14299,
    });

    // GET /point2ai/api/status
    const statusReq = Readable.from([]);
    statusReq.method = 'GET';
    statusReq.url = '/point2ai/api/status';
    const statusMock = makeMockRes();
    await handler(statusReq, statusMock.res);
    assert.equal(statusMock.status, 200);
    const statusJson = JSON.parse(statusMock.body.toString('utf8'));
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.openCount, 1);
    assert.equal(statusJson.totalCount, 1);

    // GET /point2ai/api/batches
    const listReq = Readable.from([]);
    listReq.method = 'GET';
    listReq.url = '/point2ai/api/batches';
    const listMock = makeMockRes();
    await handler(listReq, listMock.res);
    assert.equal(listMock.status, 200);
    const listJson = JSON.parse(listMock.body.toString('utf8'));
    assert.equal(listJson.batches.length, 1);
    assert.equal(listJson.openCount, 1);
    assert.ok(listJson.batches[0].assets.originalUrl);
    assert.equal(listJson.batches[0].assets.cropUrls.length, 1);

    // GET clean crop PNG
    const cropReq = Readable.from([]);
    cropReq.method = 'GET';
    cropReq.url = listJson.batches[0].assets.cropUrls[0];
    const cropMock = makeMockRes();
    await handler(cropReq, cropMock.res);
    assert.equal(cropMock.status, 200);
    assert.equal(cropMock.headers['content-type'], 'image/png');
    assert.equal(cropMock.body.subarray(0, 4).toString('hex'), '89504e47');

    // Traversal guard
    const evilReq = Readable.from([]);
    evilReq.method = 'GET';
    evilReq.url = `/point2ai/api/batches/${saved.batch.id}/assets/..%2F..%2Findex.json`;
    const evilMock = makeMockRes();
    await handler(evilReq, evilMock.res);
    assert.equal(evilMock.status, 400);

    // POST /point2ai/api/batches (from in-lightbox annotator)
    const postPayload = JSON.stringify({
      mode: 'image',
      context: { source: 'file', sourceLabel: 'lightbox.png', width: 12, height: 12 },
      items: [
        {
          note: '弹窗标题居中对齐',
          target: {
            kind: 'image',
            shape: 'box',
            px: { x: 1, y: 1, w: 6, h: 4 },
            norm: { x: 0.08, y: 0.08, w: 0.5, h: 0.33 },
          },
        },
      ],
      originalImageBase64: png.toString('base64'),
    });
    const postReq = Readable.from([postPayload]);
    postReq.method = 'POST';
    postReq.url = '/point2ai/api/batches';
    const postMock = makeMockRes();
    await handler(postReq, postMock.res);
    assert.equal(postMock.status, 201);
    const postJson = JSON.parse(postMock.body.toString('utf8'));
    assert.equal(postJson.ok, true);
    assert.match(postJson.markdown, /弹窗标题居中对齐/);

    // Resolve via tool
    const resolved = await tools[3].execute({ id: saved.batch.id }, {});
    assert.equal(resolved.resolved, true);
    assert.equal(resolved.status, 'resolved');
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('appendBatchToDraft appends cleanly to non-empty composer drafts', () => {
  assert.equal(appendBatchToDraft('', '## [point2ai]'), '## [point2ai]');
  assert.equal(
    appendBatchToDraft('请帮我修改这个弹窗：  ', '## [point2ai]'),
    '请帮我修改这个弹窗：\n\n## [point2ai]',
  );
});

test('buildLiveImagePreviewMarkdown renders structured live preview and draft cache persists per image', () => {
  const md = buildLiveImagePreviewMarkdown(
    { sourceLabel: 'preview.png', width: 800, height: 600 },
    [
      {
        id: 'a1',
        shape: 'box',
        px: { x: 100, y: 200, w: 80, h: 40 },
        note: '按钮圆角改成 20px',
      },
      {
        id: 'a2',
        shape: 'point',
        px: { x: 400, y: 300, w: 0, h: 0 },
        note: '',
      },
    ],
  );
  assert.match(md, /> 按钮圆角改成 20px/);
  assert.match(md, /100.*200.*80.*40/);
  assert.doesNotMatch(md, /__point2ai_pending__/);
  assert.doesNotMatch(md, /批注 2/);

  saveImageDraft('img://1', [{ id: 'a1', shape: 'box', px: { x: 1, y: 2, w: 3, h: 4 }, note: 'test' }]);
  assert.equal(getImageDraft('img://1').length, 1);
  clearImageDraft('img://1');
  assert.equal(getImageDraft('img://1').length, 0);
});

test('isDshImageLightboxNode and findDshImageLightbox ignore own dialogs and tiny icons', () => {
  const prevHtmlElement = globalThis.HTMLElement;
  class MockHtmlElement {
    constructor(opts = {}) {
      this.attrs = new Map(Object.entries(opts.attrs || {}));
      this.classes = new Set(opts.classes || []);
      this.classList = { contains: (c) => this.classes.has(c) };
      this.img = opts.img ?? null;
      this.buttons = opts.buttons ?? [];
      this.dialogs = opts.dialogs ?? [];
    }
    getAttribute(name) {
      return this.attrs.get(name) ?? null;
    }
    hasAttribute(name) {
      return this.attrs.has(name);
    }
    querySelector(sel) {
      if (sel === 'img') return this.img;
      if (sel === 'button') return this.buttons[0] ?? null;
      return null;
    }
    querySelectorAll(sel) {
      if (sel === 'button') return this.buttons;
      if (sel === '[role="dialog"][aria-modal="true"]') return this.dialogs;
      return [];
    }
  }

  globalThis.HTMLElement = MockHtmlElement;
  try {
    const makeImg = (src, w, h) => ({
      getAttribute: (k) => (k === 'src' ? src : null),
      naturalWidth: w,
      naturalHeight: h,
      clientWidth: w,
      clientHeight: h,
    });

    const ownDialog = new MockHtmlElement({
      classes: ['p2a-dsh-modal-mask'],
      attrs: { role: 'dialog', 'aria-modal': 'true' },
      img: makeImg('/a.png', 400, 300),
      buttons: [{}],
    });
    const tinyAvatarDialog = new MockHtmlElement({
      attrs: { role: 'dialog', 'aria-modal': 'true' },
      img: makeImg('/avatar.png', 24, 24),
      buttons: [{}],
    });
    const realLightbox = new MockHtmlElement({
      attrs: { role: 'dialog', 'aria-modal': 'true' },
      img: makeImg('/full.png', 800, 600),
      buttons: [{}],
    });

    assert.equal(isDshImageLightboxNode(ownDialog), false);
    assert.equal(isDshImageLightboxNode(tinyAvatarDialog), false);
    assert.equal(isDshImageLightboxNode(realLightbox), true);

    const mockDoc = new MockHtmlElement({
      dialogs: [ownDialog, tinyAvatarDialog, realLightbox],
    });
    assert.equal(findDshImageLightbox(mockDoc), realLightbox);
  } finally {
    if (prevHtmlElement === undefined) {
      delete globalThis.HTMLElement;
    } else {
      globalThis.HTMLElement = prevHtmlElement;
    }
  }
});

test('deliverToDshSession writes into active session input and optionally returns to conversation', async () => {
  let currentSession = 'sess-1';
  let draftValue = '现有上下文：';
  let submittedCount = 0;
  const selectedPanels = [];

  const ctx = {
    sessions: {
      list: { getSnapshot: () => ({ current: currentSession }) },
      scope: (id) => (id === 'sess-1' ? { id } : undefined),
    },
    conversation: {
      input: {
        for: (actx) =>
          actx && actx.id === 'sess-1'
            ? {
                state: { getSnapshot: () => ({ draft: draftValue }) },
                setDraft: (next) => {
                  draftValue = next;
                },
                submit: () => {
                  submittedCount += 1;
                },
              }
            : undefined,
      },
    },
    layout: {
      selectPanel: (panelId) => {
        selectedPanels.push(panelId);
      },
    },
  };

  const okRes = deliverToDshSession(ctx, '## [point2ai]\n\n> 改大按钮', true, {
    returnToConversation: true,
  });
  assert.deepEqual(okRes, { ok: true });
  assert.equal(draftValue, '现有上下文：\n\n## [point2ai]\n\n> 改大按钮');
  assert.deepEqual(selectedPanels, [null]);

  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(submittedCount, 1);

  currentSession = undefined;
  assert.deepEqual(deliverToDshSession(ctx, '## [point2ai]', false), {
    ok: false,
    reason: 'no-session',
  });

  currentSession = 'sess-1';
  ctx.conversation.input.for = () => {
    throw new Error('session scope unavailable');
  };
  assert.deepEqual(deliverToDshSession(ctx, '## [point2ai]', false), {
    ok: false,
    reason: 'no-input',
  });
});

test('deliverAnnotatedImageToDshSession attaches PNG draft, sets caption only when empty, and cleans up on busy', async () => {
  let currentSession = 'sess-1';
  let draftValue = '';
  let attachedIds = [];
  let submittedCount = 0;
  const releasedIds = [];
  const createdFiles = [];
  const selectedPanels = [];
  let acceptAttach = true;

  const ctx = {
    sessions: {
      list: { getSnapshot: () => ({ current: currentSession }) },
      scope: (id) => (id === 'sess-1' ? { id } : undefined),
    },
    conversation: {
      createDrafts: (sessionId, files) => {
        createdFiles.push({ sessionId, count: files.length, name: files[0]?.name, type: files[0]?.type });
        return files.map((_, idx) => ({ id: `att-${createdFiles.length}-${idx}` }));
      },
      releaseDraftAttachment: (id) => {
        releasedIds.push(id);
      },
      input: {
        for: (actx) =>
          actx && actx.id === 'sess-1'
            ? {
                state: { getSnapshot: () => ({ draft: draftValue }) },
                setDraft: (next) => {
                  draftValue = next;
                },
                addAttachments: (ids) => {
                  if (!acceptAttach) return false;
                  attachedIds = [...attachedIds, ...ids];
                  return true;
                },
                submit: () => {
                  submittedCount += 1;
                },
              }
            : undefined,
      },
    },
    layout: {
      selectPanel: (panelId) => {
        selectedPanels.push(panelId);
      },
    },
  };

  const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
  const okRes = deliverAnnotatedImageToDshSession(
    ctx,
    { blob, fileName: 'annotated-demo.png' },
    true,
    { returnToConversation: true },
  );
  assert.deepEqual(okRes, { ok: true });
  assert.equal(attachedIds.length, 1);
  assert.equal(createdFiles[0].name, 'annotated-demo.png');
  assert.equal(createdFiles[0].type, 'image/png');
  assert.equal(draftValue, DEFAULT_ANNOTATED_IMAGE_CAPTION);
  assert.deepEqual(selectedPanels, [null]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(submittedCount, 1);

  // Existing draft is preserved instead of overwritten
  draftValue = '已有手动输入说明';
  const okKeepDraft = deliverAnnotatedImageToDshSession(
    ctx,
    { blob, fileName: 'annotated-demo.png' },
    false,
  );
  assert.deepEqual(okKeepDraft, { ok: true });
  assert.equal(draftValue, '已有手动输入说明');

  // Busy composer rejects attachments and releases staged draft
  acceptAttach = false;
  const busyRes = deliverAnnotatedImageToDshSession(
    ctx,
    { blob, fileName: 'annotated-demo.png' },
    false,
  );
  assert.deepEqual(busyRes, { ok: false, reason: 'busy' });
  assert.equal(releasedIds.length, 1);

  // Missing session
  currentSession = undefined;
  assert.deepEqual(
    deliverAnnotatedImageToDshSession(ctx, { blob, fileName: 'annotated-demo.png' }, false),
    { ok: false, reason: 'no-session' },
  );
});

test('dsh client bundle registers sidebar.panellist + main panel and leaves composer left empty', async () => {
  const clientJsPath = new URL('../dist/client.js', import.meta.url);
  const code = await fs.readFile(clientJsPath, 'utf8');
  const prevWindow = globalThis.window;
  let loadedModule = null;

  globalThis.window = {
    __ModuleLoader__: {
      load(mod) {
        loadedModule = mod;
      },
    },
  };

  try {
    new Function(code)();
    assert.ok(loadedModule);
    assert.equal(loadedModule.id, 'dsh-plugin-point2ai');

    const plugin = loadedModule.factory((dep) => {
      if (dep === 'react') {
        return {
          createElement: () => null,
          useState: (v) => [v, () => {}],
          useEffect: () => {},
          useCallback: (fn) => fn,
        };
      }
      if (dep === 'react-dom') {
        return { createPortal: () => null };
      }
      throw new Error(`Unexpected require: ${dep}`);
    });

    assert.deepEqual(plugin.inject, ['slots', 'layout', 'sessions', 'conversation']);

    const registeredSlots = [];
    const effects = [];
    plugin.apply({
      effect(fn, label) {
        effects.push({ fn, label });
      },
      slots: {
        inject(slotName, factoryFn) {
          factoryFn();
          return slotName;
        },
        register(meta, component) {
          registeredSlots.push({ meta, component });
          return meta;
        },
      },
      sessions: { list: { getSnapshot: () => ({ current: undefined }) }, scope: () => undefined },
      conversation: { input: { for: () => undefined } },
      layout: { selectPanel: () => {} },
    });

    assert.deepEqual(
      registeredSlots.map((s) => ({
        name: s.meta.name,
        id: s.meta.id,
        key: s.meta.key,
        label: s.meta.label,
      })),
      [
        { name: 'main', id: undefined, key: 'point2ai', label: undefined },
        { name: 'sidebar.panellist', id: 'point2ai', key: undefined, label: '批注记录' },
      ],
    );
    assert.equal(
      registeredSlots.some((s) => s.meta.name === 'conversation.input.left'),
      false,
    );
    assert.ok(effects.length >= 2);
    assert.match(code, /data-ds-dark-theme/);
    assert.match(code, /data-ds-theme-source/);
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});

test('resolveCurrentSessionId and delivery helpers support DSH v0.3 retainedBy.mainView and uploadImages=false', async () => {
  assert.equal(resolveCurrentSessionId(undefined), undefined);
  assert.equal(resolveCurrentSessionId({ current: 'legacy-1' }), 'legacy-1');
  assert.equal(
    resolveCurrentSessionId({
      ids: ['s1', 's2'],
      byId: {
        s1: { id: 's1', retainedBy: { recent: 1 } },
        s2: { id: 's2', retainedBy: { mainView: 1 } },
      },
    }),
    's2',
  );
  // Retained subagent fallback present in byId but absent from ids
  assert.equal(
    resolveCurrentSessionId({
      ids: ['s1'],
      byId: {
        s1: { id: 's1', retainedBy: {} },
        'sub-1': { id: 'sub-1', retainedBy: { mainView: 1 } },
      },
    }),
    'sub-1',
  );
  assert.equal(
    resolveCurrentSessionId({
      ids: ['s1'],
      byId: { s1: { id: 's1', retainedBy: { mainView: 0 } } },
    }),
    undefined,
  );

  let draftValue = '';
  const createDraftCalls = [];
  const attachedIds = [];
  const selectedPanels = [];
  const ctx = {
    sessions: {
      list: {
        getSnapshot: () => ({
          ids: ['s1', 's2'],
          byId: {
            s1: { id: 's1', retainedBy: {} },
            s2: { id: 's2', retainedBy: { mainView: 1 } },
          },
        }),
      },
      scope: (id) => (id === 's2' ? { id } : undefined),
    },
    conversation: {
      createDrafts: (sessionId, files, uploadImages) => {
        createDraftCalls.push({ sessionId, count: files.length, uploadImages });
        return [{ id: 'att-v03-1' }];
      },
      input: {
        for: (actx) =>
          actx && actx.id === 's2'
            ? {
                state: { getSnapshot: () => ({ draft: draftValue }) },
                setDraft: (next) => {
                  draftValue = next;
                },
                addAttachments: (ids) => {
                  attachedIds.push(...ids);
                  return true;
                },
              }
            : undefined,
      },
    },
    layout: {
      selectPanel: (panelId) => selectedPanels.push(panelId),
    },
  };

  const textRes = deliverToDshSession(ctx, '## [point2ai]\n\n> v0.3 text', false, {
    returnToConversation: true,
  });
  assert.deepEqual(textRes, { ok: true });
  assert.equal(draftValue, '## [point2ai]\n\n> v0.3 text');
  assert.deepEqual(selectedPanels, [null]);

  const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
  const imgRes = deliverAnnotatedImageToDshSession(
    ctx,
    { blob, fileName: 'v03.png' },
    false,
    { returnToConversation: true },
  );
  assert.deepEqual(imgRes, { ok: true });
  assert.deepEqual(attachedIds, ['att-v03-1']);
  assert.deepEqual(createDraftCalls, [{ sessionId: 's2', count: 1, uploadImages: false }]);
});

test('package.json declares DSH v0.3 compatibility and omits removed client-runtime inject', async () => {
  const pkgPath = new URL('../package.json', import.meta.url);
  const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
  assert.equal(typeof pkg.engines?.dsh, 'string');
  assert.match(pkg.engines.dsh, /<0\.4\.0/);
  assert.match(pkg.peerDependencies?.['@deepseek-ai/dsh-tools'] ?? '', /0\.3\.0/);
  assert.equal(pkg.dsh?.client?.inject?.includes('@deepseek-ai/dsh-client-runtime'), false);
});
