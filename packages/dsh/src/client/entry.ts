import { installLightboxEnhancer } from './lightbox-annotator';
import { appendBatchToDraft } from './lightbox-utils';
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
  const [capturing, setCapturing] = useState(false);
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
        text: err instanceof Error ? err.message : '读取 point2ai 批注列表失败',
      });
    } finally {
      setLoading(false);
    }
  }, []);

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
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, loadBatches]);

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

  const handleCapture = async () => {
    setCapturing(true);
    setNotice(null);
    try {
      const res = await apiJson<{ ok: boolean; cancelled?: boolean; url?: string; error?: string }>(
        '/capture',
        { method: 'POST', body: '{}' },
      );
      if (res.cancelled) {
        setNotice({ kind: 'info', text: '已取消截屏。' });
      } else {
        setNotice({
          kind: 'info',
          text: '已在浏览器打开 point2ai 批注画布；提交后点击「刷新」即可填入会话。',
        });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '截屏启动失败',
      });
    } finally {
      setCapturing(false);
    }
  };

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
          ? `全局截屏热键已开启（${res.hotkey.symbol}），在任意应用前台按下即可截屏批注。`
          : '已暂停全局截屏热键。',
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

  const handleOpenAnnotator = async (target: 'annotate' | 'workbench') => {
    setNotice(null);
    try {
      await apiJson<{ ok: boolean; url: string }>('/open', {
        method: 'POST',
        body: JSON.stringify({ target }),
      });
      setNotice({
        kind: 'info',
        text: target === 'workbench' ? '已在浏览器打开 point2ai 工作台。' : '已在浏览器打开 point2ai 图像画布。',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : '打开浏览器失败',
      });
    }
  };

  const handleDeliver = async (batchId: string, sendNow: boolean) => {
    setBusyId(batchId);
    setNotice(null);
    try {
      const data = await apiJson<{ ok: boolean; markdown: string }>(`/batches/${encodeURIComponent(batchId)}`);
      if (!props.inputActions?.setDraft) {
        throw new Error('当前会话输入框不支持自动填充，请直接使用工具 point2ai_get_latest 读取。');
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

  const modal = open
    ? ReactDomRef.createPortal(
        h(
          'div',
          {
            className: 'p2a-dsh-modal-mask p2a-dsh-theme',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': 'point2ai UI 批注',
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
                  h('h3', { className: 'p2a-dsh-title' }, 'point2ai · 原地 UI 批注'),
                  h(
                    'div',
                    { className: 'p2a-dsh-subtitle' },
                    hotkey?.running
                      ? `全局截屏热键 ${hotkey.symbol} 已就绪 · 待处理 ${openCount} 批`
                      : `待处理 ${openCount} 批 · 与浏览器扩展 / 图像画布实时共享`,
                  ),
                ),
              ),
              h(
                'div',
                { className: 'p2a-dsh-header-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'p2a-dsh-btn p2a-dsh-btn-primary',
                    disabled: capturing,
                    onClick: handleCapture,
                  },
                  capturing ? '截屏中…' : '截屏并批注',
                ),
                hotkey?.supported && hotkey.available
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'p2a-dsh-btn',
                        disabled: togglingHotkey,
                        onClick: handleToggleHotkey,
                      },
                      hotkey.running ? `热键 ${hotkey.symbol} ✓` : `开启热键 (${hotkey.symbol})`,
                    )
                  : null,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'p2a-dsh-btn p2a-dsh-btn-tonal',
                    onClick: () => handleOpenAnnotator('annotate'),
                  },
                  '打开画布',
                ),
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
              batches.length === 0
                ? h(
                    'div',
                    { className: 'p2a-dsh-empty' },
                    h('h4', null, '暂无 UI 批注记录'),
                    h(
                      'p',
                      null,
                      '点击右上角「截屏并批注」框选桌面应用/游戏画面，或在 Chrome/Edge 网页中使用 point2ai 扩展拾取元素（提交后此处会自动同步，AI 也可直接调用 point2ai_get_latest 读取）。',
                    ),
                  )
                : batches.map((b) =>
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
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'p2a-dsh-btn p2a-dsh-btn-primary',
                            disabled: busyId === b.id,
                            onClick: () => handleDeliver(b.id, false),
                          },
                          '填入输入框',
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'p2a-dsh-btn p2a-dsh-btn-tonal',
                            disabled: busyId === b.id,
                            onClick: () => handleDeliver(b.id, true),
                          },
                          '填入并发送',
                        ),
                        b.status === 'open'
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'p2a-dsh-btn',
                                disabled: busyId === b.id,
                                onClick: () => handleResolve(b.id),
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
        title: 'point2ai · 查看或抓取 UI 批注',
        'aria-label': 'UI 批注',
        'aria-expanded': open,
        onClick: () => setOpen((prev) => !prev),
      },
      h(TargetIcon),
      h('span', null, 'UI 批注'),
      openCount > 0 ? h('span', { className: 'p2a-dsh-count' }, String(openCount)) : null,
    ),
    modal,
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
