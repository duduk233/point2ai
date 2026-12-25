/**
 * WebMCP MAIN-world bridge for point2ai.
 *
 * Feature-detects `document.modelContext` (current W3C WebMCP specification)
 * with fallback to `navigator.modelContext` (early Chrome WebMCP previews).
 * Safely no-ops on browsers that do not yet expose WebMCP.
 *
 * Injected only when the user has turned the bridge on: any script on the page can use the
 * same events, so enabling it means trusting the page with the annotations.
 */

import {
  WEBMCP_REQUEST_EVENT,
  WEBMCP_RESPONSE_EVENT,
  type WebMcpAction,
} from './webmcp-events.js';

interface WebMcpToolDescriptor {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
  };
  execute: (args: Record<string, unknown>) => Promise<unknown> | unknown;
}

interface ModelContextContainer {
  registerTool: (tool: WebMcpToolDescriptor) => Promise<void> | void;
  unregisterTool?: (name: string) => Promise<void> | void;
}

interface WebMcpDocument extends Document {
  modelContext?: ModelContextContainer;
}

interface WebMcpNavigator extends Navigator {
  modelContext?: ModelContextContainer;
}

interface WebMcpWindow extends Window {
  __POINT2AI_WEBMCP_REGISTERED__?: boolean;
}

const REGISTERED_TOOL_NAMES = [
  'point2ai_push_overlay',
  'point2ai_clear_overlay',
  'point2ai_get_annotations',
] as const;

function getModelContext(): ModelContextContainer | null {
  const docCtx = (document as WebMcpDocument).modelContext;
  if (docCtx && typeof docCtx.registerTool === 'function') {
    return docCtx;
  }
  const navCtx = (navigator as WebMcpNavigator).modelContext;
  if (navCtx && typeof navCtx.registerTool === 'function') {
    return navCtx;
  }
  return null;
}

function sendBridgeRequest(
  action: WebMcpAction,
  payload: Record<string, unknown>,
  timeoutMs = 5000,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const requestId = `wmcp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      document.removeEventListener(WEBMCP_RESPONSE_EVENT, onResponse);
      reject(new Error(`point2ai WebMCP bridge timed out for action: ${action}`));
    }, timeoutMs);

    const onResponse = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          requestId?: string;
          ok?: boolean;
          result?: unknown;
          error?: string;
        }>
      ).detail;
      if (!detail || detail.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      document.removeEventListener(WEBMCP_RESPONSE_EVENT, onResponse);
      if (detail.ok) {
        resolve(detail.result);
      } else {
        reject(new Error(detail.error ?? 'point2ai WebMCP action failed'));
      }
    };

    document.addEventListener(WEBMCP_RESPONSE_EVENT, onResponse);
    document.dispatchEvent(
      new CustomEvent(WEBMCP_REQUEST_EVENT, {
        detail: {
          requestId,
          action,
          payload,
        },
      }),
    );
  });
}

async function registerPoint2AiWebMcpTools(): Promise<void> {
  const win = window as WebMcpWindow;
  if (win.__POINT2AI_WEBMCP_REGISTERED__) return;

  const modelContext = getModelContext();
  if (!modelContext) return;

  win.__POINT2AI_WEBMCP_REGISTERED__ = true;

  const tools: WebMcpToolDescriptor[] = [
    {
      name: 'point2ai_push_overlay',
      title: 'Push AI Visual Annotations onto Page',
      description:
        'Render AI-generated visual highlights, change callouts, warnings, or inline questions directly on top of the current web page using point2ai.',
      inputSchema: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Optional concise title displayed in the overlay header pill.',
          },
          createdBy: {
            type: 'string',
            description: 'Optional agent identifier (e.g. "webmcp-agent").',
          },
          annotations: {
            type: 'array',
            description: '1..32 annotations anchored by CSS selector, textMatch, or viewport rect.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                selector: { type: 'string' },
                textMatch: { type: 'string' },
                rect: {
                  type: 'object',
                  properties: {
                    x: { type: 'number' },
                    y: { type: 'number' },
                    w: { type: 'number' },
                    h: { type: 'number' },
                  },
                  required: ['x', 'y', 'w', 'h'],
                },
                kind: {
                  type: 'string',
                  enum: ['changed', 'question', 'warning', 'info', 'highlight'],
                },
                label: { type: 'string' },
                detail: { type: 'string' },
                sourceHint: { type: 'string' },
                allowReply: { type: 'boolean' },
                replyPlaceholder: { type: 'string' },
              },
              required: ['label'],
            },
          },
        },
        required: ['annotations'],
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          overlayId: { type: 'string' },
          matchedCount: { type: 'integer' },
          unmatchedIds: { type: 'array', items: { type: 'string' } },
        },
      },
      execute: (args) => sendBridgeRequest('push_overlay', args ?? {}),
    },
    {
      name: 'point2ai_clear_overlay',
      title: 'Clear AI Visual Annotations',
      description: 'Remove active AI-generated visual annotations rendered by point2ai on this page.',
      inputSchema: {
        type: 'object',
        properties: {
          overlayId: {
            type: 'string',
            description: 'Optional overlay ID to clear. Omit to clear all.',
          },
        },
      },
      annotations: {
        idempotentHint: true,
      },
      execute: (args) => sendBridgeRequest('clear_overlay', args ?? {}),
    },
    {
      name: 'point2ai_get_annotations',
      title: 'Get User UI Annotations on Page',
      description:
        'Read the current user-created point2ai UI annotations (element selectors, source hints, notes, and structured Markdown) on this page.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      annotations: {
        readOnlyHint: true,
      },
      execute: () => sendBridgeRequest('get_annotations', {}),
    },
  ];

  for (const tool of tools) {
    try {
      await modelContext.registerTool(tool);
    } catch {
      // Ignore duplicate registration or browser policy rejections
    }
  }

  window.addEventListener('pagehide', () => {
    if (typeof modelContext.unregisterTool !== 'function') return;
    for (const toolName of REGISTERED_TOOL_NAMES) {
      try {
        void modelContext.unregisterTool(toolName);
      } catch {
        // Ignore cleanup failures
      }
    }
  });
}

void registerPoint2AiWebMcpTools();
