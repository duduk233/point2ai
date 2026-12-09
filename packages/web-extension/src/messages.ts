import type { SubmitBatchResponse, SubmitWebBatchRequest } from '@point2ai/protocol';

export const DEFAULT_HUB_PORT = 4242;

export const STORAGE_KEYS = {
  hubPort: 'point2ai_hub_port',
} as const;

export const TOGGLE_COMMAND = 'toggle-picker';

export type ExtensionMessage =
  | { type: 'POINT2AI_TOGGLE' }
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
  | { ok: false; error: string };

export type HubHealthResponse =
  | { ok: true; port: number; openCount: number }
  | { ok: false; port: number; error: string };

export function normalizeHubPort(raw: unknown): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 65535) {
    return raw;
  }
  if (typeof raw === 'string') {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
      return parsed;
    }
  }
  return DEFAULT_HUB_PORT;
}
