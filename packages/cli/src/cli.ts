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
  fetchHubHealth as checkHubHealth,
  resolveHubConfig,
  tr,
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
  return tr(
    `point2ai — 跨技术栈原地 UI 批注工具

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
  help                                     显示帮助信息`,
    `point2ai — point at the UI, tell your AI what to change

Usage:
  point2ai <command> [options]

Commands:
  setup (doctor)                           Check builds and services, print MCP and extension setup
  start [--port 4242] [--daemon]           Start the local Hub (workbench at /, image canvas at /annotate)
  stop [--port 4242]                       Stop the background Hub
  status [--port 4242]                     Show Hub health and the number of open batches
  capture [--interactive|--window|--full] [--tab]  Take a screenshot on macOS and annotate it
  hotkey <start|stop|status> [--hotkey option+shift+a]  Manage the macOS screenshot hotkey and menu bar icon
  annotate [imagePath]                     Open the image canvas, optionally with a local image
  latest [--json] [--only-open] [--copy]   Print the latest batch
  list [--limit 10] [--open] [--mode web|image] [--json]  List batches
  show <id> [--json]                       Print one batch
  resolve [id]                             Mark a batch (default: the latest open one) as done
  mcp                                      Run the stdio JSON-RPC MCP server
  help                                     Show this help

Set POINT2AI_LANG=zh for Chinese output.`,
  );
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

/**
 * PIDs are recycled after a crash or reboot, so a PID file alone does not prove what is
 * running. Returns null when the platform offers no way to look the command line up.
 */
async function readProcessCommand(pid: number): Promise<string | null> {
  if (process.platform === 'win32') return null;
  try {
    const { stdout } = await execFileAsync('ps', ['-p', String(pid), '-o', 'command=']);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

function isHubCommand(command: string): boolean {
  return /(?:^|\s)start(?:\s|$)/.test(command) && /point2ai|cli[\\/]dist[\\/]index\.js/.test(command);
}

async function isOwnHubProcess(pid: number, reportedPid: number | undefined): Promise<boolean> {
  const command = await readProcessCommand(pid);
  return command === null ? reportedPid === pid : isHubCommand(command);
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
  throw new Error(tr(`等待 point2ai Hub 启动超时 (127.0.0.1:${port})`, `Timed out waiting for the point2ai Hub (127.0.0.1:${port})`));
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
    io.stderr(tr(`未能自动打开浏览器，请手动访问: ${url}`, `Could not open the browser. Please visit: ${url}`));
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
    throw new Error(tr(`暂存图片失败 (${res.status}): ${text}`, `Could not hand the image to the Hub (${res.status}): ${text}`));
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
    return tr('暂无批注记录。', 'No annotations yet.');
  }

  const rows = summaries.map((s) => ({
    id: s.id,
    mode: s.mode === 'web' ? tr('网页', 'web') : tr('图像', 'image'),
    status: s.status === 'open' ? tr('待处理', 'open') : tr('已完成', 'done'),
    count: String(s.itemCount),
    target: truncateDisplay(s.targetLabel.replace(/\s+/g, ' '), 30),
    note: truncateDisplay((s.previewNotes[0] ?? '').replace(/\s+/g, ' '), 36),
  }));

  const headers = {
    id: 'ID',
    mode: tr('模式', 'Mode'),
    status: tr('状态', 'Status'),
    count: tr('条数', 'Items'),
    target: tr('目标', 'Target'),
    note: tr('首条批注', 'First note'),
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

  io.stdout(tr('point2ai 环境检查与接入配置', 'point2ai setup'));
  io.stdout('');
  io.stdout(tr('[构建产物]', '[Builds]'));
  let missingCount = 0;
  for (const item of artifacts) {
    const ok = existsSync(item.path);
    if (!ok) missingCount += 1;
    const mark = ok ? '✓' : '✗';
    const statusLabel = ok ? item.path : tr(`缺失 (${item.path})`, `missing (${item.path})`);
    io.stdout(`  ${mark} ${padDisplay(item.name, 14)} ${statusLabel}`);
  }
  if (missingCount > 0) {
    io.stdout(tr('  提示: 存在未构建产物，请在仓库根目录执行 `npm run build`。', '  Some builds are missing. Run `npm run build` in the repository root.'));
  }

  io.stdout('');
  io.stdout(tr('[本地环境]', '[Local environment]'));
  io.stdout(tr(`  • POINT2AI_HOME  ${homeDir} (${homeExists ? '已存在' : '首次写入时自动创建'})`, `  • POINT2AI_HOME  ${homeDir} (${homeExists ? 'exists' : 'created on first write'})`));
  if (health) {
    io.stdout(
      tr(`  • Hub 服务       运行中 http://127.0.0.1:${health.port}/ (待处理: ${health.openCount})`, `  • Hub            running at http://127.0.0.1:${health.port}/ (open: ${health.openCount})`),
    );
  } else {
    io.stdout(tr(`  • Hub 服务       未运行 (端口 ${port}，可执行 \`point2ai start --daemon\` 启动)`, `  • Hub            not running (port ${port}, start it with \`point2ai start --daemon\`)`));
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
  io.stdout(tr('[1. MCP 配置（可直接粘贴到 Antigravity / OpenCode / Claude Code / Cursor）]', '[1. MCP config (paste into Antigravity / OpenCode / Claude Code / Cursor)]'));
  io.stdout(JSON.stringify(mcpSnippet, null, 2));

  io.stdout('');
  io.stdout(tr('[2. Chrome / Edge 网页批注扩展]', '[2. Chrome / Edge extension]'));
  io.stdout(tr(`  • 扩展加载目录: ${webExtensionDistDir}`, `  • Folder: ${webExtensionDistDir}`));
  io.stdout(tr(`  • 页面拾取快捷键: ${shortcut}`, `  • Shortcut: ${shortcut}`));
  io.stdout(tr('  • 加载步骤: 打开 chrome://extensions/ -> 开启「开发者模式」->「加载已解压的扩展程序」', '  • To load it: open chrome://extensions/, turn on Developer mode, click "Load unpacked"'));

  io.stdout('');
  io.stdout(tr('[3. 常用启动命令]', '[3. Common commands]'));
  io.stdout(`  node ${cliDistEntry} start --daemon`);
  if (process.platform === 'darwin') {
    io.stdout(tr(`  node ${cliDistEntry} hotkey start   # 全局截屏热键 (Option+Shift+A)`, `  node ${cliDistEntry} hotkey start   # global screenshot hotkey (Option+Shift+A)`));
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
    io.stderr(tr('全局截屏热键目前仅支持 macOS；其他平台可通过系统快捷键绑定 `point2ai capture`。', 'The global screenshot hotkey is macOS only.'));
    return 1;
  }

  const action = subcommand ?? 'status';
  const pidFile = getHotkeyPidFilePath(homeDir);
  const hotkeyBin = resolveHotkeyBinaryPath();

  if (action === 'status') {
    const meta = await readHotkeyMeta(pidFile);
    if (meta && isProcessAlive(meta.pid)) {
      const label = meta.hotkey ? `${meta.hotkey}${meta.symbol ? ` (${meta.symbol})` : ''}` : tr('未知热键', 'unknown hotkey');
      io.stdout(tr(`全局截屏热键运行中: ${label} (PID ${meta.pid}, 端口 ${meta.port ?? port})`, `Screenshot hotkey is running: ${label} (PID ${meta.pid}, port ${meta.port ?? port})`));
      return 0;
    }
    io.stdout(tr('全局截屏热键未运行（可执行 `point2ai hotkey start` 启动）。', 'Screenshot hotkey is not running (start it with `point2ai hotkey start`).'));
    return 0;
  }

  if (action === 'stop') {
    const meta = await readHotkeyMeta(pidFile);
    const command = meta && isProcessAlive(meta.pid) ? await readProcessCommand(meta.pid) : null;
    if (!meta || !command?.includes(path.basename(hotkeyBin))) {
      await fs.rm(pidFile, { force: true }).catch(() => undefined);
      io.stdout(tr('全局截屏热键未在运行。', 'Screenshot hotkey is not running.'));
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
    io.stdout(tr(`已停止全局截屏热键 (PID ${meta.pid})`, `Screenshot hotkey stopped (PID ${meta.pid})`));
    return 0;
  }

  if (action !== 'start') {
    io.stderr(tr(`未知 hotkey 子命令: ${action}，可用: start | stop | status`, `Unknown hotkey command: ${action}. Use start | stop | status`));
    return 1;
  }

  if (!existsSync(hotkeyBin)) {
    io.stderr(tr(`未找到 macOS 热键程序 (${hotkeyBin})，请先在仓库根目录运行 \`npm run build\`。`, `The macOS hotkey program is missing (${hotkeyBin}). Run \`npm run build\` in the repository root first.`));
    return 1;
  }

  const existing = await readHotkeyMeta(pidFile);
  if (existing && isProcessAlive(existing.pid)) {
    const label = existing.hotkey
      ? `${existing.hotkey}${existing.symbol ? ` (${existing.symbol})` : ''}`
      : 'Option+Shift+A';
    io.stdout(tr(`全局截屏热键已在运行: ${label} (PID ${existing.pid})`, `Screenshot hotkey is already running: ${label} (PID ${existing.pid})`));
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
    io.stderr(tr(`无效热键组合: ${hotkeyCombo}（示例: option+shift+a 或 cmd+shift+s）`, `Invalid hotkey: ${hotkeyCombo} (examples: option+shift+a, cmd+shift+s)`));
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
    io.stdout(tr(`全局截屏热键运行中（前台模式）: ${formattedHotkey}`, `Screenshot hotkey is running in the foreground: ${formattedHotkey}`));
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
      io.stdout(tr(`✅ 全局截屏热键已启动: ${formattedHotkey} (PID ${meta.pid})`, `✅ Screenshot hotkey started: ${formattedHotkey} (PID ${meta.pid})`));
      io.stdout(tr('提示: 在任意应用或游戏前台按下热键即可直接框选截屏并弹出独立批注窗口。', 'Press it in any app or game to select an area and annotate it.'));
      return 0;
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  io.stderr(tr('启动全局截屏热键超时或失败（可能热键组合已被其他应用占用）。', 'Could not start the screenshot hotkey. Another app may already use this combination.'));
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
      tr('原生系统截图仅支持 macOS；其他平台请使用 `point2ai annotate <imagePath>` 或打开画布贴图。', 'Screen capture is macOS only. Use `point2ai annotate <imagePath>` or paste into the canvas instead.'),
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
      io.stdout(tr('已取消截图。', 'Capture cancelled.'));
      return 0;
    }

    try {
      const stat = await fs.stat(tmpPng);
      if (stat.size === 0) {
        io.stdout(tr('已取消截图。', 'Capture cancelled.'));
        return 0;
      }
    } catch {
      io.stdout(tr('已取消截图。', 'Capture cancelled.'));
      return 0;
    }

    await ensureHubRunning(port, homeDir);
    const staged = await stageImageFileToHub(port, tmpPng, 'screencapture.png');
    const appMode = !flags.tab;
    const targetUrl = buildAnnotatorUrl(port, staged.url, appMode);
    io.stdout(tr(`截图已就绪，正在打开批注窗口: ${targetUrl}`, `Opening the screenshot: ${targetUrl}`));
    io.stdout(tr('提示: 在画布中框选或点选目标并写好批注，点击「提交」即可同步给 AI 工具。', 'Mark what should change and click Submit to hand it to your AI tool.'));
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
            tr(`Hub 已在运行: http://127.0.0.1:${existing.port}/ (待处理: ${existing.openCount})`, `Hub is already running: http://127.0.0.1:${existing.port}/ (open: ${existing.openCount})`),
          );
          return 0;
        }
        const pid = await spawnBackgroundHub(port, cfg.homeDir);
        io.stdout(tr(`point2ai Hub 已在后台启动${pid ? ` (PID ${pid})` : ''}`, `point2ai Hub started in the background${pid ? ` (PID ${pid})` : ''}`));
        io.stdout(tr(`工作台:   http://127.0.0.1:${port}/`, `Workbench: http://127.0.0.1:${port}/`));
        io.stdout(tr(`批注画布: http://127.0.0.1:${port}/annotate`, `Canvas:    http://127.0.0.1:${port}/annotate`));
        io.stdout(tr(`数据目录: ${cfg.homeDir}`, `Data:      ${cfg.homeDir}`));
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

      io.stdout(tr(`point2ai Hub 已启动: ${info.url}/`, `point2ai Hub started: ${info.url}/`));
      io.stdout(tr(`工作台:   ${info.url}/`, `Workbench: ${info.url}/`));
      io.stdout(tr(`批注画布: ${info.url}/annotate`, `Canvas:    ${info.url}/annotate`));
      io.stdout(tr(`数据目录: ${store.homeDir}`, `Data:      ${store.homeDir}`));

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
      const recordedPid = await readPidFile(pidFile);
      const health = await checkHubHealth(port);
      const pid =
        recordedPid &&
        isProcessAlive(recordedPid) &&
        (await isOwnHubProcess(recordedPid, health?.pid))
          ? recordedPid
          : null;
      if (!pid) {
        if (recordedPid) {
          await removePidFileIfMatches(pidFile, recordedPid);
        }
        if (health) {
          io.stderr(
            tr(`端口 ${health.port} 上的 Hub 不是由 \`point2ai start\` 启动的${health.pid ? ` (PID ${health.pid})` : ''}，可能由 DeepSeek Harness 插件托管。请在启动它的应用中停止。`, `The Hub on port ${health.port} was not started by \`point2ai start\`${health.pid ? ` (PID ${health.pid})` : ''}. The DeepSeek Harness plugin may be running it. Stop it in the app that started it.`),
          );
          return 1;
        }
        io.stdout(tr('Hub 未在运行。', 'Hub is not running.'));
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
      io.stdout(tr(`point2ai Hub 已停止 (PID ${pid})`, `point2ai Hub stopped (PID ${pid})`));
      return 0;
    }

    case 'status': {
      const health = await checkHubHealth(port);
      if (health) {
        io.stdout(
          tr(`Hub 运行中: http://127.0.0.1:${health.port}/ (待处理: ${health.openCount}, 数据目录: ${health.homeDir})`, `Hub is running: http://127.0.0.1:${health.port}/ (open: ${health.openCount}, data: ${health.homeDir})`),
        );
      } else {
        const openLocal = await store.listBatches({ status: 'open' });
        io.stdout(
          tr(`Hub 未运行 (端口 ${port}, 本地待处理: ${openLocal.length}, 数据目录: ${store.homeDir})`, `Hub is not running (port ${port}, open batches on disk: ${openLocal.length}, data: ${store.homeDir})`),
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
      io.stdout(tr(`正在打开批注画布: ${targetUrl}`, `Opening the canvas: ${targetUrl}`));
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
        io.stdout(tr('暂无批注记录。', 'No annotations yet.'));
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
        io.stderr(tr('用法: point2ai show <id> [--json]', 'Usage: point2ai show <id> [--json]'));
        return 1;
      }
      const batch = await store.getBatch(id);
      if (!batch) {
        io.stderr(tr(`未找到批注批次: ${id}`, `Batch not found: ${id}`));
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
        io.stderr(id ? tr(`未找到批注批次: ${id}`, `Batch not found: ${id}`) : tr('没有可标记完成的待处理批注。', 'There is no open batch to resolve.'));
        return 1;
      }
      io.stdout(tr(`Resolved ${updated.id} (${updated.status}) · 已标记完成`, `Resolved ${updated.id} (${updated.status})`));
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
      io.stderr(tr(`未知命令: ${command}`, `Unknown command: ${command}`));
      io.stdout(getHelpText());
      return 1;
  }
}
