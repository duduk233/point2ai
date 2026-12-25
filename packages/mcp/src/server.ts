import fs from 'node:fs/promises';
import type { Readable, Writable } from 'node:stream';
import {
  BatchStore,
  BatchValidationError,
  OverlayStore,
  createBatchToolService,
  resolveHubConfig,
} from '@point2ai/hub';
import {
  AGENT_OVERLAY_KINDS,
  formatBatchMarkdown,
  formatOverlayListMarkdown,
  formatOverlaySummaryMarkdown,
  type AnnotationMode,
  type BatchStatus,
} from '@point2ai/protocol';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = {
  name: 'point2ai-mcp',
  version: '0.2.0',
};

type FramingMode = 'ndjson' | 'content-length';

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

interface ToolTextContent {
  type: 'text';
  text: string;
}

interface ToolImageContent {
  type: 'image';
  data: string;
  mimeType: string;
}

type ToolContent = ToolTextContent | ToolImageContent;

interface ToolCallResult {
  content: ToolContent[];
  isError?: boolean;
}

export interface McpServerOptions {
  homeDir?: string;
  store?: BatchStore;
  overlayStore?: OverlayStore;
  hubPort?: number;
  disableHubNotify?: boolean;
  input?: Readable;
  output?: Writable;
}

export interface McpServerInstance {
  store: BatchStore;
  overlayStore: OverlayStore;
  handleMessage: (msg: unknown) => Promise<JsonRpcResponse | null>;
  start: () => void;
  stop: () => void;
}

const TOOL_DEFINITIONS = [
  {
    name: 'point2ai_get_latest',
    description:
      'Get the latest unresolved UI annotation batch in text-first Markdown format (with file paths to clean images and element/coordinate metadata). Non-destructive.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['web', 'image'],
          description: 'Filter by annotation mode ("web" or "image").',
        },
        onlyOpen: {
          type: 'boolean',
          description:
            'Defaults to true: only unresolved ("open") batches. Pass false to also return batches already marked resolved.',
        },
        includeJson: {
          type: 'boolean',
          description: 'When true, include the structured JSON payload alongside Markdown.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'point2ai_list_batches',
    description: 'List recent annotation batches as a compact Markdown table.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Maximum number of batches to return (default 20).',
        },
        status: {
          type: 'string',
          enum: ['open', 'resolved'],
          description: 'Filter by batch status.',
        },
        mode: {
          type: 'string',
          enum: ['web', 'image'],
          description: 'Filter by annotation mode.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'point2ai_get_batch',
    description: 'Get a specific annotation batch by ID in text-first Markdown format.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Batch ID (e.g. b_20261210_034000_abcd).',
        },
        includeJson: {
          type: 'boolean',
          description: 'When true, include the structured JSON payload alongside Markdown.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'point2ai_get_image',
    description:
      'Load the numbered index overview PNG (`kind: "index"`), clean contextual item crop PNG (`kind: "crop"` or when `itemIndex` is set), or clean zero-mark original PNG (`kind: "original"`) for an annotation batch.',
    inputSchema: {
      type: 'object',
      properties: {
        batchId: {
          type: 'string',
          description: 'Batch ID containing the image.',
        },
        kind: {
          type: 'string',
          enum: ['index', 'crop', 'original'],
          description:
            'Optional image asset kind: "index" (downscaled overview with #1..#N markers), "crop" (clean contextual crop for itemIndex), or "original" (clean full image). Defaults to "crop" when itemIndex is provided, otherwise "original".',
        },
        itemIndex: {
          type: 'number',
          description:
            'Optional 1-based item index; returns its clean contextual crop PNG (for both box and point items).',
        },
      },
      required: ['batchId'],
      additionalProperties: false,
    },
  },
  {
    name: 'point2ai_resolve_batch',
    description: 'Mark an annotation batch as resolved (defaults to the latest open batch when id is omitted).',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Batch ID to resolve. Defaults to the latest open batch if omitted.',
        },
        resolvedBy: {
          type: 'string',
          description: 'Optional identifier of who resolved the batch (e.g. "claude-code").',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'point2ai_push_overlay',
    description:
      'Push AI-generated visual annotations (highlights, review notes, change callouts, or inline questions) onto the user’s live browser page via point2ai Hub / browser extension.',
    inputSchema: {
      type: 'object',
      properties: {
        urlPattern: {
          type: 'string',
          description:
            'Optional URL glob/prefix pattern (e.g. "http://localhost:3000/pricing*") limiting which tabs show this overlay. Omit to match any active tab.',
        },
        title: {
          type: 'string',
          description: 'Optional concise title displayed in the overlay header pill.',
        },
        createdBy: {
          type: 'string',
          description: 'Optional agent identifier (e.g. "claude-code", "cursor").',
        },
        ttlMs: {
          type: 'number',
          description: 'Optional auto-expiration duration in milliseconds.',
        },
        annotations: {
          type: 'array',
          description: 'List of 1..32 annotations to display on the page.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Optional stable identifier for this item.' },
              selector: {
                type: 'string',
                description: 'CSS selector matching the target DOM element on the page.',
              },
              textMatch: {
                type: 'string',
                description: 'Optional fallback visible text substring to locate an element.',
              },
              rect: {
                type: 'object',
                description: 'Optional viewport pixel rectangle fallback ({ x, y, w, h }).',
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
                enum: [...AGENT_OVERLAY_KINDS],
                description:
                  'Visual style kind: "changed" (green), "question" (amber with inline reply), "warning" (red), "highlight" or "info" (blue/cyan).',
              },
              label: {
                type: 'string',
                description: 'Concise annotation text displayed on the page.',
              },
              detail: {
                type: 'string',
                description: 'Optional longer explanation shown when hovered or expanded.',
              },
              sourceHint: {
                type: 'string',
                description: 'Optional source file:line reference (e.g. "src/PricingCard.tsx:64").',
              },
              allowReply: {
                type: 'boolean',
                description: 'Allow the user to reply inline inside this annotation bubble (defaults to true for kind="question").',
              },
              replyPlaceholder: {
                type: 'string',
                description: 'Optional placeholder text for the inline reply input.',
              },
            },
            required: ['label'],
          },
        },
      },
      required: ['annotations'],
      additionalProperties: false,
    },
  },
  {
    name: 'point2ai_list_overlays',
    description: 'List currently active AI-generated overlays (optionally filtered by target page URL).',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Optional page URL to filter matching overlays.',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of overlays to return.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'point2ai_clear_overlays',
    description: 'Clear a specific AI overlay by ID, or clear all active AI overlays when id is omitted.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Optional overlay ID to clear. Omit to clear all active overlays.',
        },
      },
      additionalProperties: false,
    },
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asMode(val: unknown): AnnotationMode | undefined {
  return val === 'web' || val === 'image' ? val : undefined;
}

function asStatus(val: unknown): BatchStatus | undefined {
  return val === 'open' || val === 'resolved' ? val : undefined;
}

function makeBatchResult(batch: NonNullable<Awaited<ReturnType<BatchStore['getBatch']>>>, includeJson: boolean): ToolCallResult {
  const content: ToolContent[] = [{ type: 'text', text: formatBatchMarkdown(batch) }];
  if (includeJson) {
    content.push({
      type: 'text',
      text: `\`\`\`json\n${JSON.stringify(batch, null, 2)}\n\`\`\``,
    });
  }
  return { content };
}

async function notifyHubOverlay(
  port: number,
  disabled: boolean,
  body: Record<string, unknown>,
): Promise<void> {
  if (disabled) return;
  try {
    await fetch(`http://127.0.0.1:${port}/api/overlays/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(400),
    });
  } catch {
    // Hub daemon may not be running; overlay is already persisted on disk.
  }
}

async function callTool(
  store: BatchStore,
  overlayStore: OverlayStore,
  hubPort: number,
  disableHubNotify: boolean,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  const service = createBatchToolService(store);

  switch (name) {
    case 'point2ai_get_latest': {
      const includeJson = typeof args.includeJson === 'boolean' ? args.includeJson : false;
      const result = await service.getLatest({
        mode: asMode(args.mode),
        onlyOpen: typeof args.onlyOpen === 'boolean' ? args.onlyOpen : undefined,
      });
      if (!result.batch) {
        return {
          content: [{ type: 'text', text: result.markdown }],
        };
      }
      return makeBatchResult(result.batch, includeJson);
    }

    case 'point2ai_list_batches': {
      const result = await service.listBatches({
        limit: typeof args.limit === 'number' ? args.limit : undefined,
        status: asStatus(args.status),
        mode: asMode(args.mode),
        defaultLimit: 20,
      });
      return {
        content: [{ type: 'text', text: result.markdown }],
      };
    }

    case 'point2ai_get_batch': {
      const id = typeof args.id === 'string' ? args.id.trim() : '';
      if (!id) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Missing required parameter: id' }],
        };
      }
      const includeJson = typeof args.includeJson === 'boolean' ? args.includeJson : false;
      const found = await service.getBatch(id);
      if (!found) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Batch not found: ${id}` }],
        };
      }
      return makeBatchResult(found.batch, includeJson);
    }

    case 'point2ai_get_image': {
      const batchId = typeof args.batchId === 'string' ? args.batchId.trim() : '';
      if (!batchId) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Missing required parameter: batchId' }],
        };
      }
      const batch = await store.getBatch(batchId);
      if (!batch) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Batch not found: ${batchId}` }],
        };
      }

      const itemIndex =
        typeof args.itemIndex === 'number' && Number.isFinite(args.itemIndex)
          ? Math.floor(args.itemIndex)
          : undefined;
      const requestedKind =
        args.kind === 'index' || args.kind === 'crop' || args.kind === 'original'
          ? args.kind
          : itemIndex !== undefined
            ? 'crop'
            : 'original';

      let imagePath: string | undefined;
      let labelText = '';

      if (requestedKind === 'index') {
        if (batch.mode === 'image' && batch.context.indexImagePath) {
          imagePath = batch.context.indexImagePath;
          labelText = `Index overview image (#1..#${batch.items.length} markers) for batch ${batchId}: ${imagePath}`;
        } else {
          return {
            isError: true,
            content: [
              { type: 'text', text: `No index overview image available for batch ${batchId}` },
            ],
          };
        }
      } else if (requestedKind === 'crop') {
        if (itemIndex === undefined) {
          return {
            isError: true,
            content: [
              { type: 'text', text: 'itemIndex is required when requesting kind="crop"' },
            ],
          };
        }
        const item = batch.items.find((it) => it.index === itemIndex);
        if (!item) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Item #${itemIndex} not found in batch ${batchId}` }],
          };
        }
        if (item.target.kind === 'image' && item.target.cropPath) {
          imagePath = item.target.cropPath;
          labelText = `Clean crop #${itemIndex} image for batch ${batchId}: ${imagePath}`;
        }
      }

      if (!imagePath) {
        imagePath =
          batch.mode === 'image' ? batch.context.originalImagePath : batch.context.cleanScreenshotPath;
        labelText = `Clean original image for batch ${batchId}: ${imagePath}`;
      }

      if (!imagePath) {
        return {
          isError: true,
          content: [{ type: 'text', text: `No image asset associated with batch ${batchId}` }],
        };
      }

      try {
        const bytes = await fs.readFile(imagePath);
        return {
          content: [
            {
              type: 'text',
              text: labelText,
            },
            {
              type: 'image',
              data: bytes.toString('base64'),
              mimeType: 'image/png',
            },
          ],
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Failed to read image at ${imagePath}: ${msg}` }],
        };
      }
    }

    case 'point2ai_resolve_batch': {
      const id = typeof args.id === 'string' ? args.id : undefined;
      const resolvedBy = typeof args.resolvedBy === 'string' ? args.resolvedBy : undefined;
      const result = await service.resolveBatch({ id, resolvedBy });
      if (!result.resolved) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: id?.trim() ? result.message : 'No open batch found to resolve.',
            },
          ],
        };
      }
      return {
        content: [{ type: 'text', text: result.message }],
      };
    }

    case 'point2ai_push_overlay': {
      try {
        const overlay = await overlayStore.saveOverlay(args);
        await notifyHubOverlay(hubPort, disableHubNotify, {
          event: 'overlay',
          id: overlay.id,
        });
        return {
          content: [{ type: 'text', text: formatOverlaySummaryMarkdown(overlay) }],
        };
      } catch (err) {
        if (err instanceof BatchValidationError) {
          return {
            isError: true,
            content: [{ type: 'text', text: err.message }],
          };
        }
        throw err;
      }
    }

    case 'point2ai_list_overlays': {
      const url = typeof args.url === 'string' ? args.url : undefined;
      const limit =
        typeof args.limit === 'number' && Number.isFinite(args.limit) && args.limit > 0
          ? Math.floor(args.limit)
          : undefined;
      const overlays = await overlayStore.listOverlays({ url, limit });
      return {
        content: [{ type: 'text', text: formatOverlayListMarkdown(overlays) }],
      };
    }

    case 'point2ai_clear_overlays': {
      const id = typeof args.id === 'string' && args.id.trim() ? args.id.trim() : undefined;
      const result = await overlayStore.clearOverlay(id);
      await notifyHubOverlay(hubPort, disableHubNotify, {
        event: 'clear',
        clearedIds: result.clearedIds,
      });
      if (id && result.clearedIds.length === 0) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Overlay not found: ${id}` }],
        };
      }
      return {
        content: [
          {
            type: 'text',
            text:
              result.clearedIds.length > 0
                ? `Cleared ${result.clearedIds.length} overlay(s): ${result.clearedIds.join(', ')}`
                : 'No active overlays to clear.',
          },
        ],
      };
    }

    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
  }
}

export function createMcpServer(options: McpServerOptions = {}): McpServerInstance {
  const cfg = resolveHubConfig({ homeDir: options.homeDir, port: options.hubPort });
  const store = options.store ?? new BatchStore({ homeDir: cfg.homeDir });
  const overlayStore = options.overlayStore ?? new OverlayStore({ homeDir: store.homeDir });
  const hubPort = options.hubPort ?? cfg.port;
  const disableHubNotify = options.disableHubNotify ?? false;
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;

  let buffer: Buffer = Buffer.alloc(0);
  let activeFraming: FramingMode = 'ndjson';
  let started = false;
  let pendingQueue: Promise<void> = Promise.resolve();

  function writeResponse(response: JsonRpcResponse, framing: FramingMode): void {
    const json = JSON.stringify(response);
    if (framing === 'content-length') {
      const body = Buffer.from(json, 'utf8');
      const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii');
      output.write(Buffer.concat([header, body]));
    } else {
      output.write(`${json}\n`);
    }
  }

  async function handleMessage(rawMsg: unknown): Promise<JsonRpcResponse | null> {
    if (!isRecord(rawMsg)) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      };
    }

    const req = rawMsg as JsonRpcRequest;
    const hasId = req.id !== undefined;
    const id = hasId ? (req.id as string | number | null) : null;
    const method = typeof req.method === 'string' ? req.method : '';

    // Notifications (no id) require no response
    if (!hasId) {
      return null;
    }

    if (!method) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: 'Invalid Request: missing method' },
      };
    }

    try {
      switch (method) {
        case 'initialize':
          return {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: {
                tools: {},
              },
              serverInfo: SERVER_INFO,
            },
          };

        case 'notifications/initialized':
          return { jsonrpc: '2.0', id, result: {} };

        case 'ping':
          return { jsonrpc: '2.0', id, result: {} };

        case 'tools/list':
          return {
            jsonrpc: '2.0',
            id,
            result: { tools: TOOL_DEFINITIONS },
          };

        case 'tools/call': {
          const params = isRecord(req.params) ? req.params : {};
          const toolName = typeof params.name === 'string' ? params.name : '';
          const args = isRecord(params.arguments) ? params.arguments : {};
          if (!toolName) {
            return {
              jsonrpc: '2.0',
              id,
              error: { code: -32602, message: 'Invalid params: missing tool name' },
            };
          }
          const result = await callTool(
            store,
            overlayStore,
            hubPort,
            disableHubNotify,
            toolName,
            args,
          );
          return {
            jsonrpc: '2.0',
            id,
            result,
          };
        }

        default:
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Method not found: ${method}` },
          };
      }
    } catch (err) {
      const code =
        typeof (err as { code?: unknown }).code === 'number'
          ? (err as { code: number }).code
          : -32603;
      const message = err instanceof Error ? err.message : 'Internal error';
      return {
        jsonrpc: '2.0',
        id,
        error: { code, message },
      };
    }
  }

  function processIncomingText(text: string, framing: FramingMode): void {
    pendingQueue = pendingQueue.then(async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        writeResponse(
          {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error' },
          },
          framing,
        );
        return;
      }
      const response = await handleMessage(parsed);
      if (response) {
        writeResponse(response, framing);
      }
    });
  }

  function drainBuffer(): void {
    while (buffer.length > 0) {
      // Skip leading whitespace before checking framing
      let skip = 0;
      while (skip < buffer.length && (buffer[skip] === 0x0d || buffer[skip] === 0x0a)) {
        skip += 1;
      }
      if (skip > 0) {
        buffer = buffer.subarray(skip);
        if (buffer.length === 0) break;
      }

      const prefix = buffer.subarray(0, Math.min(15, buffer.length)).toString('ascii').toLowerCase();
      if ('content-length:'.startsWith(prefix) && buffer.length < 15 && !buffer.includes(0x0a)) {
        // Wait for more bytes to know if this is Content-Length framing
        break;
      }

      if (prefix.startsWith('content-length:')) {
        activeFraming = 'content-length';
        let headerEnd = -1;
        let sepLen = 4;
        const crlfEnd = buffer.indexOf('\r\n\r\n');
        const lfEnd = buffer.indexOf('\n\n');
        if (crlfEnd !== -1 && (lfEnd === -1 || crlfEnd < lfEnd)) {
          headerEnd = crlfEnd;
          sepLen = 4;
        } else if (lfEnd !== -1) {
          headerEnd = lfEnd;
          sepLen = 2;
        }
        if (headerEnd === -1) {
          break;
        }

        const headerText = buffer.subarray(0, headerEnd).toString('ascii');
        const match = headerText.match(/content-length:\s*(\d+)/i);
        if (!match?.[1]) {
          buffer = buffer.subarray(headerEnd + sepLen);
          continue;
        }
        const contentLength = Number.parseInt(match[1], 10);
        const bodyStart = headerEnd + sepLen;
        if (buffer.length < bodyStart + contentLength) {
          break;
        }

        const bodyText = buffer.subarray(bodyStart, bodyStart + contentLength).toString('utf8');
        buffer = buffer.subarray(bodyStart + contentLength);
        processIncomingText(bodyText, activeFraming);
      } else {
        const nlIdx = buffer.indexOf(0x0a);
        if (nlIdx === -1) {
          break;
        }
        activeFraming = 'ndjson';
        const line = buffer.subarray(0, nlIdx).toString('utf8').replace(/\r$/, '').trim();
        buffer = buffer.subarray(nlIdx + 1);
        if (line.length > 0) {
          processIncomingText(line, activeFraming);
        }
      }
    }
  }

  const onData = (chunk: Buffer | string) => {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    buffer = Buffer.concat([buffer, buf]);
    drainBuffer();
  };

  const start = () => {
    if (started) return;
    started = true;
    input.on('data', onData);
    input.resume();
  };

  const stop = () => {
    if (!started) return;
    started = false;
    input.off('data', onData);
  };

  return {
    store,
    overlayStore,
    handleMessage,
    start,
    stop,
  };
}

export function startMcpStdioServer(options: McpServerOptions = {}): McpServerInstance {
  const server = createMcpServer(options);
  server.start();
  return server;
}
