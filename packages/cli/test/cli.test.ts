import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BatchStore } from '@point2ai/hub';
import { parseArgs, runCli } from '../src/cli.js';

test('parseArgs handles flags, values, and positionals', () => {
  const parsed = parseArgs(['list', '--limit', '5', '--open', '--mode=web']);
  assert.deepEqual(parsed.positionals, ['list']);
  assert.equal(parsed.flags.limit, '5');
  assert.equal(parsed.flags.open, true);
  assert.equal(parsed.flags.mode, 'web');
});

test('CLI list, latest, show, resolve, and status work against isolated POINT2AI_HOME', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-cli-test-'));
  const prevHome = process.env.POINT2AI_HOME;
  const prevNoClip = process.env.POINT2AI_NO_CLIPBOARD;
  process.env.POINT2AI_HOME = homeDir;
  process.env.POINT2AI_NO_CLIPBOARD = '1';

  try {
    const store = new BatchStore({ homeDir });
    const { batch } = await store.saveBatch({
      mode: 'web',
      context: {
        url: 'http://localhost:3000/settings',
        title: 'Settings',
        viewport: { width: 1440, height: 900, dpr: 2 },
      },
      items: [
        {
          note: 'Increase card spacing',
          target: {
            kind: 'web',
            selector: '.settings-card',
            breadcrumb: ['main', '.settings-card'],
            tagName: 'section',
            rect: { x: 24, y: 80, w: 600, h: 240 },
            outerHtmlSnippet: '<section class="settings-card">...</section>',
          },
        },
      ],
    });

    const captureIo = () => {
      const out: string[] = [];
      const err: string[] = [];
      return {
        out,
        err,
        io: {
          stdout: (line: string) => out.push(line),
          stderr: (line: string) => err.push(line),
        },
      };
    };

    const listCap = captureIo();
    assert.equal(await runCli(['list', '--limit', '10', '--open', '--mode', 'web'], listCap.io), 0);
    assert.match(listCap.out.join('\n'), new RegExp(batch.id));

    const latestCap = captureIo();
    assert.equal(await runCli(['latest', '--only-open'], latestCap.io), 0);
    assert.match(latestCap.out.join('\n'), /Increase card spacing/);

    const showCap = captureIo();
    assert.equal(await runCli(['show', batch.id, '--json'], showCap.io), 0);
    const parsedShow = JSON.parse(showCap.out.join('\n')) as { id: string; status: string };
    assert.equal(parsedShow.id, batch.id);
    assert.equal(parsedShow.status, 'open');

    const resolveCap = captureIo();
    assert.equal(await runCli(['resolve', batch.id], resolveCap.io), 0);
    assert.match(resolveCap.out.join('\n'), new RegExp(`Resolved ${batch.id}`));

    const latestAfter = captureIo();
    assert.equal(await runCli(['latest', '--only-open'], latestAfter.io), 0);
    assert.match(latestAfter.out.join('\n'), /暂无批注记录/);

    const helpCap = captureIo();
    assert.equal(await runCli(['help'], helpCap.io), 0);
    assert.match(helpCap.out.join('\n'), /point2ai/);
  } finally {
    if (prevHome === undefined) delete process.env.POINT2AI_HOME;
    else process.env.POINT2AI_HOME = prevHome;
    if (prevNoClip === undefined) delete process.env.POINT2AI_NO_CLIPBOARD;
    else process.env.POINT2AI_NO_CLIPBOARD = prevNoClip;
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});
