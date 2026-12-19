import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createHubServer } from '../src/server.js';

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-hub-overlay-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('Hub overlay REST API and SSE stream broadcast overlay and clear events', async () => {
  await withTempDir(async (homeDir) => {
    const hub = createHubServer({
      homeDir,
      port: 0,
      noClipboard: true,
    });
    const { url } = await hub.listen();

    try {
      // Connect SSE client before pushing an overlay
      const sseController = new AbortController();
      const sseRes = await fetch(`${url}/api/overlays/stream`, {
        signal: sseController.signal,
      });
      assert.equal(sseRes.status, 200);
      assert.ok(sseRes.body);
      const reader = sseRes.body.getReader();
      const decoder = new TextDecoder();

      const readUntil = async (needle: string): Promise<string> => {
        let acc = '';
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
          const { value, done } = await reader.read();
          if (done) break;
          acc += decoder.decode(value, { stream: true });
          if (acc.includes(needle)) return acc;
        }
        return acc;
      };

      const initialChunk = await readUntil('event: snapshot');
      assert.match(initialChunk, /event: snapshot/);

      // Push overlay via REST
      const pushRes = await fetch(`${url}/api/overlays`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urlPattern: 'http://localhost:3000/pricing*',
          title: 'Pricing Review',
          createdBy: 'claude-code',
          annotations: [
            {
              selector: '.cta-btn',
              kind: 'changed',
              label: 'Updated button color',
            },
            {
              selector: '.annual-badge',
              kind: 'question',
              label: 'Shorten badge copy?',
            },
          ],
        }),
      });
      assert.equal(pushRes.status, 201);
      const pushed = (await pushRes.json()) as { ok: true; overlay: { id: string } };
      assert.equal(pushed.ok, true);
      const overlayId = pushed.overlay.id;

      // SSE should receive the overlay event
      const overlayChunk = await readUntil('event: overlay');
      assert.match(overlayChunk, new RegExp(overlayId));

      // Query matching vs non-matching URL
      const matchedRes = await fetch(
        `${url}/api/overlays?url=${encodeURIComponent('http://localhost:3000/pricing?tab=pro')}`,
      );
      const matchedJson = (await matchedRes.json()) as { overlays: Array<{ id: string }> };
      assert.equal(matchedJson.overlays.length, 1);
      assert.equal(matchedJson.overlays[0]?.id, overlayId);

      const unmatchedRes = await fetch(
        `${url}/api/overlays?url=${encodeURIComponent('http://localhost:3000/docs')}`,
      );
      const unmatchedJson = (await unmatchedRes.json()) as { overlays: Array<{ id: string }> };
      assert.equal(unmatchedJson.overlays.length, 0);

      // Clear overlay and verify SSE receives clear event
      const clearRes = await fetch(`${url}/api/overlays/${encodeURIComponent(overlayId)}/clear`, {
        method: 'POST',
      });
      assert.equal(clearRes.status, 200);
      const clearChunk = await readUntil('event: clear');
      assert.match(clearChunk, new RegExp(overlayId));

      sseController.abort();
    } finally {
      await hub.close();
    }
  });
});
