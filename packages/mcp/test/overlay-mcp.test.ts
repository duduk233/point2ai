import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMcpServer } from '../src/server.js';

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-mcp-overlay-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('MCP server exposes and executes reverse overlay tools', async () => {
  await withTempDir(async (homeDir) => {
    const server = createMcpServer({ homeDir, disableHubNotify: true });

    const listResp = await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    const tools = (listResp?.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    assert.ok(tools.includes('point2ai_push_overlay'));
    assert.ok(tools.includes('point2ai_list_overlays'));
    assert.ok(tools.includes('point2ai_clear_overlays'));

    // Push overlay
    const pushResp = await server.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'point2ai_push_overlay',
        arguments: {
          urlPattern: 'http://localhost:3000/pricing*',
          title: '验收标注',
          annotations: [
            {
              selector: '.pricing-grid',
              kind: 'changed',
              label: '已改为等高 Grid',
              sourceHint: 'src/PricingGrid.tsx:18',
            },
          ],
        },
      },
    });
    const pushResult = pushResp?.result as { isError?: boolean; content: Array<{ text: string }> };
    assert.notEqual(pushResult.isError, true);
    assert.match(pushResult.content[0]?.text ?? '', /验收标注/);

    // Invalid push returns tool error instead of crashing
    const badResp = await server.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'point2ai_push_overlay',
        arguments: { annotations: [] },
      },
    });
    const badResult = badResp?.result as { isError?: boolean };
    assert.equal(badResult.isError, true);

    // List matching overlays
    const listOvResp = await server.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'point2ai_list_overlays',
        arguments: { url: 'http://localhost:3000/pricing' },
      },
    });
    const listOvText =
      (listOvResp?.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
    assert.match(listOvText, /验收标注/);

    // Clear all overlays
    const clearResp = await server.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'point2ai_clear_overlays',
        arguments: {},
      },
    });
    const clearText =
      (clearResp?.result as { content: Array<{ text: string }> }).content[0]?.text ?? '';
    assert.match(clearText, /Cleared 1 overlay/);
  });
});
