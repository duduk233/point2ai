import {
  matchesOverlayUrlPattern,
  type AgentOverlayPayload,
  type SubmitBatchResponse,
} from '@point2ai/protocol';
import {
  DEFAULT_HUB_PORT,
  STORAGE_KEYS,
  TOGGLE_COMMAND,
  normalizeHubPort,
  type CaptureScreenshotResponse,
  type ExtensionMessage,
  type HubHealthResponse,
  type OverlayActionResponse,
  type SubmitBatchMessageResponse,
  type ToggleResponse,
} from './messages.js';
import { loadLocale, t } from './i18n.js';
import { formatToggleError, isRestrictedPageUrl } from './utils.js';

const MENU_BOX_ANNOTATE_ID = 'point2ai-box-annotate';
const MENU_ELEMENT_ANNOTATE_ID = 'point2ai-element-annotate';
const STREAM_ALARM = 'point2ai-overlay-stream';

const MENU_CONTEXTS = [
  'page',
  'frame',
  'selection',
  'link',
  'image',
  'video',
  'audio',
  'editable',
];

async function registerContextMenus(): Promise<void> {
  if (!chrome.contextMenus) return;
  await loadLocale();
  // Startup events can overlap, and a second create of the same id is harmless.
  const ignoreDuplicate = () => void chrome.runtime.lastError;
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({
      id: MENU_BOX_ANNOTATE_ID,
      title: t.menuAnnotatePage,
      contexts: MENU_CONTEXTS,
    }, ignoreDuplicate);
    chrome.contextMenus.create({
      id: MENU_ELEMENT_ANNOTATE_ID,
      title: t.menuAnnotateElement,
      contexts: MENU_CONTEXTS,
    }, ignoreDuplicate);
  });
}

async function getHubPort(): Promise<number> {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.hubPort);
    return normalizeHubPort(stored[STORAGE_KEYS.hubPort]);
  } catch {
    return DEFAULT_HUB_PORT;
  }
}

async function injectPicker(tabId: number): Promise<void> {
  const stored = await chrome.storage.local
    .get(STORAGE_KEYS.webMcpBridge)
    .catch(() => ({}) as Record<string, unknown>);
  const pageScripts = ['page-probe.js'];
  if (stored[STORAGE_KEYS.webMcpBridge] === true) pageScripts.push('webmcp.js');

  // Injected by the browser rather than through a <script> tag, so page CSP cannot block it.
  // Losing it only costs source locations, so the picker still starts.
  await chrome.scripting
    .executeScript({ target: { tabId }, files: pageScripts, world: 'MAIN' })
    .catch(() => undefined);
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
}

async function sendTabMessageWithInject(
  tabId: number,
  tabUrl: string | undefined,
  message: ExtensionMessage,
): Promise<ToggleResponse> {
  if (isRestrictedPageUrl(tabUrl)) {
    return { ok: false, error: t.restrictedPage };
  }

  try {
    const res = (await chrome.tabs.sendMessage(tabId, message)) as ToggleResponse | undefined;
    return res ?? { ok: true };
  } catch {
    // Content script not yet injected in this tab; mount it on demand and resend.
    try {
      await injectPicker(tabId);
      const res = (await chrome.tabs.sendMessage(tabId, message)) as ToggleResponse | undefined;
      return res ?? { ok: true };
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Unable to inject picker into this page';
      return {
        ok: false,
        error: formatToggleError(raw, tabUrl),
      };
    }
  }
}

async function togglePickerInTab(tabId: number, tabUrl?: string): Promise<ToggleResponse> {
  return sendTabMessageWithInject(tabId, tabUrl, { type: 'POINT2AI_TOGGLE' });
}

async function getActiveTab(): Promise<chrome.tabs.Tab | undefined> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}

async function handleCaptureCleanScreenshot(
  sender: chrome.runtime.MessageSender,
): Promise<CaptureScreenshotResponse> {
  const windowId = sender.tab?.windowId;
  if (typeof windowId !== 'number') {
    return { ok: false, error: 'Missing sender windowId for screenshot capture' };
  }
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    return { ok: true, dataUrl };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'captureVisibleTab failed',
    };
  }
}

async function handleSubmitBatch(
  msg: Extract<ExtensionMessage, { type: 'SUBMIT_BATCH' }>,
): Promise<SubmitBatchMessageResponse> {
  void ensureOverlayStreamConnected();
  const port = await getHubPort();
  const url = `http://127.0.0.1:${port}/api/batches`;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg.payload),
      signal: AbortSignal.timeout(8000),
    });

    const json = (await response.json().catch(() => null)) as
      | (SubmitBatchResponse & { error?: string })
      | { ok?: false; error?: string }
      | null;

    if (!response.ok || !json || json.ok !== true) {
      const errorMsg =
        json && 'error' in json && typeof json.error === 'string'
          ? json.error
          : `Hub responded with HTTP ${response.status}`;
      return {
        ok: false,
        offline: false,
        status: response.status,
        error: errorMsg,
      };
    }

    return { ok: true, data: json };
  } catch (err) {
    return {
      ok: false,
      offline: true,
      error: err instanceof Error ? err.message : 'Unable to reach point2ai Hub',
    };
  }
}

async function handleCheckHubHealth(portOverride?: number): Promise<HubHealthResponse> {
  const port =
    portOverride !== undefined ? normalizeHubPort(portOverride) : await getHubPort();
  const url = `http://127.0.0.1:${port}/api/health`;

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) {
      return {
        ok: false,
        port,
        offline: false,
        status: response.status,
        error: `HTTP ${response.status}`,
      };
    }
    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      openCount?: number;
    } | null;
    if (!data || data.ok !== true) {
      return {
        ok: false,
        port,
        offline: false,
        status: response.status,
        error: 'Invalid health payload',
      };
    }
    return {
      ok: true,
      port,
      openCount: typeof data.openCount === 'number' ? data.openCount : 0,
    };
  } catch (err) {
    return {
      ok: false,
      port,
      offline: true,
      error: err instanceof Error ? err.message : 'Hub offline',
    };
  }
}

async function fetchMatchingOverlays(pageUrl: string): Promise<OverlayActionResponse> {
  void ensureOverlayStreamConnected();
  const port = await getHubPort();
  const url = `http://127.0.0.1:${port}/api/overlays?url=${encodeURIComponent(pageUrl)}`;
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}` };
    }
    const json = (await response.json().catch(() => null)) as {
      ok?: boolean;
      overlays?: AgentOverlayPayload[];
    } | null;
    if (!json || json.ok !== true || !Array.isArray(json.overlays)) {
      return { ok: false, error: 'Invalid overlays response' };
    }
    return { ok: true, overlays: json.overlays };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach Hub overlays',
    };
  }
}

async function clearHubOverlay(overlayId?: string): Promise<OverlayActionResponse> {
  const port = await getHubPort();
  const url = overlayId
    ? `http://127.0.0.1:${port}/api/overlays/${encodeURIComponent(overlayId)}/clear`
    : `http://127.0.0.1:${port}/api/overlays/clear`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok && response.status !== 404) {
      return { ok: false, error: `HTTP ${response.status}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to clear Hub overlay',
    };
  }
}

/** `url` is hidden for tabs we have no access to; their content script, if any, decides. */
async function getReachableTabs(): Promise<Array<{ id: number; url?: string }>> {
  const tabs = await chrome.tabs.query({}).catch(() => []);
  return tabs.flatMap(({ id, url, discarded }) =>
    typeof id === 'number' && !discarded && !isRestrictedPageUrl(url) ? [{ id, url }] : [],
  );
}

async function dispatchOverlayToMatchingTabs(overlay: AgentOverlayPayload): Promise<void> {
  const message: ExtensionMessage = { type: 'POINT2AI_RENDER_AI_OVERLAY', overlay };
  for (const tab of await getReachableTabs()) {
    if (tab.url && !matchesOverlayUrlPattern(tab.url, overlay.urlPattern)) continue;
    // Start the content script only on pages the overlay names, not on every local tab.
    if (tab.url && overlay.urlPattern) {
      void sendTabMessageWithInject(tab.id, tab.url, message);
    } else {
      void chrome.tabs.sendMessage(tab.id, message).catch(() => undefined);
    }
  }
}

async function broadcastClearToTabs(overlayId?: string): Promise<void> {
  const message: ExtensionMessage = { type: 'POINT2AI_CLEAR_AI_OVERLAY', overlayId };
  for (const tab of await getReachableTabs()) {
    void chrome.tabs.sendMessage(tab.id, message).catch(() => undefined);
  }
}

let sseActive = false;
let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;

function processSseBlock(rawBlock: string): void {
  let eventName = 'message';
  const dataLines: string[] = [];
  for (const line of rawBlock.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice('event:'.length).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice('data:'.length).trim());
    }
  }
  if (dataLines.length === 0) return;

  try {
    const parsed = JSON.parse(dataLines.join('\n')) as {
      overlay?: AgentOverlayPayload;
      overlays?: AgentOverlayPayload[];
      clearedIds?: string[];
      all?: boolean;
    };
    if (eventName === 'overlay' && parsed.overlay) {
      void dispatchOverlayToMatchingTabs(parsed.overlay);
    } else if (eventName === 'snapshot' && parsed.overlays) {
      // Whatever was pushed while the stream was down. Tabs ignore what they already show.
      for (const overlay of parsed.overlays) {
        void dispatchOverlayToMatchingTabs(overlay);
      }
    } else if (eventName === 'clear') {
      if (parsed.all || !parsed.clearedIds || parsed.clearedIds.length === 0) {
        void broadcastClearToTabs(undefined);
      } else {
        for (const id of parsed.clearedIds) {
          void broadcastClearToTabs(id);
        }
      }
    }
  } catch {
    // Ignore malformed SSE payload
  }
}

async function ensureOverlayStreamConnected(): Promise<void> {
  if (sseActive) return;
  sseActive = true;
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }

  let delayMs = 4000;
  try {
    const port = await getHubPort();
    const response = await fetch(`http://127.0.0.1:${port}/api/overlays/stream`, {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
    });
    if (!response.ok || !response.body) {
      delayMs = 10_000;
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      // Reading a stream does not count as activity: Chrome stops the worker after 30 s unless
      // an extension API is called. The Hub sends a keepalive every 20 s.
      void chrome.runtime.getPlatformInfo();
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx !== -1) {
        const block = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        processSseBlock(block);
        sepIdx = buffer.indexOf('\n\n');
      }
    }
  } catch {
    // Hub daemon offline or disconnected; reconnect softly later
    delayMs = 12_000;
  } finally {
    sseActive = false;
    sseReconnectTimer = setTimeout(() => {
      sseReconnectTimer = null;
      void ensureOverlayStreamConnected();
    }, delayMs);
  }
}

// Timers die with the worker, so an alarm brings the stream back once the Hub is up again.
void chrome.alarms.create(STREAM_ALARM, { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === STREAM_ALARM) void ensureOverlayStreamConnected();
});

chrome.runtime.onInstalled.addListener(() => {
  void registerContextMenus();
  void ensureOverlayStreamConnected();
});

chrome.runtime.onStartup.addListener(() => {
  void registerContextMenus();
  void ensureOverlayStreamConnected();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && STORAGE_KEYS.locale in changes) void registerContextMenus();
});

void registerContextMenus();
void ensureOverlayStreamConnected();

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (typeof tab?.id !== 'number') return;
  if (info.menuItemId === MENU_BOX_ANNOTATE_ID) {
    void sendTabMessageWithInject(tab.id, tab.url, {
      type: 'POINT2AI_TOGGLE',
      initialMode: 'box',
      forceOpen: true,
    });
  } else if (info.menuItemId === MENU_ELEMENT_ANNOTATE_ID) {
    void sendTabMessageWithInject(tab.id, tab.url, {
      type: 'POINT2AI_ANNOTATE_CONTEXT_TARGET',
    });
  }
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== TOGGLE_COMMAND) return;
  if (typeof tab?.id === 'number') {
    void togglePickerInTab(tab.id, tab.url);
    return;
  }
  void getActiveTab().then((activeTab) => {
    if (typeof activeTab?.id === 'number') {
      void togglePickerInTab(activeTab.id, activeTab.url);
    }
  });
});

chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
  const msg = rawMessage as ExtensionMessage | undefined;
  if (!msg || typeof msg.type !== 'string') {
    return false;
  }

  if (msg.type === 'TOGGLE_PICKER_FROM_POPUP') {
    void getActiveTab()
      .then((tab) => {
        if (typeof tab?.id !== 'number') {
          return { ok: false, error: t.noActiveTab } satisfies ToggleResponse;
        }
        return togglePickerInTab(tab.id, tab.url);
      })
      .then(sendResponse);
    return true;
  }

  if (msg.type === 'CAPTURE_CLEAN_SCREENSHOT') {
    void handleCaptureCleanScreenshot(sender).then(sendResponse);
    return true;
  }

  if (msg.type === 'SUBMIT_BATCH') {
    void handleSubmitBatch(msg).then(sendResponse);
    return true;
  }

  if (msg.type === 'CHECK_HUB_HEALTH') {
    void handleCheckHubHealth(msg.port).then(sendResponse);
    return true;
  }

  if (msg.type === 'FETCH_MATCHING_OVERLAYS') {
    void fetchMatchingOverlays(msg.url).then(sendResponse);
    return true;
  }

  if (msg.type === 'CLEAR_HUB_OVERLAY') {
    void clearHubOverlay(msg.overlayId).then(sendResponse);
    return true;
  }

  return false;
});
