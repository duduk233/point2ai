import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createHubServer, encodePng } from '../src/index.js';

function makePng(): Buffer {
  const pixels = new Uint8Array(8 * 8 * 3).fill(128);
  return encodePng(8, 8, 2, pixels);
}

test('Hub HTTP server handles CORS, staging, batch CRUD, latest markdown, and annotator fallback', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-http-test-'));
  const hub = createHubServer({
    port: 0,
    homeDir,
    noClipboard: true,
    annotatorDistDir: path.join(homeDir, 'missing-annotator-dist'),
  });

  const { url } = await hub.listen();
  try {
    // Health & CORS for chrome-extension
    const healthRes = await fetch(`${url}/api/health`, {
      headers: { Origin: 'chrome-extension://abcdefghijklmnop' },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(
      healthRes.headers.get('access-control-allow-origin'),
      'chrome-extension://abcdefghijklmnop',
    );
    const healthJson = (await healthRes.json()) as { ok: boolean; openCount: number; homeDir: string };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.openCount, 0);
    assert.equal(healthJson.homeDir, homeDir);

    // Disallowed origin must not get Access-Control-Allow-Origin
    const evilRes = await fetch(`${url}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(evilRes.headers.get('access-control-allow-origin'), null);

    // Staging
    const png = makePng();
    const stageRes = await fetch(`${url}/api/staging`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: png.toString('base64'),
        label: 'capture.png',
      }),
    });
    assert.equal(stageRes.status, 201);
    const stageJson = (await stageRes.json()) as {
      ok: boolean;
      stageId: string;
      url: string;
      width: number;
      height: number;
    };
    assert.equal(stageJson.ok, true);
    assert.equal(stageJson.width, 8);
    assert.equal(stageJson.height, 8);

    const getStageRaw = await fetch(`${url}/api/staging/${stageJson.stageId}?raw=1`);
    assert.equal(getStageRaw.status, 200);
    assert.equal(getStageRaw.headers.get('content-type'), 'image/png');
    const rawBuf = Buffer.from(await getStageRaw.arrayBuffer());
    assert.equal(rawBuf.equals(png), true);

    // POST /api/batches
    const createRes = await fetch(`${url}/api/batches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5173' },
      body: JSON.stringify({
        mode: 'web',
        context: {
          url: 'http://localhost:5173/',
          title: 'Demo',
          viewport: { width: 1280, height: 800, dpr: 2 },
        },
        items: [
          {
            note: 'Fix header gap',
            target: {
              kind: 'web',
              selector: 'header > nav',
              breadcrumb: ['body', 'header', 'nav'],
              tagName: 'nav',
              rect: { x: 0, y: 0, w: 1280, h: 64 },
              outerHtmlSnippet: '<nav>...</nav>',
            },
          },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const createJson = (await createRes.json()) as {
      ok: boolean;
      batch: { id: string; status: string };
      markdown: string;
      clipboardCopied: boolean;
    };
    assert.equal(createJson.ok, true);
    assert.equal(createJson.clipboardCopied, false);
    assert.match(createJson.markdown, /Fix header gap/);

    // GET /api/batches/latest?format=markdown
    const latestMdRes = await fetch(`${url}/api/batches/latest?onlyOpen=true&format=markdown`);
    assert.equal(latestMdRes.status, 200);
    const mdText = await latestMdRes.text();
    assert.match(mdText, /Fix header gap/);

    // GET /api/batches & GET /api/batches/:id
    const listRes = await fetch(`${url}/api/batches?mode=web&status=open`);
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { ok: boolean; batches: Array<{ id: string }> };
    assert.equal(listJson.batches.length, 1);

    const getRes = await fetch(`${url}/api/batches/${createJson.batch.id}`);
    assert.equal(getRes.status, 200);

    // POST /api/batches/:id/resolve
    const resolveRes = await fetch(`${url}/api/batches/${createJson.batch.id}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolvedBy: 'claude-code' }),
    });
    assert.equal(resolveRes.status, 200);
    const resolveJson = (await resolveRes.json()) as { ok: boolean; batch: { status: string } };
    assert.equal(resolveJson.batch.status, 'resolved');

    // Fallback HTML on /annotate
    const annotRes = await fetch(`${url}/annotate`);
    assert.equal(annotRes.status, 200);
    const html = await annotRes.text();
    assert.match(html, /point2ai/);
  } finally {
    await hub.close();
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});
