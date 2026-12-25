import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { BatchStore, encodePng } from '@point2ai/hub';
import { createMcpServer } from '../src/index.js';

process.env.POINT2AI_LANG = 'zh';

function makePng(r: number, g: number, b: number): Buffer {
  const pixels = new Uint8Array(8 * 8 * 3);
  for (let i = 0; i < pixels.length; i += 3) {
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
  }
  return encodePng(8, 8, 2, pixels);
}

function createNdjsonRpcClient(input: PassThrough, output: PassThrough) {
  let buf = '';
  const waiters = new Map<number, (msg: Record<string, unknown>) => void>();

  output.on('data', (chunk: Buffer) => {
    buf += chunk.toString('utf8');
    let nl = buf.indexOf('\n');
    while (nl !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) {
        const msg = JSON.parse(line) as Record<string, unknown>;
        const id = msg.id;
        if (typeof id === 'number' && waiters.has(id)) {
          const resolve = waiters.get(id)!;
          waiters.delete(id);
          resolve(msg);
        }
      }
      nl = buf.indexOf('\n');
    }
  });

  let nextId = 1;
  return {
    request(method: string, params?: unknown): Promise<Record<string, unknown>> {
      const id = nextId++;
      return new Promise((resolve) => {
        waiters.set(id, resolve);
        input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    },
    notify(method: string, params?: unknown): void {
      input.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    },
  };
}

test('MCP stdio server completes NDJSON initialize, tools/list, and tools/call round-trip', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-mcp-test-'));
  const prevNoClipboard = process.env.POINT2AI_NO_CLIPBOARD;
  process.env.POINT2AI_NO_CLIPBOARD = '1';

  try {
    const store = new BatchStore({ homeDir });
    const png = makePng(40, 120, 220);
    const { batch } = await store.saveBatch({
      mode: 'image',
      context: { source: 'file', sourceLabel: 'mock.png', width: 8, height: 8 },
      items: [
        {
          note: 'Align badge padding',
          target: {
            kind: 'image',
            shape: 'box',
            px: { x: 0, y: 0, w: 4, h: 4 },
            norm: { x: 0, y: 0, w: 0.5, h: 0.5 },
          },
        },
        {
          note: 'Soften highlight dot',
          target: {
            kind: 'image',
            shape: 'point',
            px: { x: 6, y: 6, w: 0, h: 0 },
            norm: { x: 0.75, y: 0.75, w: 0, h: 0 },
          },
        },
      ],
      originalImageBase64: png.toString('base64'),
    });

    const input = new PassThrough();
    const output = new PassThrough();
    const server = createMcpServer({ homeDir, store, input, output });
    server.start();

    const client = createNdjsonRpcClient(input, output);

    try {
      const initRes = await client.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'test-client', version: '1.0.0' },
      });
      const initResult = initRes.result as { protocolVersion: string; serverInfo: { name: string } };
      assert.equal(initResult.protocolVersion, '2024-11-05');
      assert.equal(initResult.serverInfo.name, 'point2ai-mcp');

      client.notify('notifications/initialized');

      const pingRes = await client.request('ping');
      assert.deepEqual(pingRes.result, {});

      const listToolsRes = await client.request('tools/list');
      const tools = (listToolsRes.result as { tools: Array<{ name: string }> }).tools;
      assert.deepEqual(
        tools.map((t) => t.name),
        [
          'point2ai_get_latest',
          'point2ai_list_batches',
          'point2ai_get_batch',
          'point2ai_get_image',
          'point2ai_resolve_batch',
          'point2ai_push_overlay',
          'point2ai_list_overlays',
          'point2ai_clear_overlays',
        ],
      );

      // point2ai_get_latest
      const latestRes = await client.request('tools/call', {
        name: 'point2ai_get_latest',
        arguments: { onlyOpen: true },
      });
      const latestContent = (latestRes.result as { content: Array<{ type: string; text?: string }> }).content;
      assert.equal(latestContent[0]?.type, 'text');
      assert.match(latestContent[0]?.text ?? '', /Align badge padding/);

      // point2ai_list_batches
      const listRes = await client.request('tools/call', {
        name: 'point2ai_list_batches',
        arguments: { limit: 5, status: 'open' },
      });
      const listText = (listRes.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
      assert.match(listText, new RegExp(batch.id));

      // point2ai_get_batch
      const getRes = await client.request('tools/call', {
        name: 'point2ai_get_batch',
        arguments: { id: batch.id, includeJson: true },
      });
      const getContent = (getRes.result as { content: Array<{ text: string }> }).content;
      assert.equal(getContent.length, 2);
      assert.match(getContent[1]?.text ?? '', new RegExp(batch.id));

      // point2ai_get_image (index overview)
      const indexImgRes = await client.request('tools/call', {
        name: 'point2ai_get_image',
        arguments: { batchId: batch.id, kind: 'index' },
      });
      const indexImgContent = (
        indexImgRes.result as {
          content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
        }
      ).content;
      assert.equal(indexImgContent[0]?.type, 'text');
      assert.match(indexImgContent[0]?.text ?? '', /Index overview image/);
      assert.equal(indexImgContent[1]?.type, 'image');
      assert.equal(indexImgContent[1]?.mimeType, 'image/png');

      // point2ai_get_image (cropped box item #1 & point item #2)
      const imgRes = await client.request('tools/call', {
        name: 'point2ai_get_image',
        arguments: { batchId: batch.id, itemIndex: 1 },
      });
      const imgContent = (
        imgRes.result as { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> }
      ).content;
      assert.equal(imgContent[0]?.type, 'text');
      assert.match(imgContent[0]?.text ?? '', /crop #1/);
      assert.equal(imgContent[1]?.type, 'image');
      assert.equal(imgContent[1]?.mimeType, 'image/png');
      assert.ok((imgContent[1]?.data ?? '').length > 10);

      const ptImgRes = await client.request('tools/call', {
        name: 'point2ai_get_image',
        arguments: { batchId: batch.id, itemIndex: 2 },
      });
      const ptImgContent = (
        ptImgRes.result as { content: Array<{ type: string; text?: string; data?: string }> }
      ).content;
      assert.match(ptImgContent[0]?.text ?? '', /crop #2/);
      assert.equal(ptImgContent[1]?.type, 'image');

      // point2ai_resolve_batch
      const resolveRes = await client.request('tools/call', {
        name: 'point2ai_resolve_batch',
        arguments: { id: batch.id, resolvedBy: 'mcp-test' },
      });
      const resolveText = (resolveRes.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
      assert.match(resolveText, /resolved/);

      // Finished work is not handed out again unless the caller asks for it
      const latestText = async (args: Record<string, unknown>) => {
        const res = await client.request('tools/call', { name: 'point2ai_get_latest', arguments: args });
        return (res.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
      };
      for (const args of [{}, { onlyOpen: true }]) {
        const text = await latestText(args);
        assert.match(text, /当前没有待处理的 point2ai 批注/);
        assert.doesNotMatch(text, /修改要求/);
      }
      assert.match(await latestText({ onlyOpen: false }), /修改要求/);
    } finally {
      server.stop();
      input.end();
      output.end();
    }
  } finally {
    if (prevNoClipboard === undefined) delete process.env.POINT2AI_NO_CLIPBOARD;
    else process.env.POINT2AI_NO_CLIPBOARD = prevNoClipboard;
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('MCP stdio server supports Content-Length framed messages', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-mcp-cl-test-'));
  try {
    const input = new PassThrough();
    const output = new PassThrough();
    const server = createMcpServer({ homeDir, input, output });
    server.start();

    const responsePromise = new Promise<Record<string, unknown>>((resolve) => {
      let acc = Buffer.alloc(0);
      output.on('data', (chunk: Buffer) => {
        acc = Buffer.concat([acc, chunk]);
        const sep = acc.indexOf('\r\n\r\n');
        if (sep !== -1) {
          const header = acc.subarray(0, sep).toString('ascii');
          const m = header.match(/Content-Length:\s*(\d+)/i);
          if (m?.[1]) {
            const len = Number.parseInt(m[1], 10);
            if (acc.length >= sep + 4 + len) {
              const body = acc.subarray(sep + 4, sep + 4 + len).toString('utf8');
              resolve(JSON.parse(body) as Record<string, unknown>);
            }
          }
        }
      });
    });

    const payload = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'ping' }), 'utf8');
    input.write(`Content-Length: ${payload.length}\r\n\r\n`);
    input.write(payload);

    const res = await responsePromise;
    assert.equal(res.id, 42);
    assert.deepEqual(res.result, {});

    server.stop();
    input.end();
    output.end();
  } finally {
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});
