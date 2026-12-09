import fs from 'node:fs/promises';
import type { Readable, Writable } from 'node:stream';
import { BatchStore } from '@point2ai/hub';
import {
  formatBatchListMarkdown,
  formatBatchMarkdown,
  type AnnotationMode,
  type BatchStatus,
  type ImageContext,
  type ImageTarget,
  type WebContext,
} from '@point2ai/protocol';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = {
  name: 'point2ai-mcp',
  version: '0.1.0',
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
  input?: Readable;
  output?: Writable;
}

export interface McpServerInstance {
  store: BatchStore;
  handleMessage: (msg: unknown) => Promise<JsonRpcResponse | null>;
  start: () => void;
  stop: () => void;
}

const TOOL_DEFINITIONS = [
  {
    name: 'point2ai_get_latest',
    description:
      'Get the latest UI annotation batch in text-first Markdown format (with file paths to clean images and element/coordinate metadata). Non-destructive.',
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
          description: 'When true, return only the latest unresolved ("open") batch.',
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
      'Load the clean (zero burned-in marks) original screenshot or cropped box PNG for an annotation batch or specific item on demand.',
    inputSchema: {
      type: 'object',
      properties: {
        batchId: {
          type: 'string',
          description: 'Batch ID containing the image.',
        },
        itemIndex: {
          type: 'number',
          description:
            'Optional 1-based item index; when provided for an image box item, returns its clean crop PNG.',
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

async function callTool(
  store: BatchStore,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  switch (name) {
    case 'point2ai_get_latest': {
      const mode = asMode(args.mode);
      const onlyOpen = typeof args.onlyOpen === 'boolean' ? args.onlyOpen : false;
      const includeJson = typeof args.includeJson === 'boolean' ? args.includeJson : false;

      const batch = await store.getLatest({ mode, onlyOpen });
      if (!batch) {
        return {
          content: [{ type: 'text', text: '暂无匹配的批注记录。' }],
        };
      }
      return makeBatchResult(batch, includeJson);
    }

    case 'point2ai_list_batches': {
      const limit =
        typeof args.limit === 'number' && Number.isFinite(args.limit) && args.limit > 0
          ? Math.floor(args.limit)
          : 20;
      const status = asStatus(args.status);
      const mode = asMode(args.mode);
      const summaries = await store.listBatches({ limit, status, mode });
      return {
        content: [{ type: 'text', text: formatBatchListMarkdown(summaries) }],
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
      const batch = await store.getBatch(id);
      if (!batch) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Batch not found: ${id}` }],
        };
      }
      return makeBatchResult(batch, includeJson);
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

      let imagePath: string | undefined;
      let kindLabel = 'original';

      if (itemIndex !== undefined) {
        const item = batch.items.find((it) => it.index === itemIndex);
        if (!item) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Item #${itemIndex} not found in batch ${batchId}` }],
          };
        }
        if (item.target.kind === 'image') {
          const imgTarget = item.target as ImageTarget;
          if (imgTarget.cropPath) {
            imagePath = imgTarget.cropPath;
            kindLabel = `crop #${itemIndex}`;
          }
        }
      }

      if (!imagePath) {
        if (batch.mode === 'image') {
          imagePath = (batch.context as ImageContext).originalImagePath;
        } else {
          imagePath = (batch.context as WebContext).cleanScreenshotPath;
        }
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
              text: `Clean ${kindLabel} image for batch ${batchId}: ${imagePath}`,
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
      const id = typeof args.id === 'string' && args.id.trim().length > 0 ? args.id.trim() : undefined;
      const resolvedBy =
        typeof args.resolvedBy === 'string' && args.resolvedBy.trim().length > 0
          ? args.resolvedBy.trim()
          : undefined;
      const updated = await store.resolveBatch(id, resolvedBy);
      if (!updated) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: id ? `Batch not found: ${id}` : 'No open batch found to resolve.',
            },
          ],
        };
      }
      return {
        content: [
          {
            type: 'text',
            text: `Resolved batch ${updated.id} (status: ${updated.status}, resolvedAt: ${updated.resolvedAt ?? updated.updatedAt}).`,
          },
        ],
      };
    }

    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
  }
}

export function createMcpServer(options: McpServerOptions = {}): McpServerInstance {
  const store = options.store ?? new BatchStore({ homeDir: options.homeDir });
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
          const result = await callTool(store, toolName, args);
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
