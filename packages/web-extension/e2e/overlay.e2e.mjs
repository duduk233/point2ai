import assert from 'node:assert/strict';
import test from 'node:test';
import { sleep, waitFor } from './browser.mjs';
import { setup } from './harness.mjs';

const hasMark = (page) =>
  page.eval(
    `Boolean(document.getElementById('point2ai-ai-overlay-host')?.shadowRoot.textContent.includes('Button changed'))`,
  );

test('AI marks still arrive after the service worker idle limit', async (t) => {
  const { hubPort, openPage } = await setup(t, { hubFirst: true, detachWorker: true });
  const post = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${hubPort}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  };
  const [page, other] = [await openPage('/?target'), await openPage('/?other')];
  await waitFor(async () => (await post('/api/overlays/notify', {})).subscribers === 1);

  // Chrome stops an idle worker after 30 seconds.
  await sleep(35_000);
  assert.equal((await post('/api/overlays/notify', {})).subscribers, 1);

  await post('/api/overlays', {
    urlPattern: await page.eval('location.href'),
    annotations: [{ selector: '.ok', kind: 'changed', label: 'Button changed' }],
  });
  await waitFor(() => hasMark(page));
  assert.equal(await hasMark(other), false);

  await post('/api/overlays/clear', {});
  await waitFor(async () => !(await hasMark(page)));
});
