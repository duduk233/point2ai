import type { SubmitBatchResponse, SubmitWebBatchRequest } from '@point2ai/protocol';

export const DEFAULT_HUB_PORT = 4242;

export const STORAGE_KEYS = {
  hubPort: 'point2ai_hub_port',
} as const;

export const TOGGLE_COMMAND = 'toggle-picker';

export type ExtensionMessage =
  | { type: 'POINT2AI_TOGGLE'; initialMode?: 'box' | 'element'; forceOpen?: boolean }
  | { type: 'POINT2AI_ANNOTATE_CONTEXT_TARGET' }
  | { type: 'TOGGLE_PICKER_FROM_POPUP' }
  | { type: 'CAPTURE_CLEAN_SCREENSHOT' }
  | { type: 'SUBMIT_BATCH'; payload: SubmitWebBatchRequest }
  | { type: 'CHECK_HUB_HEALTH'; port?: number };

export type ToggleResponse =
  | { ok: true; active?: boolean }
  | { ok: false; error: string };

export type CaptureScreenshotResponse =
  | { ok: true; dataUrl: string }
  | { ok: false; error: string };

export type SubmitBatchMessageResponse =
  | { ok: true; data: SubmitBatchResponse }
  | { ok: false; offline: boolean; status?: number; error: string };

export type HubHealthResponse =
  | { ok: true; port: number; openCount: number }
  | { ok: false; port: number; offline: boolean; status?: number; error: string };

export function parseValidHubPort(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 65535) {
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
      return parsed;
    }
  }
  return null;
}

export function normalizeHubPort(raw: unknown): number {
  return parseValidHubPort(raw) ?? DEFAULT_HUB_PORT;
}
