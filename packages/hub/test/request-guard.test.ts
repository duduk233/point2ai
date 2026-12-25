import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http, { type IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createHubServer, rejectCrossSiteRequest } from '../src/index.js';

const BATCH = {
  mode: 'web',
  context: { url: 'http://localhost/', title: 't', viewport: { width: 10, height: 10, dpr: 1 } },
  items: [
    {
      note: 'injected',
      target: {
        kind: 'web',
        selector: 'body',
        breadcrumb: [],
        tagName: 'body',
        rect: { x: 0, y: 0, w: 1, h: 1 },
        outerHtmlSnippet: '',
      },
    },
  ],
};

function send(
  port: number,
  options: { method?: string; path: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: options.path,
        method: options.method ?? 'GET',
        headers: options.headers,
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

test('Hub refuses web pages, rebound hosts and preflight-free bodies but keeps local clients working', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-guard-test-'));
  const hub = createHubServer({ port: 0, homeDir, noClipboard: true });
  const { port } = await hub.listen();
  const body = JSON.stringify(BATCH);
  try {
    const evil = { Origin: 'https://evil.example' };
    const refused: Array<[string, Parameters<typeof send>[1], number]> = [
      ['simple POST', { method: 'POST', path: '/api/batches', headers: { ...evil, 'Content-Type': 'text/plain' }, body }, 403],
      ['JSON POST', { method: 'POST', path: '/api/batches', headers: { ...evil, 'Content-Type': 'application/json' }, body }, 403],
      ['opaque origin', { method: 'POST', path: '/api/overlays/clear', headers: { Origin: 'null' } }, 403],
      ['preflight', { method: 'OPTIONS', path: '/api/batches', headers: evil }, 403],
      ['rebound host', { path: '/api/batches', headers: { Host: `evil.example:${port}` } }, 403],
      ['no-cors subresource', { path: '/api/batches/latest', headers: { 'Sec-Fetch-Site': 'cross-site' } }, 403],
      ['form body without origin', { method: 'POST', path: '/api/batches', headers: { 'Content-Type': 'text/plain' }, body }, 415],
    ];
    for (const [label, request, expected] of refused) {
      assert.equal((await send(port, request)).status, expected, label);
    }
    assert.equal((await hub.store.listBatches()).length, 0, 'nothing was stored by refused requests');

    const json = { 'Content-Type': 'application/json' };
    const accepted: Array<[string, Parameters<typeof send>[1], number]> = [
      ['CLI / MCP', { method: 'POST', path: '/api/batches', headers: json, body }, 201],
      ['extension', { method: 'POST', path: '/api/batches', headers: { ...json, Origin: 'chrome-extension://abc' }, body }, 201],
      ['same origin', { method: 'POST', path: '/api/batches', headers: { ...json, Origin: `http://127.0.0.1:${port}` }, body }, 201],
      ['localhost host', { path: '/api/health', headers: { Host: `localhost:${port}` } }, 200],
      ['link to the workbench', { path: '/', headers: { 'Sec-Fetch-Site': 'cross-site' } }, 200],
      ['POST without body', { method: 'POST', path: '/api/overlays/clear' }, 200],
    ];
    for (const [label, request, expected] of accepted) {
      assert.equal((await send(port, request)).status, expected, label);
    }

    assert.equal((await send(port, { method: 'POST', path: '/api/batches/%E0%A4%A/resolve', headers: json })).status, 400);
    assert.equal((await send(port, { path: '/api/staging/%E0%A4%A' })).status, 400);
  } finally {
    await hub.close();
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('rejectCrossSiteRequest follows the host authority instead of assuming loopback', () => {
  const check = (method: string, headers: Record<string, string>) =>
    rejectCrossSiteRequest({ method, headers } as unknown as IncomingMessage)?.statusCode ?? null;

  assert.equal(check('GET', { host: '127.0.0.1:3000' }), null);
  assert.equal(check('POST', { host: 'team.example', origin: 'https://team.example', 'content-type': 'application/json' }), null);
  assert.equal(check('POST', { host: '127.0.0.1:3000', origin: 'app://harness', 'content-type': 'application/json' }), null);
  assert.equal(check('POST', { host: '127.0.0.1:3000', origin: 'https://evil.example', 'content-type': 'application/json' }), 403);
  assert.equal(check('GET', { host: '127.0.0.1:3000', 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(check('POST', { host: '127.0.0.1:3000', origin: 'null', 'content-type': 'text/plain' }), 415);
});
