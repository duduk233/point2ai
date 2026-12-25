import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BatchStore } from '@point2ai/hub';
import { buildAnnotatorUrl, formatBatchListTable, parseArgs, runCli } from '../src/cli.js';

process.env.POINT2AI_LANG = 'zh';

test('parseArgs handles flags, values, and positionals', () => {
  const parsed = parseArgs(['list', '--limit', '5', '--open', '--mode=web', '--hotkey', 'cmd+shift+s']);
  assert.deepEqual(parsed.positionals, ['list']);
  assert.equal(parsed.flags.limit, '5');
  assert.equal(parsed.flags.open, true);
  assert.equal(parsed.flags.mode, 'web');
  assert.equal(parsed.flags.hotkey, 'cmd+shift+s');
});

test('buildAnnotatorUrl appends app=1 only in standalone app mode', () => {
  assert.equal(
    buildAnnotatorUrl(4242, '/annotate?stage=stg_123', true),
    'http://127.0.0.1:4242/annotate?stage=stg_123&app=1',
  );
  assert.equal(
    buildAnnotatorUrl(4242, '/annotate?stage=stg_123', false),
    'http://127.0.0.1:4242/annotate?stage=stg_123',
  );
  assert.equal(
    buildAnnotatorUrl(4242, '/annotate', true),
    'http://127.0.0.1:4242/annotate?app=1',
  );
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

    const stopMissingCap = captureIo();
    assert.equal(await runCli(['stop', '--port', '1'], stopMissingCap.io), 0);
    assert.match(stopMissingCap.out.join('\n'), /未在运行/);

    if (process.platform === 'darwin') {
      const hotkeyStatusCap = captureIo();
      assert.equal(await runCli(['hotkey', 'status'], hotkeyStatusCap.io), 0);
      assert.match(hotkeyStatusCap.out.join('\n'), /全局截屏热键未运行/);
    }
  } finally {
    if (prevHome === undefined) delete process.env.POINT2AI_HOME;
    else process.env.POINT2AI_HOME = prevHome;
    if (prevNoClip === undefined) delete process.env.POINT2AI_NO_CLIPBOARD;
    else process.env.POINT2AI_NO_CLIPBOARD = prevNoClip;
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('CLI setup and doctor print resolved MCP JSON, web-extension path, and OS shortcut', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-setup-test-'));
  const prevHome = process.env.POINT2AI_HOME;
  process.env.POINT2AI_HOME = homeDir;

  try {
    for (const cmd of ['setup', 'doctor']) {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCli([cmd, '--port', '42999'], {
        stdout: (line) => out.push(line),
        stderr: (line) => err.push(line),
      });
      assert.equal(code, 0);
      assert.equal(err.length, 0);

      const text = out.join('\n');
      assert.match(text, /hub/);
      assert.match(text, /mcp/);
      assert.match(text, /annotator/);
      assert.match(text, /web-extension/);
      assert.match(text, new RegExp(homeDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(text, /packages\/cli\/dist\/index\.js/);
      assert.match(text, /packages\/web-extension\/dist/);

      const expectedShortcut = process.platform === 'darwin' ? 'Option+Shift+P' : 'Alt+Shift+P';
      assert.ok(text.includes(expectedShortcut), `Expected shortcut ${expectedShortcut} in output`);

      const jsonMatch = text.match(/\{\s*"mcpServers":[\s\S]*?\n\}/);
      assert.ok(jsonMatch, 'Expected valid MCP JSON block in setup output');
      const parsed = JSON.parse(jsonMatch[0]) as {
        mcpServers: { point2ai: { command: string; args: string[] } };
      };
      assert.equal(parsed.mcpServers.point2ai.command, 'node');
      assert.ok(parsed.mcpServers.point2ai.args[0]?.endsWith(path.join('packages', 'cli', 'dist', 'index.js')));
      assert.equal(parsed.mcpServers.point2ai.args[1], 'mcp');
    }
  } finally {
    if (prevHome === undefined) delete process.env.POINT2AI_HOME;
    else process.env.POINT2AI_HOME = prevHome;
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('formatBatchListTable renders aligned terminal table for open/resolved web/image batches', () => {
  assert.equal(formatBatchListTable([]), '暂无批注记录。');

  const table = formatBatchListTable([
    {
      id: 'b_20261210_abc123',
      mode: 'web',
      status: 'open',
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
      itemCount: 2,
      title: 'Dashboard',
      targetLabel: 'http://localhost:5173/',
      previewNotes: ['调整顶部按钮间距'],
    },
    {
      id: 'b_20261210_def456',
      mode: 'image',
      status: 'resolved',
      createdAt: '2026-12-10T00:01:00.000Z',
      updatedAt: '2026-12-10T00:02:00.000Z',
      itemCount: 1,
      title: 'desktop.png',
      targetLabel: 'desktop.png',
      previewNotes: ['对齐弹窗右侧边距'],
    },
  ]);

  const lines = table.split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[0]!, /ID\s+模式\s+状态\s+条数\s+目标\s+首条批注/);
  assert.match(lines[2]!, /b_20261210_abc123.*网页.*待处理.*2.*调整顶部按钮间距/);
  assert.match(lines[3]!, /b_20261210_def456.*图像.*已完成.*1.*对齐弹窗右侧边距/);
});

test('stop leaves an unrelated process alone when its PID was recycled into the PID file', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-cli-stop-'));
  const prevHome = process.env.POINT2AI_HOME;
  process.env.POINT2AI_HOME = homeDir;
  const bystander = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    await once(bystander, 'spawn');
    const out: string[] = [];
    const io = { stdout: (l: string) => out.push(l), stderr: (l: string) => out.push(l) };
    for (const [file, args] of [
      ['hub.pid', ['stop', '--port', '1']],
      ['hotkey.pid', ['hotkey', 'stop']],
    ] as const) {
      if (file === 'hotkey.pid' && process.platform !== 'darwin') continue;
      const pidFile = path.join(homeDir, file);
      await fs.writeFile(pidFile, `${bystander.pid}\n`);
      assert.equal(await runCli([...args], io), 0);
      assert.match(out.at(-1) ?? '', /未在运行/);
      await assert.rejects(fs.access(pidFile), 'stale PID file is cleaned up');
    }
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(bystander.exitCode, null);
    assert.equal(bystander.signalCode, null);
  } finally {
    bystander.kill();
    if (prevHome === undefined) delete process.env.POINT2AI_HOME;
    else process.env.POINT2AI_HOME = prevHome;
    await fs.rm(homeDir, { recursive: true, force: true });
  }
});

test('POINT2AI_LANG=en switches terminal output to English', async () => {
  process.env.POINT2AI_LANG = 'en';
  try {
    const out: string[] = [];
    const io = { stdout: (l: string) => out.push(l), stderr: (l: string) => out.push(l) };
    await runCli(['help'], io);
    await runCli(['nope'], io);
    out.push(formatBatchListTable([]));
    assert.match(out.join('\n'), /Usage:[\s\S]*Unknown command: nope[\s\S]*No annotations yet\./);
    assert.doesNotMatch(out.join('\n'), /[\u4e00-\u9fff]/);
  } finally {
    process.env.POINT2AI_LANG = 'zh';
  }
});
