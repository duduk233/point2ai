import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BatchStore,
  BatchValidationError,
  decodePngPixels,
  encodePng,
} from '../src/index.js';

function makeSolidQuadrantPng(): Buffer {
  const w = 16;
  const h = 16;
  const pixels = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 3;
      if (x < 8 && y < 8) {
        pixels[i] = 200;
        pixels[i + 1] = 10;
        pixels[i + 2] = 10;
      } else {
        pixels[i] = 10;
        pixels[i + 1] = 200;
        pixels[i + 2] = 20;
      }
    }
  }
  return encodePng(w, h, 2, pixels);
}

test('BatchStore saves clean original & crops, supports non-destructive concurrent reads, and resolves', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-store-test-'));
  try {
    const store = new BatchStore({ homeDir, maxBatches: 10 });
    const pngBuf = makeSolidQuadrantPng();
    const dataUrl = `data:image/png;base64,${pngBuf.toString('base64')}`;

    const { batch, markdown } = await store.saveBatch({
      mode: 'image',
      context: {
        source: 'paste',
        sourceLabel: 'clipboard.png',
        width: 16,
        height: 16,
      },
      items: [
        {
          note: 'Top-left red box',
          target: {
            kind: 'image',
            shape: 'box',
            px: { x: 0, y: 0, w: 8, h: 8 },
            norm: { x: 0, y: 0, w: 0.5, h: 0.5 },
          },
        },
        {
          note: 'Point marker',
          target: {
            kind: 'image',
            shape: 'point',
            px: { x: 12, y: 12, w: 0, h: 0 },
            norm: { x: 0.75, y: 0.75, w: 0, h: 0 },
          },
        },
      ],
      originalImageBase64: dataUrl,
    });

    assert.equal(batch.status, 'open');
    assert.equal(batch.items.length, 2);
    assert.match(markdown, /> Top-left red box/);

    // Original PNG must be untouched byte-for-byte
    if (batch.mode !== 'image') throw new Error('Expected image batch');
    const savedOriginal = await fs.readFile(batch.context.originalImagePath);
    assert.equal(savedOriginal.equals(pngBuf), true);

    // Index overview PNG must exist alongside clean original
    assert.ok(batch.context.indexImagePath);
    const savedIndex = await fs.readFile(batch.context.indexImagePath);
    const indexDecoded = decodePngPixels(savedIndex);
    assert.equal(indexDecoded.width, 16);
    assert.equal(indexDecoded.height, 16);
    assert.match(markdown, /全局索引图/);

    // Item 1 crop includes surrounding context and keeps clean RGB pixels with zero burned-in marks
    const item1Target = batch.items[0]!.target;
    assert.equal(item1Target.kind, 'image');
    if (item1Target.kind !== 'image') throw new Error('Expected image target');
    assert.ok(item1Target.cropPath);
    const cropBuf = await fs.readFile(item1Target.cropPath);
    const cropPixels = decodePngPixels(cropBuf);
    assert.ok(cropPixels.width > 8 && cropPixels.width <= 16);
    assert.ok(cropPixels.height > 8 && cropPixels.height <= 16);
    assert.equal(cropPixels.pixels[0], 200);
    assert.equal(cropPixels.pixels[1], 10);
    assert.equal(cropPixels.pixels[2], 10);

    // Item 2 is a point -> also generates a clean contextual crop patch
    const item2Target = batch.items[1]!.target;
    if (item2Target.kind !== 'image') throw new Error('Expected image target');
    assert.ok(item2Target.cropPath);
    const ptCropPixels = decodePngPixels(await fs.readFile(item2Target.cropPath));
    assert.ok(ptCropPixels.width > 0 && ptCropPixels.height > 0);

    // Non-destructive concurrent reads
    const [read1, read2, list] = await Promise.all([
      store.getLatest({ onlyOpen: true }),
      store.getBatch(batch.id),
      store.listBatches(),
    ]);
    assert.equal(read1?.id, batch.id);
    assert.equal(read1?.status, 'open');
    assert.equal(read2?.status, 'open');
    assert.equal(list.length, 1);

    // Resolve default latest open batch
    const resolved = await store.resolveBatch(undefined, 'agent-test');
    assert.equal(resolved?.id, batch.id);
    assert.equal(resolved?.status, 'resolved');
    assert.equal(resolved?.resolvedBy, 'agent-test');

    // No open batches left
    const latestOpen = await store.getLatest({ onlyOpen: true });
    assert.equal(latestOpen, null);
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('BatchStore prunes oldest batches and assets beyond maxBatches', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-prune-test-'));
  try {
    const store = new BatchStore({ homeDir, maxBatches: 3 });
    const createdIds: string[] = [];

    for (let i = 1; i <= 5; i += 1) {
      const { batch } = await store.saveBatch({
        mode: 'web',
        context: {
          url: `http://localhost:3000/page-${i}`,
          title: `Page ${i}`,
          viewport: { width: 1280, height: 720, dpr: 1 },
        },
        items: [
          {
            note: `Note ${i}`,
            target: {
              kind: 'web',
              selector: `#btn-${i}`,
              breadcrumb: ['main', 'button'],
              tagName: 'button',
              rect: { x: 10, y: 10, w: 50, h: 30 },
              outerHtmlSnippet: `<button id="btn-${i}">Go</button>`,
            },
          },
        ],
        cleanScreenshotBase64: makeSolidQuadrantPng().toString('base64'),
      });
      createdIds.push(batch.id);
    }

    const list = await store.listBatches();
    assert.equal(list.length, 3);
    assert.deepEqual(
      list.map((s) => s.id),
      [createdIds[4], createdIds[3], createdIds[2]],
    );

    // Oldest two should be removed from batches/ and assets/
    for (const evictedId of createdIds.slice(0, 2)) {
      assert.equal(await store.getBatch(evictedId), null);
      await assert.rejects(fs.access(path.join(homeDir, 'assets', evictedId)));
    }
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('BatchStore rejects invalid payload and prunes staging beyond 20 images', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-stage-test-'));
  try {
    const store = new BatchStore({ homeDir });
    await assert.rejects(
      store.saveBatch({
        mode: 'web',
        context: { url: '', title: '', viewport: { width: 100, height: 100, dpr: 1 } },
        items: [],
      }),
      BatchValidationError,
    );

    const png = makeSolidQuadrantPng();
    const stagedIds: string[] = [];
    for (let i = 0; i < 23; i += 1) {
      const info = await store.stageImage(png, `shot-${i}`);
      assert.equal(info.width, 16);
      assert.equal(info.height, 16);
      stagedIds.push(info.stageId);
    }

    const stagingFiles = await fs.readdir(path.join(homeDir, 'staging'));
    const jsonCount = stagingFiles.filter((f) => f.endsWith('.json')).length;
    assert.equal(jsonCount, 20);

    const latestStaged = await store.getStagedImage(stagedIds[22]!);
    assert.ok(latestStaged);
    assert.equal(latestStaged.buffer.equals(png), true);
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('stores in separate processes sharing one home never lose or hide each other\'s batches', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-shared-home-'));
  try {
    const stores = [new BatchStore({ homeDir }), new BatchStore({ homeDir })];
    const request = (n: number) => ({
      mode: 'web' as const,
      context: {
        url: `http://localhost:3000/${n}`,
        title: `Page ${n}`,
        viewport: { width: 1280, height: 720, dpr: 1 },
      },
      items: [
        {
          note: `Note ${n}`,
          target: {
            kind: 'web' as const,
            selector: '#go',
            breadcrumb: [],
            tagName: 'button',
            rect: { x: 0, y: 0, w: 1, h: 1 },
            outerHtmlSnippet: '',
          },
        },
      ],
    });
    const saved = await Promise.all(
      Array.from({ length: 20 }, (_, n) => stores[n % 2]!.saveBatch(request(n))),
    );
    for (const store of stores) {
      assert.equal((await store.listBatches()).length, 20);
    }

    // A resolve made through one store is visible to the other despite its summary cache.
    const target = saved[0]!.batch.id;
    await stores[0]!.resolveBatch(target);
    const seen = (await stores[1]!.listBatches()).find((s) => s.id === target);
    assert.equal(seen?.status, 'resolved');

    // One unreadable file must not take the whole history down.
    await fs.writeFile(path.join(homeDir, 'batches', 'b_broken.json'), '{"id":');
    assert.equal((await stores[1]!.listBatches()).length, 20);
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});
