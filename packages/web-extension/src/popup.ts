import {
  DEFAULT_HUB_PORT,
  STORAGE_KEYS,
  TOGGLE_COMMAND,
  normalizeHubPort,
  parseValidHubPort,
  type ExtensionMessage,
  type HubHealthResponse,
  type ToggleResponse,
} from './messages.js';
import {
  formatShortcutForDisplay,
  formatToggleError,
  isMacOs,
} from './utils.js';

const START_DAEMON_COMMAND = 'point2ai start --daemon';

const statusEl = document.getElementById('hub-status') as HTMLSpanElement;
const openCountEl = document.getElementById('open-count-pill') as HTMLSpanElement;
const toggleBtn = document.getElementById('toggle-picker-btn') as HTMLButtonElement;
const openAnnotatorBtn = document.getElementById('open-annotator-btn') as HTMLButtonElement;
const offlineBoxEl = document.getElementById('offline-box') as HTMLDivElement;
const copyCmdBtn = document.getElementById('copy-cmd-btn') as HTMLButtonElement;
const retryHealthBtn = document.getElementById('retry-health-btn') as HTMLButtonElement;
const portInput = document.getElementById('port-input') as HTMLInputElement;
const savePortBtn = document.getElementById('save-port-btn') as HTMLButtonElement;
const noticeEl = document.getElementById('notice') as HTMLDivElement;

let currentPort = DEFAULT_HUB_PORT;
let lastHealth: HubHealthResponse | null = null;

function setNotice(text: string, tone: 'error' | 'info' = 'error'): void {
  noticeEl.classList.toggle('info', tone === 'info');
  noticeEl.textContent = text;
}

function renderStatus(res: HubHealthResponse): void {
  lastHealth = res;
  statusEl.classList.remove('online', 'offline');
  if (res.ok) {
    statusEl.classList.add('online');
    statusEl.textContent = '本地服务已就绪';
    openCountEl.classList.add('show');
    openCountEl.classList.toggle('has-pending', res.openCount > 0);
    openCountEl.textContent = `待处理 ${res.openCount} 批`;
    offlineBoxEl.classList.remove('show');
  } else {
    statusEl.classList.add('offline');
    statusEl.textContent =
      res.offline === false && res.status
        ? `本地服务异常 (${res.status})`
        : '本地服务未启动';
    openCountEl.classList.remove('show', 'has-pending');
    offlineBoxEl.classList.add('show');
  }
}

async function checkHealth(port: number): Promise<HubHealthResponse> {
  statusEl.classList.remove('online', 'offline');
  statusEl.textContent = '检测中…';
  try {
    const res = (await chrome.runtime.sendMessage<ExtensionMessage, HubHealthResponse>({
      type: 'CHECK_HUB_HEALTH',
      port,
    })) as HubHealthResponse;
    renderStatus(res);
    return res;
  } catch {
    const fallback: HubHealthResponse = {
      ok: false,
      port,
      offline: true,
      error: 'Background unavailable',
    };
    renderStatus(fallback);
    return fallback;
  }
}

async function loadShortcutLabel(): Promise<void> {
  const isMac = isMacOs();
  let formatted = '';
  try {
    if (typeof chrome.commands?.getAll === 'function') {
      const commands = await chrome.commands.getAll();
      const toggleCmd = commands.find((cmd) => cmd.name === TOGGLE_COMMAND);
      formatted = formatShortcutForDisplay(toggleCmd?.shortcut, isMac);
    }
  } catch {
    // Fallback below if commands API is unavailable
  }

  toggleBtn.textContent = formatted
    ? `开启页面拾取 (${formatted})`
    : '开启页面拾取';
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function getActiveTabUrl(): Promise<string | undefined> {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0]?.url;
  } catch {
    return undefined;
  }
}

async function init(): Promise<void> {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.hubPort);
    currentPort = normalizeHubPort(stored[STORAGE_KEYS.hubPort]);
  } catch {
    currentPort = DEFAULT_HUB_PORT;
  }
  portInput.value = String(currentPort);
  await Promise.all([loadShortcutLabel(), checkHealth(currentPort)]);
}

toggleBtn.addEventListener('click', async () => {
  setNotice('');
  const tabUrl = await getActiveTabUrl();
  try {
    const res = (await chrome.runtime.sendMessage<ExtensionMessage, ToggleResponse>({
      type: 'TOGGLE_PICKER_FROM_POPUP',
    })) as ToggleResponse;
    if (res.ok) {
      window.close();
      return;
    }
    setNotice(formatToggleError(res.error, tabUrl));
  } catch (err) {
    const raw = err instanceof Error ? err.message : '';
    setNotice(formatToggleError(raw, tabUrl));
  }
});

openAnnotatorBtn.addEventListener('click', async () => {
  setNotice('');
  const validPort = parseValidHubPort(portInput.value);
  if (validPort === null) {
    setNotice('请输入 1–65535 之间的有效端口号');
    return;
  }

  if (validPort !== currentPort) {
    currentPort = validPort;
    portInput.value = String(validPort);
    await chrome.storage.local.set({ [STORAGE_KEYS.hubPort]: validPort });
  }

  const health =
    lastHealth && lastHealth.port === validPort
      ? lastHealth
      : await checkHealth(validPort);

  if (!health.ok) {
    setNotice('本地服务未启动，请先启动服务后再打开工作台');
    return;
  }

  await chrome.tabs.create({ url: `http://127.0.0.1:${validPort}/` });
  window.close();
});

copyCmdBtn.addEventListener('click', async () => {
  setNotice('');
  const copied = await copyText(START_DAEMON_COMMAND);
  if (copied) {
    copyCmdBtn.textContent = '已复制';
    setNotice('已复制启动命令到剪贴板', 'info');
    window.setTimeout(() => {
      copyCmdBtn.textContent = '复制启动命令';
    }, 1800);
  } else {
    setNotice('无法自动复制，请手动复制上方命令');
  }
});

retryHealthBtn.addEventListener('click', async () => {
  setNotice('');
  const health = await checkHealth(currentPort);
  if (health.ok) {
    setNotice('本地服务已就绪', 'info');
  }
});

savePortBtn.addEventListener('click', async () => {
  setNotice('');
  const validPort = parseValidHubPort(portInput.value);
  if (validPort === null) {
    setNotice('请输入 1–65535 之间的有效端口号');
    return;
  }

  currentPort = validPort;
  portInput.value = String(validPort);
  await chrome.storage.local.set({ [STORAGE_KEYS.hubPort]: validPort });
  await checkHealth(validPort);
  setNotice(`已保存端口 :${validPort}`, 'info');
});

void init();
