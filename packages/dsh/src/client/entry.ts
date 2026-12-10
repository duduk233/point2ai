import { installLightboxEnhancer, openImageAnnotatorModal } from './lightbox-annotator';
import { appendBatchToDraft, type LiveAnnotationDraftItem } from './lightbox-utils';
import stylesCss from './styles.css';

const PLUGIN_ID = 'dsh-plugin-point2ai';
const STYLE_ID = 'p2a-dsh-style';
const API_BASE = '/point2ai/api';

interface HotkeyStatusInfo {
  supported: boolean;
  available: boolean;
  running: boolean;
  hotkey: string;
  symbol: string;
}

interface BatchSummaryCard {
  id: string;
  mode: 'web' | 'image';
  status: 'open' | 'resolved';
  createdAt: string;
  itemCount: number;
  title: string;
  targetLabel: string;
  previewNotes: string[];
  assets?: {
    originalUrl?: string;
    cropUrls: string[];
  };
}

interface BatchDetailPayload {
  ok: boolean;
  markdown: string;
  batch: {
    id: string;
    mode: 'web' | 'image';
    items: Array<{
      id: string;
      note: string;
      target: {
        kind: 'web' | 'image';
        shape?: 'box' | 'point';
        px?: { x: number; y: number; w: number; h: number };
      };
    }>;
  };
  assets?: {
    originalUrl?: string;
  };
}

interface ReactLike {
  createElement: (type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]) => unknown;
  useState: <T>(initial: T | (() => T)) => [T, (next: T | ((prev: T) => T)) => void];
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => void;
  useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: unknown[]) => T;
}

interface ReactDomLike {
  createPortal: (children: unknown, container: Element) => unknown;
}

interface ComposerProps {
  useInput?: <T>(selector: (state: { draft?: string } | undefined) => T) => T;
  inputActions?: {
    setDraft?: (text: string) => void;
    submit?: () => void;
  };
}

let ReactRef: ReactLike;
let ReactDomRef: ReactDomLike;
let activeDeliverFn: ((markdown: string, sendNow: boolean) => boolean) | null = null;
let activeRefreshFn: (() => void) | null = null;

function ensureStyle(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = stylesCss;
  document.head.appendChild(style);
}

function removeStyle(): void {
  if (typeof document === 'undefined') return;
  document.getElementById(STYLE_ID)?.remove();
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function TargetIcon() {
  const h = ReactRef.createElement;
  return h(
    'svg',
    { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
    h('rect', {
      x: 3.5,
      y: 3.5,
      width: 17,
      height: 17,
      rx: 4.5,
      stroke: 'currentColor',
      strokeWidth: 2,
    }),
    h('circle', { cx: 12, cy: 12, r: 2.6, fill: 'currentColor' }),
    h('path', {
      d: 'M12 6.5v2M12 15.5v2M6.5 12h2M15.5 12h2',
      stroke: 'currentColor',
      strokeWidth: 1.8,
      strokeLinecap: 'round',
    }),
  );
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function ComposerLauncher(props: ComposerProps) {
  const h = ReactRef.createElement;
  const { useState, useEffect, useCallback } = ReactRef;
  const [open, setOpen] = useState(false);
  const [batches, setBatches] = useState<BatchSummaryCard[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [hotkey, setHotkey] = useState<HotkeyStatusInfo | null>(null);
  const [togglingHotkey, setTogglingHotkey] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ title: string; markdown: string } | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  const loadBatches = useCallback(async () => {
    setLoading(true);
    try {
      const [batchesRes, statusRes] = await Promise.all([
        apiJson<{ ok: boolean; batches: BatchSummaryCard[]; openCount: number }>('/batches?limit=20'),
        apiJson<{ ok: boolean; hotkey?: HotkeyStatusInfo }>('/status').catch(() => ({
          ok: true,
          hotkey: undefined,
        })),
      ]);
      setBatches(batchesRes.batches ?? []);
      setOpenCount(batchesRes.openCount ?? 0);
      if (statusRes.hotkey) setHotkey(statusRes.hotkey);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '读取 point2ai 批注记录失败',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const currentDraft =
    typeof props.useInput === 'function' ? props.useInput((s) => s?.draft ?? '') : '';

  const deliverToComposer = useCallback(
    (markdown: string, sendNow: boolean): boolean => {
      if (!props.inputActions?.setDraft) return false;
      props.inputActions.setDraft(appendBatchToDraft(currentDraft, markdown));
      if (sendNow && props.inputActions.submit) {
        window.setTimeout(() => props.inputActions?.submit?.(), 0);
      }
      return true;
    },
    [currentDraft, props.inputActions],
  );

  useEffect(() => {
    activeDeliverFn = deliverToComposer;
    activeRefreshFn = () => {
      void loadBatches();
    };
    return () => {
      if (activeDeliverFn === deliverToComposer) activeDeliverFn = null;
      activeRefreshFn = null;
    };
  }, [deliverToComposer, loadBatches]);

  useEffect(() => {
    void loadBatches();
    const timer = window.setInterval(() => {
      if (!open) void loadBatches();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [open, loadBatches]);

  useEffect(() => {
    if (!open) return;
    void loadBatches();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (previewDoc) {
          setPreviewDoc(null);
        } else {
          setOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, previewDoc, loadBatches]);

  const handleToggleHotkey = async () => {
    setTogglingHotkey(true);
    setNotice(null);
    try {
      const action = hotkey?.running ? 'stop' : 'start';
      const res = await apiJson<{ ok: boolean; hotkey: HotkeyStatusInfo }>('/hotkey', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setHotkey(res.hotkey);
      setNotice({
        kind: 'info',
        text: res.hotkey.running
          ? `全局截屏热键已开启（${res.hotkey.symbol}）`
          : '已暂停全局截屏热键',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '热键操作失败',
      });
    } finally {
      setTogglingHotkey(false);
    }
  };

  const handlePreviewBatch = async (card: BatchSummaryCard) => {
    setBusyId(card.id);
    setNotice(null);
    try {
      const data = await apiJson<BatchDetailPayload>(`/batches/${encodeURIComponent(card.id)}`);
      setPreviewDoc({
        title: card.title || card.targetLabel || card.id,
        markdown: data.markdown,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '读取批注详情失败',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReEditImageBatch = async (card: BatchSummaryCard) => {
    setBusyId(card.id);
    setNotice(null);
    try {
      const data = await apiJson<BatchDetailPayload>(`/batches/${encodeURIComponent(card.id)}`);
      const src = data.assets?.originalUrl || card.assets?.originalUrl;
      if (!src) {
        throw new Error('该批注没有关联的原图，无法重新框选');
      }
      const initialItems: LiveAnnotationDraftItem[] = data.batch.items
        .filter((it) => it.target.kind === 'image' && it.target.px)
        .map((it) => ({
          id: it.id,
          shape: it.target.shape === 'point' ? 'point' : 'box',
          px: it.target.px!,
          note: it.note,
        }));

      setOpen(false);
      openImageAnnotatorModal({
        src,
        alt: card.title || 'image.png',
        initialItems,
        bridge: {
          deliver: (markdown, sendNow) => deliverToComposer(markdown, sendNow),
          onBatchSubmitted: () => void loadBatches(),
        },
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '无法打开图片编辑',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeliver = async (batchId: string, sendNow: boolean) => {
    setBusyId(batchId);
    setNotice(null);
    try {
      const data = await apiJson<{ ok: boolean; markdown: string }>(
        `/batches/${encodeURIComponent(batchId)}`,
      );
      if (!props.inputActions?.setDraft) {
        throw new Error('当前会话输入框不支持自动填充，请先复制提示词。');
      }
      deliverToComposer(data.markdown, sendNow);
      setOpen(false);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '填入批注失败',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleResolve = async (batchId: string) => {
    setBusyId(batchId);
    setNotice(null);
    try {
      await apiJson(`/batches/${encodeURIComponent(batchId)}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ resolvedBy: 'deepseek-harness-ui' }),
      });
      await loadBatches();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '标记失败',
      });
    } finally {
      setBusyId(null);
    }
  };

  // Zero clutter: hide button completely from composer bar when there are no history batches yet
  if (batches.length === 0 && !open) {
    return null;
  }

  const previewModal =
    open && previewDoc
      ? ReactDomRef.createPortal(
          h(
            'div',
            {
              className: 'p2a-lb-preview-backdrop p2a-dsh-theme',
              onClick: () => setPreviewDoc(null),
            },
            h(
              'div',
              {
                className: 'p2a-lb-preview-card',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': '预览提示词',
                onClick: (e: MouseEvent) => e.stopPropagation(),
              },
              h(
                'div',
                { className: 'p2a-dsh-header' },
                h(
                  'div',
                  null,
                  h('h3', { className: 'p2a-dsh-title' }, `提示词预览 · ${previewDoc.title}`),
                  h('div', { className: 'p2a-dsh-subtitle' }, '可直接复制或填入会话输入框'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'p2a-dsh-btn p2a-dsh-close',
                    'aria-label': '关闭预览',
                    onClick: () => setPreviewDoc(null),
                  },
                  '✕',
                ),
              ),
              h(
                'div',
                { className: 'p2a-lb-preview-body' },
                h('pre', { className: 'p2a-lb-preview-code' }, previewDoc.markdown),
              ),
              h(
                'div',
                { className: 'p2a-lb-preview-footer' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'p2a-dsh-btn',
                    onClick: () => setPreviewDoc(null),
                  },
                  '返回列表',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'p2a-dsh-btn p2a-dsh-btn-tonal',
                    onClick: async () => {
                      const ok = await copyTextSafe(previewDoc.markdown);
                      setNotice({
                        kind: ok ? 'info' : 'error',
                        text: ok ? '已复制提示词到剪贴板' : '剪贴板写入受限，请全选文本复制',
                      });
                    },
                  },
                  '复制提示词',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'p2a-dsh-btn p2a-dsh-btn-primary',
                    onClick: () => {
                      deliverToComposer(previewDoc.markdown, false);
                      setPreviewDoc(null);
                      setOpen(false);
                    },
                  },
                  '填入输入框',
                ),
              ),
            ),
          ),
          document.body,
        )
      : null;

  const modal = open
    ? ReactDomRef.createPortal(
        h(
          'div',
          {
            className: 'p2a-dsh-modal-mask p2a-dsh-theme',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': 'point2ai 批注记录',
            onClick: () => setOpen(false),
          },
          h(
            'div',
            {
              className: 'p2a-dsh-card',
              onClick: (e: MouseEvent) => e.stopPropagation(),
            },
            h(
              'div',
              { className: 'p2a-dsh-header' },
              h(
                'div',
                { className: 'p2a-dsh-title-wrap' },
                h(TargetIcon),
                h(
                  'div',
                  null,
                  h('h3', { className: 'p2a-dsh-title' }, 'point2ai · 批注记录'),
                  h(
                    'div',
                    { className: 'p2a-dsh-subtitle' },
                    `待处理 ${openCount} 批 · 可重新框选修改、预览提示词或回填输入框`,
                  ),
                ),
              ),
              h(
                'div',
                { className: 'p2a-dsh-header-actions' },
                hotkey?.supported && hotkey.available
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'p2a-dsh-btn',
                        disabled: togglingHotkey,
                        onClick: handleToggleHotkey,
                      },
                      hotkey.running ? `截屏热键 ${hotkey.symbol} ✓` : `开启热键 (${hotkey.symbol})`,
                    )
                  : null,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'p2a-dsh-btn',
                    disabled: loading,
                    onClick: loadBatches,
                  },
                  loading ? '刷新中…' : '刷新',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'p2a-dsh-btn p2a-dsh-close',
                    'aria-label': '关闭',
                    onClick: () => setOpen(false),
                  },
                  '✕',
                ),
              ),
            ),
            notice
              ? h(
                  'div',
                  { className: `p2a-dsh-banner ${notice.kind === 'error' ? 'is-error' : 'is-info'}` },
                  notice.text,
                )
              : null,
            h(
              'div',
              { className: 'p2a-dsh-body' },
              batches.map((b) =>
                h(
                  'div',
                  { key: b.id, className: 'p2a-dsh-batch' },
                  h(
                    'div',
                    { className: 'p2a-dsh-batch-top' },
                    h(
                      'div',
                      null,
                      h('div', { className: 'p2a-dsh-batch-title' }, b.title || b.targetLabel || b.id),
                      h(
                        'div',
                        { className: 'p2a-dsh-batch-meta' },
                        `${formatTimeShort(b.createdAt)} · 共 ${b.itemCount} 条批注`,
                      ),
                    ),
                    h(
                      'div',
                      { className: 'p2a-dsh-chips' },
                      h('span', { className: 'p2a-dsh-chip' }, b.mode === 'web' ? '网页元素' : '图像框选'),
                      h(
                        'span',
                        {
                          className: `p2a-dsh-chip ${b.status === 'open' ? 'is-open' : 'is-resolved'}`,
                        },
                        b.status === 'open' ? '待处理' : '已完成',
                      ),
                    ),
                  ),
                  b.previewNotes.length > 0
                    ? h(
                        'ol',
                        { className: 'p2a-dsh-notes' },
                        b.previewNotes.map((note, idx) => h('li', { key: idx }, note)),
                      )
                    : null,
                  b.assets?.originalUrl || (b.assets?.cropUrls?.length ?? 0) > 0
                    ? h(
                        'div',
                        { className: 'p2a-dsh-thumbs' },
                        b.assets?.originalUrl
                          ? h('img', {
                              className: 'p2a-dsh-thumb',
                              src: b.assets.originalUrl,
                              alt: '干净原图',
                              title: '无字干净原图',
                            })
                          : null,
                        ...(b.assets?.cropUrls ?? []).slice(0, 3).map((cropUrl, idx) =>
                          h('img', {
                            key: cropUrl,
                            className: 'p2a-dsh-thumb',
                            src: cropUrl,
                            alt: `切片 #${idx + 1}`,
                            title: `无字局部切片 #${idx + 1}`,
                          }),
                        ),
                      )
                    : null,
                  h(
                    'div',
                    { className: 'p2a-dsh-batch-actions' },
                    b.mode === 'image' && b.assets?.originalUrl
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'p2a-dsh-btn p2a-dsh-btn-tonal',
                            disabled: busyId === b.id,
                            onClick: () => void handleReEditImageBatch(b),
                          },
                          '继续编辑',
                        )
                      : null,
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'p2a-dsh-btn',
                        disabled: busyId === b.id,
                        onClick: () => void handlePreviewBatch(b),
                      },
                      '预览 / 复制',
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'p2a-dsh-btn p2a-dsh-btn-primary',
                        disabled: busyId === b.id,
                        onClick: () => void handleDeliver(b.id, false),
                      },
                      '填入输入框',
                    ),
                    b.status === 'open'
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'p2a-dsh-btn',
                            disabled: busyId === b.id,
                            onClick: () => void handleResolve(b.id),
                          },
                          '标记已完成',
                        )
                      : null,
                  ),
                ),
              ),
            ),
          ),
        ),
        document.body,
      )
    : null;

  return h(
    'span',
    null,
    h(
      'button',
      {
        type: 'button',
        className: `p2a-dsh-launcher${open ? ' is-open' : ''}`,
        title: '查看或修改之前的 UI 批注',
        'aria-label': '批注记录',
        'aria-expanded': open,
        onClick: () => setOpen((prev) => !prev),
      },
      h(TargetIcon),
      h('span', null, '批注记录'),
      openCount > 0 ? h('span', { className: 'p2a-dsh-count' }, String(openCount)) : null,
    ),
    modal,
    previewModal,
  );
}

export function factory(requireFn: (id: string) => unknown) {
  ReactRef = requireFn('react') as ReactLike;
  ReactDomRef = requireFn('react-dom') as ReactDomLike;

  return {
    inject: ['slots'],
    apply(ctx: {
      effect: (fn: () => void | (() => void), label?: string) => void;
      slots: {
        inject: (name: string, fn: () => unknown) => void;
        register: (
          meta: { name: string; id: string; order: number },
          component: unknown,
        ) => unknown;
      };
    }) {
      ensureStyle();
      ctx.effect(() => removeStyle, 'point2ai: style cleanup');
      const disposeLightbox = installLightboxEnhancer({
        deliver: (markdown, sendNow) => activeDeliverFn?.(markdown, sendNow) ?? false,
        onBatchSubmitted: () => activeRefreshFn?.(),
      });
      ctx.effect(() => disposeLightbox, 'point2ai: lightbox annotator cleanup');
      ctx.slots.inject('conversation.input.left', () =>
        ctx.slots.register(
          {
            name: 'conversation.input.left',
            id: 'point2ai',
            order: 55,
          },
          ComposerLauncher,
        ),
      );
    },
  };
}

if (typeof window !== 'undefined' && window.__ModuleLoader__) {
  window.__ModuleLoader__.load({ id: PLUGIN_ID, factory });
}
