import { execFile, spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  BatchStore,
  copyToClipboard,
  createHubServer,
  resolveHubConfig,
} from '@point2ai/hub';
import { startMcpStdioServer } from '@point2ai/mcp';
import {
  formatBatchMarkdown,
  type AnnotationMode,
  type BatchSummary,
} from '@point2ai/protocol';

const execFileAsync = promisify(execFile);

export interface CliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

const DEFAULT_IO: CliIo = {
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
};

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const VALUE_FLAGS = new Set(['port', 'limit', 'mode', 'hotkey']);

export function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '-h') {
      flags.help = true;
      continue;
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }

    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      const key = arg.slice(2, eqIdx);
      const val = arg.slice(eqIdx + 1);
      flags[key] = val;
      continue;
    }

    const key = arg.slice(2);
    const next = argv[i + 1];
    if (VALUE_FLAGS.has(key) && next !== undefined && !next.startsWith('-')) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }

  return { positionals, flags };
}

function getHelpText(): string {
  return `point2ai — 跨技术栈原地 UI 批注工具

用法:
  point2ai <command> [options]

命令:
  setup (doctor)                           检查构建产物与服务状态，输出 MCP / 浏览器扩展接入配置
  start [--port 4242] [--daemon]           启动本地 Hub（工作台 / 与图像画布 /annotate）
  stop [--port 4242]                       停止后台运行的 Hub 服务
  status [--port 4242]                     查看 Hub 健康状态与本地待处理批注数
  capture [--interactive|--window|--full] [--tab]  macOS 截图并打开独立批注窗口
  hotkey <start|stop|status> [--hotkey option+shift+a]  管理 macOS 全局截屏热键与菜单栏图标
  annotate [imagePath]                     打开图像批注画布（可选直接载入本地图片）
  latest [--json] [--only-open] [--copy]   输出最新批注批次
  list [--limit 10] [--open] [--mode web|image] [--json]  列出批注批次
  show <id> [--json]                       查看指定 ID 的批注详情
  resolve [id]                             将指定批次（或最新待处理批次）标记为已完成
  mcp                                      启动 stdio JSON-RPC MCP Server
  help                                     显示帮助信息`;
}

function resolvePortFlag(flags: Record<string, string | boolean>, fallbackPort: number): number {
  const raw = flags.port;
  if (typeof raw === 'string') {
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n) && n > 0 && n <= 65535) {
      return n;
    }
  }
  return fallbackPort;
}

function resolveModeFlag(flags: Record<string, string | boolean>): AnnotationMode | undefined {
  const raw = flags.mode;
  return raw === 'web' || raw === 'image' ? raw : undefined;
}

function safeRealpath(targetPath: string): string {
  try {
    return realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

function resolveRepoRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    if (
      existsSync(path.join(dir, 'packages', 'cli', 'package.json')) &&
      existsSync(path.join(dir, 'packages', 'hub', 'package.json'))
    ) {
      return safeRealpath(dir);
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return safeRealpath(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'));
}

function resolveCliEntryPath(): string {
  const siblingIndex = fileURLToPath(new URL('./index.js', import.meta.url));
  if (existsSync(siblingIndex)) {
    return safeRealpath(siblingIndex);
  }
  const repoRoot = resolveRepoRoot();
  return safeRealpath(path.join(repoRoot, 'packages', 'cli', 'dist', 'index.js'));
}

function getWebShortcutForPlatform(platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin' ? 'Option+Shift+P' : 'Alt+Shift+P';
}

function getPidFilePath(homeDir: string): string {
  return path.join(homeDir, 'hub.pid');
}

function getHotkeyPidFilePath(homeDir: string): string {
  return path.join(homeDir, 'hotkey.pid');
}

function resolveHotkeyBinaryPath(): string {
  const repoRoot = resolveRepoRoot();
  return safeRealpath(path.join(repoRoot, 'packages', 'macos-hotkey', 'dist', 'point2ai-hotkey'));
}

export function buildAnnotatorUrl(port: number, pathOrQuery: string, appMode: boolean): string {
  const normalized = pathOrQuery.startsWith('/') ? pathOrQuery : `/${pathOrQuery}`;
  const base = `http://127.0.0.1:${port}${normalized}`;
  if (!appMode) return base;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}app=1`;
}

export function findAppBrowserPath(platform: NodeJS.Platform = process.platform): string | null {
  if (platform !== 'darwin') return null;
  const candidates = [
    process.env.POINT2AI_APP_BROWSER,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

interface HotkeyMeta {
  pid: number;
  hotkey?: string;
  symbol?: string;
  port?: number;
}

async function readHotkeyMeta(pidFile: string): Promise<HotkeyMeta | null> {
  try {
    const raw = (await fs.readFile(pidFile, 'utf8')).trim();
    if (!raw) return null;
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw) as Partial<HotkeyMeta>;
      if (typeof parsed.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0) {
        return {
          pid: parsed.pid,
          hotkey: typeof parsed.hotkey === 'string' ? parsed.hotkey : undefined,
          symbol: typeof parsed.symbol === 'string' ? parsed.symbol : undefined,
          port: typeof parsed.port === 'number' ? parsed.port : undefined,
        };
      }
      return null;
    }
    const pid = Number.parseInt(raw, 10);
    return Number.isInteger(pid) && pid > 0 ? { pid } : null;
  } catch {
    return null;
  }
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readPidFile(pidFile: string): Promise<number | null> {
  try {
    const raw = await fs.readFile(pidFile, 'utf8');
    const pid = Number.parseInt(raw.trim(), 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function removePidFileIfMatches(pidFile: string, expectedPid: number): Promise<void> {
  const current = await readPidFile(pidFile);
  if (current === expectedPid) {
    await fs.rm(pidFile, { force: true }).catch(() => undefined);
  }
}

async function checkHubHealth(
  port: number,
): Promise<{ ok: boolean; port: number; homeDir: string; openCount: number } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(1000),
    });
    if (!res.ok) return null;
    return (await res.json()) as {
      ok: boolean;
      port: number;
      homeDir: string;
      openCount: number;
    };
  } catch {
    return null;
  }
}

async function spawnBackgroundHub(port: number, homeDir: string): Promise<number | undefined> {
  await fs.mkdir(homeDir, { recursive: true });
  const cliEntry = resolveCliEntryPath();
  const pidFile = getPidFilePath(homeDir);

  const child = spawn(process.execPath, [cliEntry, 'start', '--port', String(port)], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  child.unref();

  if (child.pid) {
    await fs.writeFile(pidFile, `${child.pid}\n`, 'utf8');
  }

  const deadline = Date.now() + 4500;
  while (Date.now() < deadline) {
    if (await checkHubHealth(port)) {
      return child.pid;
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  if (child.pid) {
    await removePidFileIfMatches(pidFile, child.pid);
  }
  throw new Error(`等待 point2ai Hub 启动超时 (127.0.0.1:${port})`);
}

async function ensureHubRunning(port: number, homeDir: string): Promise<void> {
  if (await checkHubHealth(port)) {
    return;
  }
  await spawnBackgroundHub(port, homeDir);
}

async function openUrlInBrowser(
  url: string,
  io: CliIo,
  opts?: { appMode?: boolean },
): Promise<void> {
  try {
    if (process.platform === 'darwin') {
      if (opts?.appMode) {
        const browserBin = findAppBrowserPath('darwin');
        if (browserBin) {
          const child = spawn(browserBin, [`--app=${url}`, '--window-size=1200,800'], {
            detached: true,
            stdio: 'ignore',
          });
          child.unref();
          return;
        }
      }
      await execFileAsync('open', [url]);
      return;
    }
    if (process.platform === 'linux') {
      await execFileAsync('xdg-open', [url]);
      return;
    }
    if (process.platform === 'win32') {
      await execFileAsync('cmd', ['/c', 'start', '', url]);
      return;
    }
  } catch {
    io.stderr(`未能自动打开浏览器，请手动访问: ${url}`);
  }
}

async function stageImageFileToHub(
  port: number,
  filePath: string,
  label?: string,
): Promise<{ stageId: string; url: string }> {
  const bytes = await fs.readFile(filePath);
  const res = await fetch(`http://127.0.0.1:${port}/api/staging`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: bytes.toString('base64'),
      label: label ?? path.basename(filePath),
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`暂存图片失败 (${res.status}): ${text}`);
  }
  const data = (await res.json()) as { stageId: string; url: string };
  return data;
}

function charDisplayWidth(ch: string): number {
  const code = ch.codePointAt(0) ?? 0;
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe6f) ||
    (code >= 0xff01 && code <= 0xff60) ||
    (code >= 0x1f300 && code <= 0x1faff)
  ) {
    return 2;
  }
  return 1;
}

function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += charDisplayWidth(ch);
  }
  return width;
}

function truncateDisplay(text: string, maxWidth: number): string {
  if (displayWidth(text) <= maxWidth) return text;
  let out = '';
  let w = 0;
  for (const ch of text) {
    const cw = charDisplayWidth(ch);
    if (w + cw > Math.max(1, maxWidth - 1)) {
      return `${out}…`;
    }
    out += ch;
    w += cw;
  }
  return out;
}

function padDisplay(text: string, targetWidth: number, alignRight = false): string {
  const w = displayWidth(text);
  const pad = Math.max(0, targetWidth - w);
  return alignRight ? `${' '.repeat(pad)}${text}` : `${text}${' '.repeat(pad)}`;
}

export function formatBatchListTable(summaries: BatchSummary[]): string {
  if (summaries.length === 0) {
    return '暂无批注记录。';
  }

  const rows = summaries.map((s) => ({
    id: s.id,
    mode: s.mode === 'web' ? '网页' : '图像',
    status: s.status === 'open' ? '待处理' : '已完成',
    count: String(s.itemCount),
    target: truncateDisplay(s.targetLabel.replace(/\s+/g, ' '), 30),
    note: truncateDisplay((s.previewNotes[0] ?? '').replace(/\s+/g, ' '), 36),
  }));

  const headers = {
    id: 'ID',
    mode: '模式',
    status: '状态',
    count: '条数',
    target: '目标',
    note: '首条批注',
  };

  const wId = Math.max(displayWidth(headers.id), ...rows.map((r) => displayWidth(r.id)));
  const wMode = Math.max(displayWidth(headers.mode), ...rows.map((r) => displayWidth(r.mode)));
  const wStatus = Math.max(displayWidth(headers.status), ...rows.map((r) => displayWidth(r.status)));
  const wCount = Math.max(displayWidth(headers.count), ...rows.map((r) => displayWidth(r.count)));
  const wTarget = Math.max(displayWidth(headers.target), ...rows.map((r) => displayWidth(r.target)));

  const formatRow = (r: typeof headers): string =>
    [
      padDisplay(r.id, wId),
      padDisplay(r.mode, wMode),
      padDisplay(r.status, wStatus),
      padDisplay(r.count, wCount, true),
      padDisplay(r.target, wTarget),
      r.note,
    ].join('  ');

  const lines = [
    formatRow(headers),
    `${'-'.repeat(wId)}  ${'-'.repeat(wMode)}  ${'-'.repeat(wStatus)}  ${'-'.repeat(wCount)}  ${'-'.repeat(wTarget)}  ${'-'.repeat(16)}`,
    ...rows.map(formatRow),
  ];

  return lines.join('\n');
}

async function runSetupCommand(port: number, homeDir: string, io: CliIo): Promise<number> {
  const repoRoot = resolveRepoRoot();
  const cliDistEntry = safeRealpath(path.join(repoRoot, 'packages', 'cli', 'dist', 'index.js'));
  const webExtensionDistDir = safeRealpath(path.join(repoRoot, 'packages', 'web-extension', 'dist'));

  const artifacts = [
    { name: 'hub', path: path.join(repoRoot, 'packages', 'hub', 'dist', 'index.js') },
    { name: 'mcp', path: path.join(repoRoot, 'packages', 'mcp', 'dist', 'index.js') },
    { name: 'annotator', path: path.join(repoRoot, 'packages', 'annotator', 'dist', 'index.html') },
    {
      name: 'web-extension',
      path: path.join(repoRoot, 'packages', 'web-extension', 'dist', 'manifest.json'),
    },
    ...(process.platform === 'darwin'
      ? [
          {
            name: 'macos-hotkey',
            path: path.join(repoRoot, 'packages', 'macos-hotkey', 'dist', 'point2ai-hotkey'),
          },
        ]
      : []),
  ];

  const homeExists = existsSync(homeDir);
  const health = await checkHubHealth(port);
  const shortcut = getWebShortcutForPlatform();

  io.stdout('point2ai 环境检查与接入配置');
  io.stdout('');
  io.stdout('[构建产物]');
  let missingCount = 0;
  for (const item of artifacts) {
    const ok = existsSync(item.path);
    if (!ok) missingCount += 1;
    const mark = ok ? '✓' : '✗';
    const statusLabel = ok ? item.path : `缺失 (${item.path})`;
    io.stdout(`  ${mark} ${padDisplay(item.name, 14)} ${statusLabel}`);
  }
  if (missingCount > 0) {
    io.stdout('  提示: 存在未构建产物，请在仓库根目录执行 `npm run build`。');
  }

  io.stdout('');
  io.stdout('[本地环境]');
  io.stdout(`  • POINT2AI_HOME  ${homeDir} (${homeExists ? '已存在' : '首次写入时自动创建'})`);
  if (health) {
    io.stdout(
      `  • Hub 服务       运行中 http://127.0.0.1:${health.port}/ (待处理: ${health.openCount})`,
    );
  } else {
    io.stdout(`  • Hub 服务       未运行 (端口 ${port}，可执行 \`point2ai start --daemon\` 启动)`);
  }

  const mcpSnippet = {
    mcpServers: {
      point2ai: {
        command: 'node',
        args: [cliDistEntry, 'mcp'],
      },
    },
  };

  io.stdout('');
  io.stdout('[1. MCP 配置（可直接粘贴到 Antigravity / OpenCode / Claude Code / Cursor）]');
  io.stdout(JSON.stringify(mcpSnippet, null, 2));

  io.stdout('');
  io.stdout('[2. Chrome / Edge 网页批注扩展]');
  io.stdout(`  • 扩展加载目录: ${webExtensionDistDir}`);
  io.stdout(`  • 页面拾取快捷键: ${shortcut}`);
  io.stdout('  • 加载步骤: 打开 chrome://extensions/ -> 开启「开发者模式」->「加载已解压的扩展程序」');

  io.stdout('');
  io.stdout('[3. 常用启动命令]');
  io.stdout(`  node ${cliDistEntry} start --daemon`);
  if (process.platform === 'darwin') {
    io.stdout(`  node ${cliDistEntry} hotkey start   # 全局截屏热键 (Option+Shift+A)`);
  }
  io.stdout(`  node ${cliDistEntry} stop`);
  return 0;
}

async function runHotkeyCommand(
  subcommand: string | undefined,
  flags: Record<string, string | boolean>,
  port: number,
  homeDir: string,
  io: CliIo,
): Promise<number> {
  if (process.platform !== 'darwin') {
    io.stderr('全局截屏热键目前仅支持 macOS；其他平台可通过系统快捷键绑定 `point2ai capture`。');
    return 1;
  }

  const action = subcommand ?? 'status';
  const pidFile = getHotkeyPidFilePath(homeDir);
  const hotkeyBin = resolveHotkeyBinaryPath();

  if (action === 'status') {
    const meta = await readHotkeyMeta(pidFile);
    if (meta && isProcessAlive(meta.pid)) {
      const label = meta.hotkey ? `${meta.hotkey}${meta.symbol ? ` (${meta.symbol})` : ''}` : '未知热键';
      io.stdout(`全局截屏热键运行中: ${label} (PID ${meta.pid}, 端口 ${meta.port ?? port})`);
      return 0;
    }
    io.stdout('全局截屏热键未运行（可执行 `point2ai hotkey start` 启动）。');
    return 0;
  }

  if (action === 'stop') {
    const meta = await readHotkeyMeta(pidFile);
    if (!meta || !isProcessAlive(meta.pid)) {
      await fs.rm(pidFile, { force: true }).catch(() => undefined);
      io.stdout('全局截屏热键未在运行。');
      return 0;
    }
    try {
      process.kill(meta.pid, 'SIGTERM');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
    }
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline && isProcessAlive(meta.pid)) {
      await new Promise((r) => setTimeout(r, 80));
    }
    await fs.rm(pidFile, { force: true }).catch(() => undefined);
    io.stdout(`已停止全局截屏热键 (PID ${meta.pid})`);
    return 0;
  }

  if (action !== 'start') {
    io.stderr(`未知 hotkey 子命令: ${action}，可用: start | stop | status`);
    return 1;
  }

  if (!existsSync(hotkeyBin)) {
    io.stderr(`未找到 macOS 热键程序 (${hotkeyBin})，请先在仓库根目录运行 \`npm run build\`。`);
    return 1;
  }

  const existing = await readHotkeyMeta(pidFile);
  if (existing && isProcessAlive(existing.pid)) {
    const label = existing.hotkey
      ? `${existing.hotkey}${existing.symbol ? ` (${existing.symbol})` : ''}`
      : 'Option+Shift+A';
    io.stdout(`全局截屏热键已在运行: ${label} (PID ${existing.pid})`);
    return 0;
  }

  const hotkeyCombo =
    typeof flags.hotkey === 'string' && flags.hotkey.trim()
      ? flags.hotkey.trim()
      : process.env.POINT2AI_HOTKEY || 'option+shift+a';

  let formattedHotkey = hotkeyCombo;
  try {
    const check = await execFileAsync(hotkeyBin, ['--check-hotkey', '--hotkey', hotkeyCombo]);
    formattedHotkey = check.stdout.trim() || hotkeyCombo;
  } catch {
    io.stderr(`无效热键组合: ${hotkeyCombo}（示例: option+shift+a 或 cmd+shift+s）`);
    return 1;
  }

  await fs.mkdir(homeDir, { recursive: true });
  const cliEntry = resolveCliEntryPath();
  const launchArgs = [
    '--hotkey',
    hotkeyCombo,
    '--node',
    process.execPath,
    '--cli',
    cliEntry,
    '--port',
    String(port),
    '--pid-file',
    pidFile,
  ];
  if (flags['no-menubar']) {
    launchArgs.push('--no-menubar');
  }

  if (flags.foreground) {
    io.stdout(`全局截屏热键运行中（前台模式）: ${formattedHotkey}`);
    await execFileAsync(hotkeyBin, launchArgs);
    return 0;
  }

  const child = spawn(hotkeyBin, launchArgs, {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  });
  child.unref();

  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const meta = await readHotkeyMeta(pidFile);
    if (meta && isProcessAlive(meta.pid)) {
      io.stdout(`✅ 全局截屏热键已启动: ${formattedHotkey} (PID ${meta.pid})`);
      io.stdout('提示: 在任意应用或游戏前台按下热键即可直接框选截屏并弹出独立批注窗口。');
      return 0;
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  io.stderr('启动全局截屏热键超时或失败（可能热键组合已被其他应用占用）。');
  return 1;
}

async function runCaptureCommand(
  flags: Record<string, string | boolean>,
  port: number,
  homeDir: string,
  io: CliIo,
): Promise<number> {
  if (process.platform !== 'darwin') {
    io.stderr(
      '原生系统截图仅支持 macOS；其他平台请使用 `point2ai annotate <imagePath>` 或打开画布贴图。',
    );
    return 1;
  }

  const tmpPng = path.join(os.tmpdir(), `point2ai-capture-${Date.now()}.png`);
  const captureArgs = flags.full
    ? ['-x', tmpPng]
    : flags.window
      ? ['-w', '-x', tmpPng]
      : ['-i', '-x', tmpPng];

  try {
    try {
      await execFileAsync('screencapture', captureArgs);
    } catch {
      io.stdout('已取消截图。');
      return 0;
    }

    try {
      const stat = await fs.stat(tmpPng);
      if (stat.size === 0) {
        io.stdout('已取消截图。');
        return 0;
      }
    } catch {
      io.stdout('已取消截图。');
      return 0;
    }

    await ensureHubRunning(port, homeDir);
    const staged = await stageImageFileToHub(port, tmpPng, 'screencapture.png');
    const appMode = !flags.tab;
    const targetUrl = buildAnnotatorUrl(port, staged.url, appMode);
    io.stdout(`截图已就绪，正在打开批注窗口: ${targetUrl}`);
    io.stdout('提示: 在画布中框选或点选目标并写好批注，点击「提交」即可同步给 AI 工具。');
    await openUrlInBrowser(targetUrl, io, { appMode });
    return 0;
  } finally {
    await fs.rm(tmpPng, { force: true }).catch(() => undefined);
  }
}

export async function runCli(argv: string[], io: CliIo = DEFAULT_IO): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const command = positionals[0] ?? 'help';

  if (flags.help || command === 'help') {
    io.stdout(getHelpText());
    return 0;
  }

  const cfg = resolveHubConfig();
  const port = resolvePortFlag(flags, cfg.port);
  const store = new BatchStore({ homeDir: cfg.homeDir, maxBatches: cfg.maxBatches });

  switch (command) {
    case 'setup':
    case 'doctor':
      return runSetupCommand(port, cfg.homeDir, io);

    case 'start': {
      if (flags.daemon) {
        const existing = await checkHubHealth(port);
        if (existing) {
          io.stdout(
            `Hub 已在运行: http://127.0.0.1:${existing.port}/ (待处理: ${existing.openCount})`,
          );
          return 0;
        }
        const pid = await spawnBackgroundHub(port, cfg.homeDir);
        io.stdout(`point2ai Hub 已在后台启动${pid ? ` (PID ${pid})` : ''}`);
        io.stdout(`工作台:   http://127.0.0.1:${port}/`);
        io.stdout(`批注画布: http://127.0.0.1:${port}/annotate`);
        io.stdout(`数据目录: ${cfg.homeDir}`);
        return 0;
      }

      const hub = createHubServer({
        port,
        homeDir: cfg.homeDir,
        maxBatches: cfg.maxBatches,
        noClipboard: cfg.noClipboard,
        store,
      });
      const info = await hub.listen();
      const pidFile = getPidFilePath(store.homeDir);
      await fs.mkdir(store.homeDir, { recursive: true });
      await fs.writeFile(pidFile, `${process.pid}\n`, 'utf8');

      io.stdout(`point2ai Hub 已启动: ${info.url}/`);
      io.stdout(`工作台:   ${info.url}/`);
      io.stdout(`批注画布: ${info.url}/annotate`);
      io.stdout(`数据目录: ${store.homeDir}`);

      await new Promise<void>((resolve) => {
        let shuttingDown = false;
        const shutdown = () => {
          if (shuttingDown) return;
          shuttingDown = true;
          removePidFileIfMatches(pidFile, process.pid)
            .catch(() => undefined)
            .finally(() => {
              hub.close().finally(resolve);
            });
        };
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
      });
      return 0;
    }

    case 'stop': {
      const pidFile = getPidFilePath(cfg.homeDir);
      const pid = await readPidFile(pidFile);
      if (!pid) {
        const health = await checkHubHealth(port);
        if (health) {
          io.stderr(
            `端口 ${health.port} 上仍有 Hub 在运行，但未找到 PID 文件 (${pidFile})，请手动停止对应进程。`,
          );
          return 1;
        }
        io.stdout('Hub 未在运行（未找到 PID 文件）。');
        return 0;
      }

      try {
        process.kill(pid, 'SIGTERM');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') {
          throw err;
        }
      }

      const deadline = Date.now() + 2500;
      while (Date.now() < deadline && isProcessAlive(pid)) {
        await new Promise((r) => setTimeout(r, 100));
      }

      await fs.rm(pidFile, { force: true });
      io.stdout(`point2ai Hub 已停止 (PID ${pid})`);
      return 0;
    }

    case 'status': {
      const health = await checkHubHealth(port);
      if (health) {
        io.stdout(
          `Hub 运行中: http://127.0.0.1:${health.port}/ (待处理: ${health.openCount}, 数据目录: ${health.homeDir})`,
        );
      } else {
        const openLocal = await store.listBatches({ status: 'open' });
        io.stdout(
          `Hub 未运行 (端口 ${port}, 本地待处理: ${openLocal.length}, 数据目录: ${store.homeDir})`,
        );
      }
      return 0;
    }

    case 'capture':
      return runCaptureCommand(flags, port, cfg.homeDir, io);

    case 'hotkey':
      return runHotkeyCommand(positionals[1], flags, port, cfg.homeDir, io);

    case 'annotate': {
      const imagePath = positionals[1];
      await ensureHubRunning(port, cfg.homeDir);
      let targetUrl = `http://127.0.0.1:${port}/annotate`;
      if (imagePath) {
        const resolvedPath = path.resolve(imagePath);
        const staged = await stageImageFileToHub(port, resolvedPath);
        targetUrl = `http://127.0.0.1:${port}${staged.url}`;
      }
      io.stdout(`正在打开批注画布: ${targetUrl}`);
      await openUrlInBrowser(targetUrl, io);
      return 0;
    }

    case 'latest': {
      const onlyOpen = Boolean(flags['only-open']);
      const asJson = Boolean(flags.json);
      const doCopy = Boolean(flags.copy);
      const mode = resolveModeFlag(flags);

      const batch = await store.getLatest({ mode, onlyOpen });
      if (!batch) {
        io.stdout('暂无批注记录。');
        return 0;
      }

      const output = asJson ? JSON.stringify(batch, null, 2) : formatBatchMarkdown(batch);
      if (doCopy) {
        await copyToClipboard(output, { disabled: cfg.noClipboard });
      }
      io.stdout(output);
      return 0;
    }

    case 'list': {
      const limitRaw = typeof flags.limit === 'string' ? Number.parseInt(flags.limit, 10) : 10;
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 10;
      const status = flags.open ? 'open' : undefined;
      const mode = resolveModeFlag(flags);

      const summaries = await store.listBatches({ limit, status, mode });
      if (flags.json) {
        io.stdout(JSON.stringify(summaries, null, 2));
        return 0;
      }
      io.stdout(formatBatchListTable(summaries));
      return 0;
    }

    case 'show': {
      const id = positionals[1];
      if (!id) {
        io.stderr('用法: point2ai show <id> [--json]');
        return 1;
      }
      const batch = await store.getBatch(id);
      if (!batch) {
        io.stderr(`未找到批注批次: ${id}`);
        return 1;
      }
      const output = flags.json ? JSON.stringify(batch, null, 2) : formatBatchMarkdown(batch);
      io.stdout(output);
      return 0;
    }

    case 'resolve': {
      const id = positionals[1];
      const updated = await store.resolveBatch(id, 'cli');
      if (!updated) {
        io.stderr(id ? `未找到批注批次: ${id}` : '没有可标记完成的待处理批注。');
        return 1;
      }
      io.stdout(`Resolved ${updated.id} (${updated.status}) · 已标记完成`);
      return 0;
    }

    case 'mcp': {
      startMcpStdioServer({ homeDir: cfg.homeDir, store });
      await new Promise<void>((resolve) => {
        process.stdin.once('end', resolve);
        process.once('SIGINT', resolve);
        process.once('SIGTERM', resolve);
      });
      return 0;
    }

    default:
      io.stderr(`未知命令: ${command}`);
      io.stdout(getHelpText());
      return 1;
  }
}
