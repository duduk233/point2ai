/** Drives a real Chromium over the DevTools protocol, so the tests need no extra packages. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Branded Chrome ignores --load-extension, so this needs Chromium or Chrome for Testing. */
async function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const caches = [
    join(homedir(), 'Library/Caches/ms-playwright'),
    join(homedir(), '.cache/ms-playwright'),
    join(process.env.LOCALAPPDATA ?? '', 'ms-playwright'),
  ];
  for (const cache of caches) {
    const builds = (await readdir(cache).catch(() => [])).filter((d) => /^chromium-\d+$/.test(d));
    for (const build of builds.sort().reverse()) {
      const candidates = [
        'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
        'chrome-linux64/chrome',
        'chrome-linux/chrome',
        'chrome-win64/chrome.exe',
      ].map((p) => join(cache, build, p));
      const found = candidates.find((p) => existsSync(p));
      if (found) return found;
    }
  }
  const system = ['/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => existsSync(p));
  if (system) return system;
  throw new Error(
    'No Chromium found. Run `npx playwright install chromium`, or set CHROMIUM_PATH.',
  );
}

export async function launch(extensionDir) {
  const profile = await mkdtemp(join(tmpdir(), 'point2ai-e2e-profile-'));
  const child = spawn(
    await findChromium(),
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--use-mock-keychain',
      '--window-size=1280,860',
      ...(process.env.CI ? ['--no-sandbox'] : []),
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  let endpoint;
  for (let i = 0; i < 150 && !endpoint; i += 1) {
    await sleep(100);
    endpoint = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => undefined);
  }
  if (!endpoint) {
    child.kill();
    throw new Error('Chromium did not open its DevTools port');
  }
  const [port, path] = endpoint.trim().split('\n');
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });

  let lastId = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
    else waiter.resolve(message.result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      lastId += 1;
      pending.set(lastId, { resolve, reject });
      socket.send(JSON.stringify({ id: lastId, method, params, sessionId }));
    });

  const attach = async (targetId) => {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const session = {
      send: (method, params) => send(method, params, sessionId),
      detach: () => send('Target.detachFromTarget', { sessionId }),
      eval: async (expression) => {
        const res = await session.send('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (res.exceptionDetails) {
          throw new Error(
            res.exceptionDetails.exception?.description ?? res.exceptionDetails.text,
          );
        }
        return res.result.value;
      },
    };
    return session;
  };
  const targets = async () => (await send('Target.getTargets')).targetInfos;

  return {
    attach,
    open: async (url, options = {}) => {
      const { targetId } = await send('Target.createTarget', { url, ...options });
      const session = await attach(targetId);
      await waitFor(() =>
        session.eval(`location.href !== 'about:blank' && document.readyState === 'complete'`),
      );
      return session;
    },
    /** The extension's service worker. */
    worker: () =>
      waitFor(async () => {
        // Chromium runs service workers of its own, and ours needs a moment to get its APIs.
        for (const target of await targets()) {
          if (target.type !== 'service_worker') continue;
          const session = await attach(target.targetId);
          const ready = await session
            .eval(`Boolean(chrome.storage?.local && chrome.runtime.getManifest().commands['toggle-picker'])`)
            .catch(() => false);
          if (ready) {
            return Object.assign(session, {
              origin: `chrome-extension://${new URL(target.url).host}`,
            });
          }
          await session.detach().catch(() => undefined);
        }
        return undefined;
      }),
    close: async () => {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      socket.close();
      child.kill();
      await exited;
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

export async function waitFor(probe, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${probe}`);
    await sleep(50);
  }
}
