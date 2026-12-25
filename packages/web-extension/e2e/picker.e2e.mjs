import assert from 'node:assert/strict';
import test from 'node:test';
import { sleep, waitFor } from './browser.mjs';
import { setup, ui } from './harness.mjs';

test('annotating a page', async (t) => {
  const { browser, worker, startHub, openPage } = await setup(t);
  const page = await openPage('/?session_token=url-secret-0');
  await page.focus();
  let prompt = '';

  await t.test('the first right-click on a page already knows its target', async () => {
    const ok = await page.rect(`document.querySelector('.ok')`);
    await page.rightClick(ok.cx, ok.cy);
    await page.inject();
    await page.message({ type: 'POINT2AI_ANNOTATE_CONTEXT_TARGET' });
    await page.waitForText('.p2a-chip', /button\.ok/);
    assert.equal(await page.eval(`${ui('.p2a-popover')}.classList.contains('open')`), true);
    await page.key('Escape', 'Escape', 27);
    await page.waitForText('[data-action="submit"]', /^Copy/);
  });

  await t.test('area selection takes both buttons', async () => {
    await page.key('b', 'KeyB', 66);
    const ok = await page.rect(`document.querySelector('.ok')`);
    const sec = await page.rect(`document.querySelector('.sec')`);
    await page.drag(ok.x - 6, ok.y - 6, sec.x + sec.w + 6, sec.y + sec.h + 6);
    assert.match(await page.text('.p2a-chip'), /^2 components selected/);
    await page.note('Use a 16px gap');
    await page.eval('window.scrollTo(0, 150)');
    await sleep(200);
  });

  await t.test('elements inside Shadow DOM and iframes can be picked without clicking them', async () => {
    await page.key('p', 'KeyP', 80);
    await page.clickOn(`document.querySelector('#xb').shadowRoot.querySelector('button')`);
    assert.match(await page.text('.p2a-chip'), /shadow-inner/);
    await page.note('Make it blue');

    await page.eval(`document.getElementById('fr').contentDocument.getElementById('inner')
      .addEventListener('click', () => { window.innerClicked = true; })`);
    const frame = await page.rect(`document.getElementById('fr')`);
    const inner = await page.rect(
      `document.getElementById('fr').contentDocument.getElementById('inner')`,
    );
    await page.click(frame.x + 1 + inner.cx, frame.y + 1 + inner.cy);
    assert.match(await page.text('.p2a-chip'), /inner/);
    assert.equal(await page.eval('window.innerClicked === true'), false);
    await page.note('Make it larger');
  });

  await t.test('typed and embedded secrets stay out of the prompt', async () => {
    await page.eval(`document.querySelector('.pw').value = 'typed-secret-3';
      document.querySelector('.pw').setAttribute('value', 'typed-secret-4')`);
    const form = await page.rect(`document.querySelector('.login')`);
    await page.click(form.x + form.w - 8, form.cy);
    assert.match(await page.text('.p2a-chip'), /form\.login/);
    await page.note('Add a label');
  });

  await t.test('copying hands over exactly what the preview shows', async () => {
    await page.press('preview');
    const preview = await waitFor(() => page.eval(`${ui('.p2a-preview-code')}?.textContent`));
    await page.press('preview-copy');
    assert.equal(await page.copied(), preview);
    const snackbar = await page.rect(ui('.p2a-snackbar'));
    assert.equal(
      await page.eval(`${ui('.p2a-snackbar')}.contains(
        document.getElementById('point2ai-shadow-host').shadowRoot
          .elementFromPoint(${snackbar.cx}, ${snackbar.cy}))`),
      true,
      'the confirmation is not hidden behind the dialog',
    );
    await page.eval('delete document.documentElement.dataset.copied');
    await page.press('preview-back');
    await page.press('submit');
    prompt = await page.copied();
    assert.equal(prompt, preview);
    await page.waitForText('.p2a-snackbar', /Copied 4 annotations/);
    assert.equal(
      await page.eval(`document.documentElement.hasAttribute('data-point2ai-picking')`),
      false,
    );
  });

  await t.test('the prompt locates every target and carries no secrets', () => {
    assert.doesNotMatch(prompt, /secret-\d/);
    assert.match(prompt, /name="csrf"/);
    assert.match(prompt, /step=2/);
    assert.doesNotMatch(prompt, /Attachments and metadata|point2ai resolve/);
    assert.match(prompt, /Common parent: .*gap: 4px/);
    assert.match(prompt, /1→2 horizontal 4/);
    assert.match(prompt, /iframe `[^`]*#fr`/);
    assert.match(prompt, /Shadow DOM `[^`]*#xb`/);
    const selection = Number(/Selected area: x -?\d+, y (-?\d+)/.exec(prompt)?.[1]);
    const element = Number(/Viewport position: x -?\d+, y (-?\d+)/.exec(prompt)?.[1]);
    assert.ok(Math.abs(selection - element) <= 8, 'both use the same scroll position');
  });

  await t.test('the last batch can be restored and submitted once the Hub is up', async () => {
    await page.clickOn(ui('.p2a-snackbar-action'));
    await page.waitForText('.p2a-hud-list-btn', /^4 marked/);
    const hub = await startHub();
    await page.eval(`window.dispatchEvent(new Event('focus'))`);
    await page.waitForText('[data-action="submit"]', /^Submit/);
    await page.submitShortcut();
    const saved = await waitFor(() => hub.store.getLatest());
    assert.equal(saved.items.length, 4);
    assert.equal(saved.locale, 'en');
    assert.doesNotMatch(JSON.stringify(saved), /secret-\d/);
  });

  await t.test('page scripts cannot read annotations unless WebMCP is turned on', async () => {
    const answered = await page.eval(`new Promise((resolve) => {
      document.addEventListener('point2ai:webmcp-response', () => resolve(true), { once: true });
      document.dispatchEvent(new CustomEvent('point2ai:webmcp-request', {
        detail: { requestId: 'x', action: 'get_annotations' },
      }));
      setTimeout(() => resolve(false), 400);
    })`);
    assert.equal(answered, false);
  });

  const strict = await openPage('/?csp');
  const popup = await browser.open(`${worker.origin}/popup.html`, { background: true });

  await t.test('the popup starts the picker', async () => {
    await strict.focus();
    const res = await popup.eval(
      `chrome.runtime.sendMessage({ type: 'TOGGLE_PICKER_FROM_POPUP' })`,
    );
    assert.deepEqual(res, { ok: true, active: true });
    await strict.stubClipboard();
  });

  await t.test('React 19 stacks resolve to the original file despite a strict CSP', async () => {
    await strict.key('p', 'KeyP', 80);
    await strict.clickOn(`document.getElementById('react-pay')`);
    await strict.waitForText('.p2a-source-line', /PayButton\.js:9 \(PayButton\)/);
    await strict.note('Make it green');
  });

  await t.test('clearing can be undone and Space activates a focused button', async () => {
    await strict.press('toggle-more');
    await strict.press('hud-clear');
    await strict.clickOn(ui('.p2a-snackbar-action'));
    await strict.waitForText('.p2a-hud-list-btn', /^1 marked/);
    await strict.eval(`${ui('[data-action="preview"]')}.focus({ focusVisible: true })`);
    await strict.key(' ', 'Space', 32);
    assert.equal(await strict.eval(`${ui('.p2a-preview-backdrop')}.hidden`), false);
  });

  await t.test('switching the language changes the popup, the toolbar and the prompt', async () => {
    await popup.eval(`(() => {
      const select = document.getElementById('locale-select');
      select.value = 'zh';
      select.dispatchEvent(new Event('change'));
    })()`);
    await waitFor(() =>
      popup.eval(`document.getElementById('toggle-picker-btn').textContent.startsWith('开启页面拾取')`),
    );
    const zh = await openPage('/?zh');
    await zh.focus();
    await zh.inject();
    await zh.message({ type: 'POINT2AI_TOGGLE', initialMode: 'element' });
    await zh.waitForText('[data-mode="arrow"]', /^箭头/);
    await zh.clickOn(`document.querySelector('.ok')`);
    await zh.note('圆角加大');
    await zh.press('toggle-more');
    await zh.press('copy');
    assert.match(await zh.copied(), /UI 修改任务 · Web 页面 · 共 1 条批注/);
  });
});

test('submitting attaches an unmarked screenshot', async (t) => {
  const { startHub, openPage } = await setup(t, { allUrls: true });
  const hub = await startHub();
  const page = await openPage('/');
  await page.focus();
  await page.inject();
  await page.message({ type: 'POINT2AI_TOGGLE', initialMode: 'element' });
  await page.waitForText('[data-action="submit"]', /^Submit/);
  await page.clickOn(`document.querySelector('.ok')`);
  await page.note('Rounder');
  await page.submitShortcut();
  const saved = await waitFor(() => hub.store.getLatest());
  assert.ok(saved.context.cleanScreenshotPath);
  const text = await page.copied();
  assert.match(text, /Unmarked page screenshot/);
  assert.ok(text.includes(saved.id));
});
