import {
  DEFAULT_HUB_PORT,
  STORAGE_KEYS,
  normalizeHubPort,
  type ExtensionMessage,
  type HubHealthResponse,
  type ToggleResponse,
} from './messages.js';

const statusEl = document.getElementById('hub-status') as HTMLSpanElement;
const toggleBtn = document.getElementById('toggle-picker-btn') as HTMLButtonElement;
const openAnnotatorBtn = document.getElementById('open-annotator-btn') as HTMLButtonElement;
const portInput = document.getElementById('port-input') as HTMLInputElement;
const savePortBtn = document.getElementById('save-port-btn') as HTMLButtonElement;
const noticeEl = document.getElementById('notice') as HTMLDivElement;

let currentPort = DEFAULT_HUB_PORT;

function setNotice(text: string): void {
  noticeEl.textContent = text;
}

function renderStatus(res: HubHealthResponse): void {
  statusEl.classList.remove('online', 'offline');
  if (res.ok) {
    statusEl.classList.add('online');
    statusEl.textContent = `Hub 在线 · :${res.port}`;
  } else {
    statusEl.classList.add('offline');
    statusEl.textContent = `Hub 离线 · :${res.port}`;
  }
}

async function checkHealth(port: number): Promise<void> {
  statusEl.classList.remove('online', 'offline');
  statusEl.textContent = '检测中…';
  try {
    const res = (await chrome.runtime.sendMessage<ExtensionMessage, HubHealthResponse>({
      type: 'CHECK_HUB_HEALTH',
      port,
    })) as HubHealthResponse;
    renderStatus(res);
  } catch {
    renderStatus({ ok: false, port, error: 'Background unavailable' });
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
  await checkHealth(currentPort);
}

toggleBtn.addEventListener('click', async () => {
  setNotice('');
  try {
    const res = (await chrome.runtime.sendMessage<ExtensionMessage, ToggleResponse>({
      type: 'TOGGLE_PICKER_FROM_POPUP',
    })) as ToggleResponse;
    if (res.ok) {
      window.close();
      return;
    }
    setNotice(res.error);
  } catch (err) {
    setNotice(err instanceof Error ? err.message : '无法在当前标签页启动拾取器');
  }
});

openAnnotatorBtn.addEventListener('click', async () => {
  const port = normalizeHubPort(portInput.value);
  await chrome.tabs.create({ url: `http://127.0.0.1:${port}/annotate` });
  window.close();
});

savePortBtn.addEventListener('click', async () => {
  setNotice('');
  const nextPort = normalizeHubPort(portInput.value);
  currentPort = nextPort;
  portInput.value = String(nextPort);
  await chrome.storage.local.set({ [STORAGE_KEYS.hubPort]: nextPort });
  await checkHealth(nextPort);
});

void init();
