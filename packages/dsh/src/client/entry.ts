import canvasCss from '@point2ai/annotator/canvas.css';
import { installLightboxEnhancer, openImageAnnotatorModal } from './lightbox-annotator';
import {
  copyTextSafe,
  deliverAnnotatedImageToDshSession,
  deliverToDshSession,
  resolveCurrentSessionId,
  type DshDeliverContext,
  type DshSessionListSnapshotLike,
  type LiveAnnotationDraftItem,
  tr,
} from './lightbox-utils';
import stylesCss from './styles.css';

const PLUGIN_ID = 'dsh-plugin-point2ai';
const PANEL_ID = 'point2ai';
const STYLE_ID = 'p2a-dsh-style';
const API_BASE = '/point2ai/api';

type BatchFilter = 'all' | 'open' | 'resolved';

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
    indexUrl?: string;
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
        shape?: 'box' | 'point' | 'arrow';
        px?: { x: number; y: number; w: number; h: number };
        arrow?: { from: { x: number; y: number }; to: { x: number; y: number } };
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

interface DshPluginContext extends DshDeliverContext {
  effect: (fn: () => void | (() => void), label?: string) => void;
  slots: {
    inject: (name: string, fn: () => unknown) => void;
    register: (
      meta: Record<string, unknown>,
      component: unknown,
    ) => unknown;
  };
}

interface MainPanelProps {
  useSessions?: <T>(selector: (state: DshSessionListSnapshotLike | undefined) => T) => T;
}

interface SidebarPanelIconProps {
  size?: number;
  active?: boolean;
}

let ReactRef: ReactLike;
let ReactDomRef: ReactDomLike;
let activeRefreshFn: (() => void) | null = null;

function ensureStyle(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `${canvasCss}\n${stylesCss}`;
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

function TargetIcon({ size = 16 }: { size?: number } = {}) {
  const h = ReactRef.createElement;
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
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

function SidebarPanelIcon(props: SidebarPanelIconProps) {
  return ReactRef.createElement(TargetIcon, { size: props?.size ?? 16 });
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function createHistoryPanel(ctx: DshPluginContext) {
  return function HistoryPanel(props: MainPanelProps) {
    const h = ReactRef.createElement;
    const { useState, useEffect, useCallback } = ReactRef;
    const [batches, setBatches] = useState<BatchSummaryCard[]>([]);
    const [openCount, setOpenCount] = useState(0);
    const [filter, setFilter] = useState<BatchFilter>('all');
    const [loading, setLoading] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [previewDoc, setPreviewDoc] = useState<{ title: string; markdown: string } | null>(null);
    const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

    const currentSessionId =
      typeof props?.useSessions === 'function'
        ? props.useSessions((s) => resolveCurrentSessionId(s))
        : resolveCurrentSessionId(ctx.sessions?.list?.getSnapshot?.());

    const loadBatches = useCallback(async () => {
      setLoading(true);
      try {
        const batchesRes = await apiJson<{ ok: boolean; batches: BatchSummaryCard[]; openCount: number }>(
          '/batches?limit=50',
        );
        setBatches(batchesRes.batches ?? []);
        setOpenCount(batchesRes.openCount ?? 0);
      } catch (err) {
        setNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : tr('读取 point2ai 批注记录失败', 'Could not load point2ai annotations'),
        });
      } finally {
        setLoading(false);
      }
    }, []);

    const deliverMarkdown = useCallback(async (markdown: string, sendNow: boolean): Promise<boolean> => {
      const result = deliverToDshSession(ctx, markdown, sendNow, { returnToConversation: true });
      if (result.ok) {
        setPreviewDoc(null);
        return true;
      }

      const copied = await copyTextSafe(markdown);
      setNotice({
        kind: copied ? 'info' : 'error',
        text: copied
          ? tr('当前未打开会话，已自动复制提示词到剪贴板，打开会话后粘贴即可', 'No session is open. The prompt is on your clipboard, paste it once you open one')
          : tr('当前未打开会话且剪贴板写入受限，请点「预览 / 复制」手动复制', 'No session is open and the clipboard is blocked. Use Preview / Copy to copy by hand'),
      });
      return false;
    }, []);

    useEffect(() => {
      activeRefreshFn = () => {
        void loadBatches();
      };
      return () => {
        activeRefreshFn = null;
      };
    }, [loadBatches]);

    useEffect(() => {
      void loadBatches();
      const timer = window.setInterval(() => {
        void loadBatches();
      }, 10000);
      return () => window.clearInterval(timer);
    }, [loadBatches]);

    useEffect(() => {
      if (!previewDoc) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setPreviewDoc(null);
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [previewDoc]);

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
          text: err instanceof Error ? err.message : tr('读取批注详情失败', 'Could not load the annotation'),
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
          throw new Error(tr('该批注没有关联的原图，无法重新框选', 'This annotation has no original image to edit'));
        }
        const initialItems: LiveAnnotationDraftItem[] = data.batch.items
          .filter((it) => it.target.kind === 'image' && it.target.px)
          .map((it) => ({
            id: it.id,
            shape:
              it.target.shape === 'point'
                ? 'point'
                : it.target.shape === 'arrow'
                  ? 'arrow'
                  : 'box',
            px: it.target.px!,
            ...(it.target.arrow ? { arrow: it.target.arrow } : {}),
            note: it.note,
          }));

        openImageAnnotatorModal({
          src,
          alt: card.title || 'image.png',
          initialItems,
          bridge: {
            deliverText: (markdown, sendNow) =>
              deliverToDshSession(ctx, markdown, sendNow, { returnToConversation: true }).ok,
            deliverAnnotatedImage: (image, sendNow) =>
              deliverAnnotatedImageToDshSession(ctx, image, sendNow, { returnToConversation: true }).ok,
            onBatchSubmitted: () => void loadBatches(),
          },
        });
      } catch (err) {
        setNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : tr('无法打开图片编辑', 'Could not open the image editor'),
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
        await deliverMarkdown(data.markdown, sendNow);
      } catch (err) {
        setNotice({
          kind: 'error',
          text: err instanceof Error ? err.message : tr('填入批注失败', 'Could not insert the annotation'),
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
          text: err instanceof Error ? err.message : tr('标记失败', 'Could not mark it as done'),
        });
      } finally {
        setBusyId(null);
      }
    };

    const resolvedCount = Math.max(0, batches.length - openCount);
    const filteredBatches = batches.filter((b) => {
      if (filter === 'open') return b.status === 'open';
      if (filter === 'resolved') return b.status === 'resolved';
      return true;
    });

    const previewModal = previewDoc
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
                'aria-label': tr('预览提示词', 'Prompt preview'),
                onClick: (e: MouseEvent) => e.stopPropagation(),
              },
              h(
                'div',
                { className: 'p2a-dsh-header' },
                h(
                  'div',
                  null,
                  h('h3', { className: 'p2a-dsh-title' }, tr(`提示词预览 · ${previewDoc.title}`, `Prompt preview · ${previewDoc.title}`)),
                  h('div', { className: 'p2a-dsh-subtitle' }, tr('可直接复制或填入当前会话输入框', 'Copy it, or insert it into the current session')),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'p2a-dsh-btn p2a-dsh-close',
                    'aria-label': tr('关闭预览', 'Close preview'),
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
                  tr('返回列表', 'Back to list'),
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
                        text: ok ? tr('已复制提示词到剪贴板', 'Prompt copied') : tr('剪贴板写入受限，请全选文本复制', 'The clipboard is blocked. Select the text and copy it'),
                      });
                    },
                  },
                  tr('复制提示词', 'Copy prompt'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'p2a-dsh-btn p2a-dsh-btn-primary',
                    onClick: () => {
                      void deliverMarkdown(previewDoc.markdown, false);
                    },
                  },
                  tr('填入输入框', 'Insert into input'),
                ),
              ),
            ),
          ),
          document.body,
        )
      : null;

    const filterTabs: Array<{ key: BatchFilter; label: string }> = [
      { key: 'all', label: tr(`全部 (${batches.length})`, `All (${batches.length})`) },
      { key: 'open', label: tr(`待处理 (${openCount})`, `Open (${openCount})`) },
      { key: 'resolved', label: tr(`已完成 (${resolvedCount})`, `Done (${resolvedCount})`) },
    ];

    return h(
      'div',
      { className: 'p2a-panel p2a-dsh-theme' },
      h(
        'div',
        { className: 'p2a-panel-header' },
        h(
          'div',
          { className: 'p2a-dsh-title-wrap' },
          h(TargetIcon, { size: 20 }),
          h(
            'div',
            null,
            h('h2', { className: 'p2a-dsh-title' }, tr('point2ai · 批注记录', 'point2ai · Annotations')),
            h(
              'div',
              { className: 'p2a-dsh-subtitle' },
              currentSessionId
                ? tr(`待处理 ${openCount} 批 · 点「填入输入框」自动回到当前会话`, `${openCount} open · Insert into input takes you back to the session`)
                : tr(`待处理 ${openCount} 批 · 当前未选中会话，点「填入输入框」将自动复制提示词`, `${openCount} open · No session selected, so the prompt is copied instead`),
            ),
          ),
        ),
        h(
          'div',
          { className: 'p2a-dsh-header-actions' },
          h(
            'div',
            { className: 'p2a-filter-group', role: 'tablist', 'aria-label': tr('批注状态筛选', 'Filter by status') },
            filterTabs.map((tab) =>
              h(
                'button',
                {
                  key: tab.key,
                  type: 'button',
                  role: 'tab',
                  'aria-selected': filter === tab.key,
                  className: `p2a-filter-pill${filter === tab.key ? ' is-active' : ''}`,
                  onClick: () => setFilter(tab.key),
                },
                tab.label,
              ),
            ),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'p2a-dsh-btn',
              disabled: loading,
              onClick: loadBatches,
            },
            loading ? tr('刷新中…', 'Refreshing…') : tr('刷新', 'Refresh'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'p2a-dsh-btn p2a-dsh-btn-tonal',
              onClick: () => ctx.layout?.selectPanel?.(null),
            },
            tr('返回会话', 'Back to session'),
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
        { className: 'p2a-panel-body' },
        h(
          'div',
          { className: 'p2a-panel-content' },
          filteredBatches.length === 0
            ? h(
                'div',
                { className: 'p2a-dsh-empty' },
                h(
                  'h4',
                  null,
                  batches.length === 0
                    ? tr('暂无 UI 批注记录', 'No annotations yet')
                    : filter === 'open'
                      ? tr('没有待处理的批注', 'Nothing open')
                      : tr('没有已完成的批注', 'Nothing done yet'),
                ),
                h(
                  'p',
                  null,
                  batches.length === 0
                    ? tr('在会话中点开任意图片点击「框选批注」，或使用浏览器插件 / 桌面截屏热键即可在此统一查看与重编。', 'Open an image in a session and click Annotate, or use the browser extension or the screenshot hotkey. Everything shows up here.')
                    : tr('你可以切换到「全部」查看历史记录，或回到会话继续新的标注。', 'Switch to All for the history, or go back to the session and mark something new.'),
                ),
              )
            : filteredBatches.map((b) =>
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
                        tr(`${formatTimeShort(b.createdAt)} · 共 ${b.itemCount} 条批注`, `${formatTimeShort(b.createdAt)} · ${b.itemCount} item${b.itemCount === 1 ? '' : 's'}`),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'p2a-dsh-chips' },
                      h('span', { className: 'p2a-dsh-chip' }, b.mode === 'web' ? tr('网页元素', 'Web page') : tr('图像框选', 'Image')),
                      h(
                        'span',
                        {
                          className: `p2a-dsh-chip ${b.status === 'open' ? 'is-open' : 'is-resolved'}`,
                        },
                        b.status === 'open' ? tr('待处理', 'Open') : tr('已完成', 'Done'),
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
                  b.assets?.indexUrl || b.assets?.originalUrl || (b.assets?.cropUrls?.length ?? 0) > 0
                    ? h(
                        'div',
                        { className: 'p2a-dsh-thumbs' },
                        b.assets?.indexUrl
                          ? h('img', {
                              className: 'p2a-dsh-thumb',
                              src: b.assets.indexUrl,
                              alt: tr('全局索引图', 'Index image'),
                              title: tr('带编号全局索引图', 'Index image with numbers'),
                            })
                          : null,
                        b.assets?.originalUrl
                          ? h('img', {
                              className: 'p2a-dsh-thumb',
                              src: b.assets.originalUrl,
                              alt: tr('干净原图', 'Original'),
                              title: tr('无字干净原图', 'Unmarked original'),
                            })
                          : null,
                        ...(b.assets?.cropUrls ?? []).slice(0, 3).map((cropUrl, idx) =>
                          h('img', {
                            key: cropUrl,
                            className: 'p2a-dsh-thumb',
                            src: cropUrl,
                            alt: tr(`切片 #${idx + 1}`, `Crop #${idx + 1}`),
                            title: tr(`含周边无字切片 #${idx + 1}`, `Unmarked crop #${idx + 1} with context`),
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
                          tr('继续编辑', 'Edit'),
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
                      tr('预览 / 复制', 'Preview / Copy'),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'p2a-dsh-btn p2a-dsh-btn-primary',
                        disabled: busyId === b.id,
                        onClick: () => void handleDeliver(b.id, false),
                      },
                      tr('填入输入框', 'Insert into input'),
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
                          tr('标记已完成', 'Mark as done'),
                        )
                      : null,
                  ),
                ),
              ),
        ),
      ),
      previewModal,
    );
  };
}

export function factory(requireFn: (id: string) => unknown) {
  ReactRef = requireFn('react') as ReactLike;
  ReactDomRef = requireFn('react-dom') as ReactDomLike;

  return {
    inject: ['slots', 'layout', 'sessions', 'conversation'],
    apply(ctx: DshPluginContext) {
      ensureStyle();
      ctx.effect(() => removeStyle, 'point2ai: style cleanup');
      const disposeLightbox = installLightboxEnhancer({
        deliverText: (markdown, sendNow) => deliverToDshSession(ctx, markdown, sendNow).ok,
        deliverAnnotatedImage: (image, sendNow) =>
          deliverAnnotatedImageToDshSession(ctx, image, sendNow).ok,
        onBatchSubmitted: () => activeRefreshFn?.(),
      });
      ctx.effect(() => disposeLightbox, 'point2ai: lightbox annotator cleanup');

      const HistoryPanel = createHistoryPanel(ctx);
      ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: PANEL_ID,
          },
          HistoryPanel,
        ),
      );
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 50,
            label: tr('批注记录', 'Annotations'),
          },
          SidebarPanelIcon,
        ),
      );
    },
  };
}

if (typeof window !== 'undefined' && window.__ModuleLoader__) {
  window.__ModuleLoader__.load({ id: PLUGIN_ID, factory });
}
