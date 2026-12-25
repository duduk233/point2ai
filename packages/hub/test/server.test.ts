import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createHubServer, encodePng } from '../src/index.js';

function rawGetStatus(baseUrl: string, rawPath: string): Promise<number> {
  const parsed = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: rawPath,
        method: 'GET',
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on('error', reject);
    req.end();
  });
}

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

    // GET /api/batches/:id?format=markdown
    const getMdRes = await fetch(`${url}/api/batches/${createJson.batch.id}?format=markdown`);
    assert.equal(getMdRes.status, 200);
    assert.match(getMdRes.headers.get('content-type') ?? '', /text\/markdown/);
    const getMdText = await getMdRes.text();
    assert.match(getMdText, /Fix header gap/);

    // Image batch + asset serving (original.png & crops/item-1.png)
    const imgBatchRes = await fetch(`${url}/api/batches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'image',
        context: {
          source: 'capture',
          sourceLabel: 'desktop-window.png',
          width: 8,
          height: 8,
          dpr: 1,
        },
        originalImageBase64: png.toString('base64'),
        items: [
          {
            note: 'Align primary button',
            target: {
              kind: 'image',
              shape: 'box',
              px: { x: 1, y: 1, w: 4, h: 4 },
              norm: { x: 0.125, y: 0.125, w: 0.5, h: 0.5 },
            },
          },
        ],
      }),
    });
    assert.equal(imgBatchRes.status, 201);
    const imgBatchJson = (await imgBatchRes.json()) as {
      ok: boolean;
      batch: { id: string };
    };

    const origAssetRes = await fetch(
      `${url}/api/batches/${imgBatchJson.batch.id}/assets/original.png`,
    );
    assert.equal(origAssetRes.status, 200);
    assert.equal(origAssetRes.headers.get('content-type'), 'image/png');
    const origAssetBuf = Buffer.from(await origAssetRes.arrayBuffer());
    assert.equal(origAssetBuf.equals(png), true);

    const indexAssetRes = await fetch(
      `${url}/api/batches/${imgBatchJson.batch.id}/assets/index.png`,
    );
    assert.equal(indexAssetRes.status, 200);
    assert.equal(indexAssetRes.headers.get('content-type'), 'image/png');
    const indexAssetBuf = Buffer.from(await indexAssetRes.arrayBuffer());
    assert.equal(indexAssetBuf.subarray(0, 8).equals(png.subarray(0, 8)), true);

    const cropAssetRes = await fetch(
      `${url}/api/batches/${imgBatchJson.batch.id}/assets/crops/item-1.png`,
    );
    assert.equal(cropAssetRes.status, 200);
    assert.equal(cropAssetRes.headers.get('content-type'), 'image/png');
    const cropAssetBuf = Buffer.from(await cropAssetRes.arrayBuffer());
    assert.equal(cropAssetBuf.subarray(0, 8).equals(png.subarray(0, 8)), true);

    const missingAssetRes = await fetch(
      `${url}/api/batches/${imgBatchJson.batch.id}/assets/missing.png`,
    );
    assert.equal(missingAssetRes.status, 404);

    // Path traversal & invalid identifier rejection (400)
    const traversalPaths = [
      `/api/batches/${imgBatchJson.batch.id}/assets/%2e%2e%2fsecret.png`,
      `/api/batches/${imgBatchJson.batch.id}/assets/..`,
      `/api/batches/${imgBatchJson.batch.id}/assets/bad$file.png`,
      `/api/batches/${imgBatchJson.batch.id}/assets/crops/%2e%2e%2foriginal.png`,
      `/api/batches/bad..id/assets/original.png`,
      `/api/batches/${imgBatchJson.batch.id}/assets/sub/dir.png`,
    ];
    for (const badPath of traversalPaths) {
      const status = await rawGetStatus(url, badPath);
      assert.equal(status, 400, `Expected 400 for ${badPath}, got ${status}`);
    }

    // POST /api/batches/:id/resolve
    const resolveRes = await fetch(`${url}/api/batches/${createJson.batch.id}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolvedBy: 'claude-code' }),
    });
    assert.equal(resolveRes.status, 200);
    const resolveJson = (await resolveRes.json()) as { ok: boolean; batch: { status: string } };
    assert.equal(resolveJson.batch.status, 'resolved');

    // GET / Unified M3 Workbench HTML
    const workbenchRes = await fetch(`${url}/`);
    assert.equal(workbenchRes.status, 200);
    assert.match(workbenchRes.headers.get('content-type') ?? '', /text\/html/);
    const workbenchHtml = await workbenchRes.text();
    assert.match(workbenchHtml, /point2ai workbench/);
    assert.doesNotMatch(workbenchHtml, /[\u4e00-\u9fff]/);
    const zhWorkbench = await fetch(`${url}/`, { headers: { 'accept-language': 'zh-CN,zh;q=0.9' } });
    assert.match(await zhWorkbench.text(), /point2ai 工作台/);
    assert.match(workbenchHtml, /rel="icon"/);
    assert.match(workbenchHtml, /\/annotate/);
    assert.match(workbenchHtml, /\/api\/batches/);

    // GET /favicon.ico avoids 404
    const faviconRes = await fetch(`${url}/favicon.ico`);
    assert.equal(faviconRes.status, 204);

    // Fallback HTML on /annotate links back to /
    const annotRes = await fetch(`${url}/annotate`);
    assert.equal(annotRes.status, 200);
    const html = await annotRes.text();
    assert.match(html, /point2ai/);
    assert.match(html, /href="\/"/);
  } finally {
    await hub.close();
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});
