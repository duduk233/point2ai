import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { createHubServer } from '@point2ai/hub';
import { launch, sleep, waitFor } from './browser.mjs';

const here = dirname(fileURLToPath(import.meta.url));

async function serveFixture() {
  const { outputFiles } = await esbuild.build({
    entryPoints: [join(here, 'fixture/app.js')],
    outfile: join(here, 'fixture/dist/app.js'),
    bundle: true,
    sourcemap: 'linked',
    write: false,
  });
  const files = new Map([
    ['/', { type: 'text/html', body: await readFile(join(here, 'fixture/index.html')) }],
    ...outputFiles.map((f) => [
      f.path.endsWith('.map') ? '/app.js.map' : '/app.js',
      { type: 'text/javascript', body: f.contents },
    ]),
  ]);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const file = files.get(url.pathname);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('content-type', `${file.type}; charset=utf-8`);
    if (url.searchParams.has('csp')) {
      res.setHeader(
        'content-security-policy',
        "script-src 'self' 'unsafe-inline'; connect-src 'none'",
      );
    }
    res.end(file.body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://localhost:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

async function freePort() {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * A copy of the built extension that talks to its own Hub port, so a Hub the developer is
 * running stays out of it. `allUrls` stands in for the activeTab grant of a real click.
 */
async function prepareExtension(port, { allUrls }) {
  const dir = await mkdtemp(join(tmpdir(), 'point2ai-e2e-ext-'));
  await cp(join(here, '../dist'), dir, { recursive: true });
  for (const name of ['background.js', 'popup.js']) {
    const source = await readFile(join(dir, name), 'utf8');
    const patched = source.replace('DEFAULT_HUB_PORT = 4242', `DEFAULT_HUB_PORT = ${port}`);
    if (patched === source) throw new Error(`Default Hub port not found in ${name}`);
    await writeFile(join(dir, name), patched);
  }
  if (allUrls) {
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    manifest.host_permissions.push('<all_urls>');
    await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
  }
  return dir;
}

/**
 * `hubFirst` starts the Hub before the browser. `detachWorker` leaves the service worker without a
 * debugger, which would otherwise keep it alive.
 */
export async function setup(t, options = {}) {
  const site = await serveFixture();
  const hubPort = await freePort();
  const extensionDir = await prepareExtension(hubPort, options);
  const homeDir = await mkdtemp(join(tmpdir(), 'point2ai-e2e-home-'));
  let hub;
  const startHub = async () => {
    hub = createHubServer({ port: hubPort, homeDir, noClipboard: true });
    await hub.listen();
    return hub;
  };
  if (options.hubFirst) await startHub();
  const browser = await launch(extensionDir);
  t.after(async () => {
    await browser.close();
    await hub?.close();
    site.close();
    await Promise.all(
      [extensionDir, homeDir].map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });
  const worker = await browser.worker();
  await worker.eval(`chrome.storage.local.set({ point2ai_locale: 'en' })`);
  if (options.detachWorker) await worker.detach();
  return {
    site,
    browser,
    worker,
    hubPort,
    startHub,
    openPage: async (path) => new Page(await browser.open(`${site.origin}${path}`), worker, path),
  };
}

const HOST = `document.getElementById('point2ai-shadow-host')?.shadowRoot`;
export const ui = (selector) => `${HOST}?.querySelector(${JSON.stringify(selector)})`;

export class Page {
  constructor(session, worker, path) {
    this.session = session;
    this.worker = worker;
    this.path = path;
  }

  eval(expression) {
    return this.session.eval(expression);
  }

  inTab(body) {
    return this.worker.eval(`(async () => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url?.endsWith(${JSON.stringify(this.path)}));
      ${body}
    })()`);
  }

  /** What the background worker does on demand, minus the click that would start it. */
  async inject() {
    await this.inTab(`
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page-probe.js'], world: 'MAIN' });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    `);
    await this.stubClipboard();
  }

  /** Keeps test runs away from the clipboard of whoever runs them. */
  stubClipboard() {
    return this.inTab(`await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        navigator.clipboard.writeText = async (text) => {
          document.documentElement.dataset.copied = text;
        };
      },
    });`);
  }

  message(payload) {
    return this.inTab(`return chrome.tabs.sendMessage(tab.id, ${JSON.stringify(payload)});`);
  }

  copied() {
    return waitFor(() => this.eval('document.documentElement.dataset.copied ?? ""'));
  }

  text(selector) {
    return this.eval(`${ui(selector)}?.textContent.trim() ?? ''`);
  }

  waitForText(selector, pattern) {
    return waitFor(async () => {
      const text = await this.text(selector);
      return pattern.test(text) ? text : undefined;
    });
  }

  rect(expression) {
    return this.eval(`(() => {
      const r = (${expression}).getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
    })()`);
  }

  mouse(type, x, y, extra = {}) {
    return this.session.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
      ...extra,
    });
  }

  async click(x, y) {
    await this.mouse('mouseMoved', x, y, { buttons: 0 });
    await sleep(60);
    await this.mouse('mousePressed', x, y);
    await this.mouse('mouseReleased', x, y);
    await sleep(200);
  }

  async clickOn(expression) {
    const r = await this.rect(expression);
    await this.click(r.cx, r.cy);
  }

  press(action) {
    return this.clickOn(ui(`[data-action="${action}"]`));
  }

  async rightClick(x, y) {
    await this.mouse('mousePressed', x, y, { button: 'right', buttons: 2 });
    await this.mouse('mouseReleased', x, y, { button: 'right' });
    await sleep(100);
  }

  async drag(x1, y1, x2, y2) {
    await this.mouse('mousePressed', x1, y1);
    for (let i = 1; i <= 6; i += 1) {
      await this.mouse('mouseMoved', x1 + ((x2 - x1) * i) / 6, y1 + ((y2 - y1) * i) / 6);
    }
    await this.mouse('mouseReleased', x2, y2);
    await sleep(200);
  }

  async key(key, code, keyCode, modifiers = 0) {
    const text = key === 'Enter' ? '\r' : key.length === 1 && !modifiers ? key : undefined;
    const event = { key, code, windowsVirtualKeyCode: keyCode, modifiers };
    await this.session.send('Input.dispatchKeyEvent', { type: 'keyDown', text, ...event });
    await this.session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    await sleep(120);
  }

  /** Types into the open popover and confirms it. */
  async note(text) {
    await this.session.send('Input.insertText', { text });
    await this.key('Enter', 'Enter', 13);
  }

  submitShortcut() {
    return this.key('Enter', 'Enter', 13, process.platform === 'darwin' ? 4 : 2);
  }

  async screenshot(file) {
    const { data } = await this.session.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(file, Buffer.from(data, 'base64'));
  }

  focus() {
    return this.session.send('Page.bringToFront');
  }
}
