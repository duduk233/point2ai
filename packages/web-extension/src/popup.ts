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
import { loadLocale, locale, t, type Messages } from './i18n.js';
import { copyTextToClipboard } from './page-bridge.js';

const START_DAEMON_COMMAND = 'point2ai start --daemon';

const statusEl = document.getElementById('hub-status') as HTMLSpanElement;
const openCountEl = document.getElementById('open-count-pill') as HTMLSpanElement;
const toggleBtn = document.getElementById('toggle-picker-btn') as HTMLButtonElement;
const openAnnotatorBtn = document.getElementById('open-annotator-btn') as HTMLButtonElement;
const offlineBoxEl = document.getElementById('offline-box') as HTMLDivElement;
const copyCmdBtn = document.getElementById('copy-cmd-btn') as HTMLButtonElement;
const retryHealthBtn = document.getElementById('retry-health-btn') as HTMLButtonElement;
const portInput = document.getElementById('port-input') as HTMLInputElement;
const webMcpToggle = document.getElementById('webmcp-toggle') as HTMLInputElement;
const localeSelect = document.getElementById('locale-select') as HTMLSelectElement;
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
  statusEl.classList.remove('online', 'error');
  if (res.ok) {
    statusEl.classList.add('online');
    statusEl.textContent = t.statusOnline;
    openCountEl.classList.add('show');
    openCountEl.classList.toggle('has-pending', res.openCount > 0);
    openCountEl.textContent = t.openCount(res.openCount);
    offlineBoxEl.classList.remove('show');
  } else {
    // Not running is a normal state: annotating and copying work without the service.
    const broken = !res.offline;
    statusEl.classList.toggle('error', broken);
    statusEl.textContent = broken
      ? t.statusBroken(String(res.status ?? '—'))
      : t.statusCopyMode;
    openCountEl.classList.remove('show', 'has-pending');
    offlineBoxEl.classList.add('show');
  }
}

async function checkHealth(port: number): Promise<HubHealthResponse> {
  statusEl.classList.remove('online', 'error');
  statusEl.textContent = t.statusChecking;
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
    ? `${t.startPicking} (${formatted})`
    : t.startPicking;
}

async function getActiveTabUrl(): Promise<string | undefined> {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0]?.url;
  } catch {
    return undefined;
  }
}

function renderStaticText(): void {
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  for (const el of document.querySelectorAll<HTMLElement>('[data-t]')) {
    const text = t[el.dataset.t as keyof Messages];
    if (typeof text === 'string') el.textContent = text;
  }
}

async function init(): Promise<void> {
  await loadLocale();
  renderStaticText();
  try {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.hubPort,
      STORAGE_KEYS.webMcpBridge,
      STORAGE_KEYS.locale,
    ]);
    currentPort = normalizeHubPort(stored[STORAGE_KEYS.hubPort]);
    webMcpToggle.checked = stored[STORAGE_KEYS.webMcpBridge] === true;
    localeSelect.value = String(stored[STORAGE_KEYS.locale] ?? '');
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
    setNotice(t.portInvalid);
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
    setNotice(t.workbenchNeedsHub);
    return;
  }

  await chrome.tabs.create({ url: `http://127.0.0.1:${validPort}/` });
  window.close();
});

copyCmdBtn.addEventListener('click', async () => {
  setNotice('');
  const copied = await copyTextToClipboard(START_DAEMON_COMMAND);
  if (copied) {
    copyCmdBtn.textContent = t.copied;
    setNotice(t.copiedStartCommand, 'info');
    window.setTimeout(() => {
      copyCmdBtn.textContent = t.copyStartCommand;
    }, 1800);
  } else {
    setNotice(t.copyCommandFailed);
  }
});

retryHealthBtn.addEventListener('click', async () => {
  setNotice('');
  const health = await checkHealth(currentPort);
  if (health.ok) {
    setNotice(t.statusOnline, 'info');
  }
});

savePortBtn.addEventListener('click', async () => {
  setNotice('');
  const validPort = parseValidHubPort(portInput.value);
  if (validPort === null) {
    setNotice(t.portInvalid);
    return;
  }

  currentPort = validPort;
  portInput.value = String(validPort);
  await chrome.storage.local.set({ [STORAGE_KEYS.hubPort]: validPort });
  await checkHealth(validPort);
  setNotice(t.portSaved(validPort), 'info');
});

webMcpToggle.addEventListener('change', async () => {
  await chrome.storage.local.set({ [STORAGE_KEYS.webMcpBridge]: webMcpToggle.checked });
  setNotice(t.webMcpChanged(webMcpToggle.checked), 'info');
});

localeSelect.addEventListener('change', async () => {
  if (localeSelect.value) {
    await chrome.storage.local.set({ [STORAGE_KEYS.locale]: localeSelect.value });
  } else {
    await chrome.storage.local.remove(STORAGE_KEYS.locale);
  }
  setNotice('');
  await loadLocale();
  renderStaticText();
  if (lastHealth) renderStatus(lastHealth);
  await loadShortcutLabel();
});

renderStaticText();
void init();
