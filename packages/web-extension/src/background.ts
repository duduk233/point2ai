import type { SubmitBatchResponse } from '@point2ai/protocol';
import {
  DEFAULT_HUB_PORT,
  STORAGE_KEYS,
  TOGGLE_COMMAND,
  normalizeHubPort,
  type CaptureScreenshotResponse,
  type ExtensionMessage,
  type HubHealthResponse,
  type SubmitBatchMessageResponse,
  type ToggleResponse,
} from './messages.js';

async function getHubPort(): Promise<number> {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.hubPort);
    return normalizeHubPort(stored[STORAGE_KEYS.hubPort]);
  } catch {
    return DEFAULT_HUB_PORT;
  }
}

async function togglePickerInTab(tabId: number): Promise<ToggleResponse> {
  try {
    const res = (await chrome.tabs.sendMessage(tabId, {
      type: 'POINT2AI_TOGGLE',
    })) as ToggleResponse | undefined;
    return res ?? { ok: true };
  } catch {
    // Content script not yet injected in this tab; mount it on demand and toggle.
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      const res = (await chrome.tabs.sendMessage(tabId, {
        type: 'POINT2AI_TOGGLE',
      })) as ToggleResponse | undefined;
      return res ?? { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to inject picker into this page',
      };
    }
  }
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
      return { ok: false, error: errorMsg };
    }

    return { ok: true, data: json };
  } catch (err) {
    return {
      ok: false,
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
      return { ok: false, port, error: `HTTP ${response.status}` };
    }
    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      openCount?: number;
    } | null;
    if (!data || data.ok !== true) {
      return { ok: false, port, error: 'Invalid health payload' };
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
      error: err instanceof Error ? err.message : 'Hub offline',
    };
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== TOGGLE_COMMAND) return;
  if (typeof tab?.id === 'number') {
    void togglePickerInTab(tab.id);
    return;
  }
  void getActiveTab().then((activeTab) => {
    if (typeof activeTab?.id === 'number') {
      void togglePickerInTab(activeTab.id);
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
          return { ok: false, error: 'No active tab available' } satisfies ToggleResponse;
        }
        return togglePickerInTab(tab.id);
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

  return false;
});
