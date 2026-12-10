import {
  formatBatchMarkdown,
  normalizeRect,
  type AnnotationBatch,
  type ImageContext,
  type ImageSourceKind,
  type ImageTarget,
  type RectPx,
  type SubmitBatchResponse,
  type SubmitImageBatchRequest,
} from '@point2ai/protocol';
import {
  clamp,
  clampPointToImage,
  computePopoverPosition,
  fitImageToViewport,
  imageToScreen,
  isMacPlatform,
  movePoint,
  moveRect,
  rectFromDrag,
  resizeRect,
  screenToImage,
  zoomAroundPoint,
  type Point2D,
  type ResizeHandle,
  type Size2D,
  type ViewportTransform,
} from './geometry.js';

type ToolMode = 'box' | 'point';
type PreviewTab = 'summary' | 'markdown';

interface DraftAnnotation {
  id: string;
  shape: 'box' | 'point';
  px: RectPx;
  note: string;
  isNewDraft: boolean;
}

interface UndoEntry {
  items: DraftAnnotation[];
  selectedId: string | null;
  label: string;
}

interface StagingResponse {
  ok: true;
  stageId: string;
  label?: string;
  width?: number;
  height?: number;
  imageBase64: string;
}

type ActiveDrag =
  | { kind: 'none' }
  | { kind: 'pan'; startClient: Point2D; startPanX: number; startPanY: number }
  | { kind: 'draw-box'; startImg: Point2D; currentImg: Point2D }
  | {
      kind: 'move-box';
      id: string;
      startClient: Point2D;
      startImg: Point2D;
      initialRect: RectPx;
      moved: boolean;
    }
  | {
      kind: 'move-point';
      id: string;
      startClient: Point2D;
      startImg: Point2D;
      initialRect: RectPx;
      moved: boolean;
    }
  | {
      kind: 'resize-box';
      id: string;
      handle: ResizeHandle;
      startImg: Point2D;
      initialRect: RectPx;
    };

const MIN_BOX_SIZE = 4;
const MIN_SCALE = 0.1;
const MAX_SCALE = 8;
const NARROW_BREAKPOINT = 980;
const SIDE_RAIL_WIDTH = 280;
const MAX_UNDO_STACK = 30;

const navWithUAData = navigator as Navigator & { userAgentData?: { platform?: string } };
const IS_MAC = isMacPlatform(
  navWithUAData.userAgentData?.platform ?? navigator.platform,
  navigator.userAgent,
);
const SUBMIT_SHORTCUT = IS_MAC ? '⌘↵' : 'Ctrl+Enter';
const PASTE_SHORTCUT = IS_MAC ? '⌘V' : 'Ctrl+V';
const UNDO_SHORTCUT = IS_MAC ? '⌘Z' : 'Ctrl+Z';
const IS_QUICK_APP_WINDOW = new URLSearchParams(window.location.search).get('app') === '1';
let quickCloseTimer: number | undefined;

function mustEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

const el = {
  imageMeta: mustEl<HTMLSpanElement>('image-meta'),
  hubStatus: mustEl<HTMLSpanElement>('hub-status'),
  segBtns: Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn[data-tool]')),
  zoomOut: mustEl<HTMLButtonElement>('zoom-out'),
  zoomReset: mustEl<HTMLButtonElement>('zoom-reset'),
  zoomIn: mustEl<HTMLButtonElement>('zoom-in'),
  zoomFit: mustEl<HTMLButtonElement>('zoom-fit'),
  btnToggleMd: mustEl<HTMLButtonElement>('btn-toggle-md'),
  btnToggleRail: mustEl<HTMLButtonElement>('btn-toggle-rail'),
  railCount: mustEl<HTMLSpanElement>('rail-count'),
  btnReplaceImage: mustEl<HTMLButtonElement>('btn-replace-image'),
  btnSubmit: mustEl<HTMLButtonElement>('btn-submit'),

  canvasStage: mustEl<HTMLElement>('canvas-stage'),
  fileInput: mustEl<HTMLInputElement>('file-input'),
  emptyState: mustEl<HTMLDivElement>('empty-state'),
  emptyPasteKbd: mustEl<HTMLElement>('empty-paste-kbd'),
  btnBrowseEmpty: mustEl<HTMLButtonElement>('btn-browse-empty'),
  btnPasteEmpty: mustEl<HTMLButtonElement>('btn-paste-empty'),
  dropOverlay: mustEl<HTMLDivElement>('drop-overlay'),
  canvasViewport: mustEl<HTMLDivElement>('canvas-viewport'),
  stageTransform: mustEl<HTMLDivElement>('stage-transform'),
  canvasImage: mustEl<HTMLImageElement>('canvas-image'),
  overlayLayer: mustEl<HTMLDivElement>('overlay-layer'),
  canvasHints: mustEl<HTMLDivElement>('canvas-hints'),

  popover: mustEl<HTMLDivElement>('annotation-popover'),
  popoverIndex: mustEl<HTMLSpanElement>('popover-index'),
  popoverCoords: mustEl<HTMLSpanElement>('popover-coords'),
  popoverNote: mustEl<HTMLTextAreaElement>('popover-note'),
  popoverDelete: mustEl<HTMLButtonElement>('popover-delete'),
  popoverConfirm: mustEl<HTMLButtonElement>('popover-confirm'),

  sideRail: mustEl<HTMLElement>('side-rail'),
  railSubCount: mustEl<HTMLSpanElement>('rail-sub-count'),
  btnClearAll: mustEl<HTMLButtonElement>('btn-clear-all'),
  annotationList: mustEl<HTMLDivElement>('annotation-list'),

  snackbar: mustEl<HTMLDivElement>('snackbar'),
  snackbarText: mustEl<HTMLSpanElement>('snackbar-text'),
  snackbarAction: mustEl<HTMLButtonElement>('snackbar-action'),

  mdDialogBackdrop: mustEl<HTMLDivElement>('md-dialog-backdrop'),
  mdDialogMeta: mustEl<HTMLParagraphElement>('md-dialog-meta'),
  tabSummary: mustEl<HTMLButtonElement>('tab-summary'),
  tabMarkdown: mustEl<HTMLButtonElement>('tab-markdown'),
  mdSummaryPanel: mustEl<HTMLDivElement>('md-summary-panel'),
  mdPreviewContent: mustEl<HTMLPreElement>('md-preview-content'),
  mdDialogClose: mustEl<HTMLButtonElement>('md-dialog-close'),
  mdDialogCloseBtn: mustEl<HTMLButtonElement>('md-dialog-close-btn'),
  mdDialogCopy: mustEl<HTMLButtonElement>('md-dialog-copy'),
};

const state = {
  tool: 'box' as ToolMode,
  source: 'paste' as ImageSourceKind,
  sourceLabel: undefined as string | undefined,
  naturalWidth: 0,
  naturalHeight: 0,
  originalImageBase64: '',
  hasImage: false,
  transform: { panX: 0, panY: 0, scale: 1 } as ViewportTransform,
  isFitMode: true,
  isSpaceDown: false,
  isSubmitting: false,

  items: [] as DraftAnnotation[],
  undoStack: [] as UndoEntry[],
  selectedId: null as string | null,
  popoverOpenForId: null as string | null,
  editingOriginalNote: '',
  activeDrag: { kind: 'none' } as ActiveDrag,

  lastMarkdown: '',
  lastBatchId: '',
  lastBatch: null as AnnotationBatch | null,
  previewTab: 'summary' as PreviewTab,
  railCollapsed: true,
  userOpenedRailInNarrow: false,
  lastIsNarrow: window.innerWidth <= NARROW_BREAKPOINT,
  nextIdSeq: 1,
};

let snackbarTimer: number | undefined;
let snackbarActionHandler: (() => void) | null = null;
let dragEnterDepth = 0;

function imageBounds(): Size2D {
  return { width: state.naturalWidth, height: state.naturalHeight };
}

function viewportBounds(): Size2D {
  const rect = el.canvasViewport.getBoundingClientRect();
  return { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
}

function clientToViewport(clientX: number, clientY: number): Point2D {
  const rect = el.canvasViewport.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

function formatCoordsLabel(shape: 'box' | 'point', px: RectPx): string {
  if (shape === 'point') {
    return `px(${px.x}, ${px.y})`;
  }
  return `px(${px.x}, ${px.y}, ${px.w}, ${px.h})`;
}

function sourceKindLabel(source: ImageSourceKind): string {
  if (source === 'capture') return '截屏';
  if (source === 'file') return '文件';
  return '粘贴';
}

interface SnackbarAction {
  label: string;
  onClick: () => void;
}

function showSnackbar(message: string, action?: SnackbarAction): void {
  el.snackbarText.textContent = message;
  snackbarActionHandler = action?.onClick ?? null;
  if (action) {
    el.snackbarAction.textContent = action.label;
    el.snackbarAction.hidden = false;
  } else {
    el.snackbarAction.hidden = true;
  }
  el.snackbar.hidden = false;

  if (snackbarTimer !== undefined) {
    window.clearTimeout(snackbarTimer);
  }
  snackbarTimer = window.setTimeout(() => {
    el.snackbar.hidden = true;
    snackbarActionHandler = null;
    snackbarTimer = undefined;
  }, 4500);
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function checkHubHealth(): Promise<void> {
  const labelEl = el.hubStatus.querySelector('.hub-label');
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch('/api/health', { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    el.hubStatus.dataset.state = 'online';
    if (labelEl) labelEl.textContent = '本地服务就绪';
  } catch {
    el.hubStatus.dataset.state = 'offline';
    if (labelEl) labelEl.textContent = '本地服务未连接';
  } finally {
    window.clearTimeout(timer);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image data URL'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

function decodeHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法解码图片内容'));
    img.src = src;
  });
}

function convertImageToCleanPngDataUrl(img: HTMLImageElement, fallbackDataUrl: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return fallbackDataUrl;
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL('image/png');
}

function inferImageMimeFromBase64(rawBase64: string): string {
  if (rawBase64.startsWith('/9j/')) return 'image/jpeg';
  if (rawBase64.startsWith('UklGR')) return 'image/webp';
  if (rawBase64.startsWith('R0lGOD')) return 'image/gif';
  return 'image/png';
}

async function loadImageFromDataUrl(
  rawDataUrl: string,
  source: ImageSourceKind,
  sourceLabel?: string,
  alreadyPng?: boolean,
): Promise<void> {
  const normalizedUrl = rawDataUrl.startsWith('data:')
    ? rawDataUrl
    : `data:${inferImageMimeFromBase64(rawDataUrl)};base64,${rawDataUrl}`;

  const img = await decodeHtmlImage(normalizedUrl);
  if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    throw new Error('图片尺寸无效');
  }

  const isPng = alreadyPng ?? normalizedUrl.startsWith('data:image/png;');
  const cleanPngDataUrl = isPng
    ? normalizedUrl
    : convertImageToCleanPngDataUrl(img, normalizedUrl);

  state.source = source;
  state.sourceLabel = sourceLabel;
  state.naturalWidth = img.naturalWidth;
  state.naturalHeight = img.naturalHeight;
  state.originalImageBase64 = cleanPngDataUrl;
  state.hasImage = true;
  state.items = [];
  state.undoStack = [];
  state.selectedId = null;
  state.popoverOpenForId = null;
  state.lastMarkdown = '';
  state.lastBatchId = '';
  state.lastBatch = null;
  state.activeDrag = { kind: 'none' };
  state.isFitMode = true;

  el.canvasImage.width = img.naturalWidth;
  el.canvasImage.height = img.naturalHeight;
  el.canvasImage.src = cleanPngDataUrl;

  el.emptyState.hidden = true;
  el.canvasViewport.hidden = false;
  el.popover.hidden = true;

  syncRailForViewport('image-loaded');
  updateMetaBadge();
  requestAnimationFrame(() => {
    fitToViewport();
    renderAll();
  });
}

async function loadImageBlob(blob: Blob, source: ImageSourceKind, sourceLabel?: string): Promise<void> {
  try {
    const dataUrl = await blobToDataUrl(blob);
    const isPng = blob.type === 'image/png' || dataUrl.startsWith('data:image/png;');
    await loadImageFromDataUrl(dataUrl, source, sourceLabel, isPng);
    showSnackbar(`已载入图片 (${state.naturalWidth}×${state.naturalHeight})`);
  } catch (err) {
    showSnackbar(err instanceof Error ? err.message : '载入图片失败');
  }
}

async function loadStagedImageFromQuery(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const stageId = params.get('stage');
  if (!stageId) return;

  try {
    const res = await fetch(`/api/staging/${encodeURIComponent(stageId)}`);
    if (!res.ok) {
      throw new Error(`无法读取暂存截图 (${res.status})`);
    }
    const data = (await res.json()) as Partial<StagingResponse>;
    if (!data.imageBase64) {
      throw new Error('暂存截图响应缺少 imageBase64');
    }
    await loadImageFromDataUrl(
      data.imageBase64,
      'capture',
      data.label || 'Screen Capture',
    );
  } catch (err) {
    showSnackbar(err instanceof Error ? err.message : '加载暂存截图失败');
  }
}

function updateMetaBadge(): void {
  if (!state.hasImage) {
    el.imageMeta.textContent = '未载入图像';
    el.imageMeta.title = '';
    return;
  }
  const dims = `${state.naturalWidth}×${state.naturalHeight}`;
  const srcText = sourceKindLabel(state.source);
  el.imageMeta.textContent = `${dims} · ${srcText}`;
  el.imageMeta.title = state.sourceLabel ? `${dims} · ${state.sourceLabel}` : `${dims} · ${srcText}`;
}

function applyTransform(): void {
  const { panX, panY, scale } = state.transform;
  el.stageTransform.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${scale})`;
  el.zoomReset.textContent = `${Math.round(scale * 100)}%`;
  el.zoomFit.classList.toggle('is-active', state.hasImage && state.isFitMode);
  renderOverlay();
  positionPopover();
}

function fitToViewport(): void {
  if (!state.hasImage) return;
  state.isFitMode = true;
  state.transform = fitImageToViewport(imageBounds(), viewportBounds(), 32);
  applyTransform();
}

function zoomToActualSize(): void {
  if (!state.hasImage) return;
  state.isFitMode = false;
  const vp = viewportBounds();
  state.transform = {
    scale: 1,
    panX: (vp.width - state.naturalWidth) / 2,
    panY: (vp.height - state.naturalHeight) / 2,
  };
  applyTransform();
}

function zoomByStep(factor: number, anchor?: Point2D): void {
  if (!state.hasImage) return;
  state.isFitMode = false;
  const vp = viewportBounds();
  const pivot = anchor ?? { x: vp.width / 2, y: vp.height / 2 };
  state.transform = zoomAroundPoint(
    state.transform,
    state.transform.scale * factor,
    pivot,
    MIN_SCALE,
    MAX_SCALE,
  );
  applyTransform();
}

function setTool(tool: ToolMode): void {
  state.tool = tool;
  for (const btn of el.segBtns) {
    btn.classList.toggle('is-active', btn.dataset.tool === tool);
  }
}

function applyRailDomState(): void {
  el.sideRail.classList.toggle('is-collapsed', state.railCollapsed);
  el.btnToggleRail.setAttribute('aria-expanded', String(!state.railCollapsed));
}

function syncRailForViewport(reason: 'boot' | 'image-loaded' | 'resize'): void {
  const isNarrow = window.innerWidth <= NARROW_BREAKPOINT;

  if (!state.hasImage) {
    state.railCollapsed = true;
  } else if (reason === 'image-loaded') {
    // Keep rail collapsed by default so user starts drawing directly without sidebar clutter
    state.railCollapsed = true;
  } else if (reason === 'resize' && isNarrow !== state.lastIsNarrow) {
    if (isNarrow) {
      state.railCollapsed = true;
    }
    if (!isNarrow) {
      state.userOpenedRailInNarrow = false;
    }
  }

  state.lastIsNarrow = isNarrow;
  applyRailDomState();
}

function updateImageDependentControls(): void {
  const disabled = !state.hasImage;
  for (const btn of el.segBtns) {
    btn.disabled = disabled;
  }
  el.zoomOut.disabled = disabled;
  el.zoomReset.disabled = disabled;
  el.zoomIn.disabled = disabled;
  el.zoomFit.disabled = disabled;
  el.zoomFit.classList.toggle('is-active', state.hasImage && state.isFitMode);
  el.btnClearAll.disabled = disabled || state.items.length === 0;
  el.btnClearAll.hidden = disabled || state.items.length === 0;

  const readyCount = state.items.filter((it) => it.note.trim().length > 0).length;
  el.btnToggleMd.hidden = !(state.hasImage && readyCount > 0) && !state.lastMarkdown;
}

function updateSubmitState(): void {
  const readyCount = state.items.filter((it) => it.note.trim().length > 0).length;
  el.btnSubmit.disabled = !state.hasImage || state.items.length === 0 || state.isSubmitting;
  el.btnSubmit.title = `提交批注 (${SUBMIT_SHORTCUT})`;
  el.btnSubmit.textContent = state.isSubmitting
    ? '提交中…'
    : readyCount > 0
      ? `提交批注 (${readyCount}) ${SUBMIT_SHORTCUT}`
      : `提交批注 (${SUBMIT_SHORTCUT})`;
}

function getItemIndex(id: string): number {
  return state.items.findIndex((it) => it.id === id) + 1;
}

function getItemById(id: string | null): DraftAnnotation | undefined {
  if (!id) return undefined;
  return state.items.find((it) => it.id === id);
}

function renderOverlay(): void {
  if (!state.hasImage) {
    el.overlayLayer.replaceChildren();
    return;
  }

  const fragment = document.createDocumentFragment();
  const { scale } = state.transform;

  state.items.forEach((item, idx) => {
    const displayIndex = idx + 1;
    const isSelected = item.id === state.selectedId;
    const screenOrigin = imageToScreen({ x: item.px.x, y: item.px.y }, state.transform);

    if (item.shape === 'box') {
      const box = document.createElement('div');
      box.className = isSelected ? 'ann-box is-selected' : 'ann-box';
      box.dataset.annId = item.id;
      box.style.left = `${screenOrigin.x}px`;
      box.style.top = `${screenOrigin.y}px`;
      box.style.width = `${Math.max(4, item.px.w * scale)}px`;
      box.style.height = `${Math.max(4, item.px.h * scale)}px`;

      const badge = document.createElement('span');
      badge.className = 'ann-badge';
      badge.textContent = `#${displayIndex}`;
      box.appendChild(badge);

      if (isSelected) {
        const handles: ResizeHandle[] = ['nw', 'ne', 'sw', 'se'];
        for (const h of handles) {
          const handleEl = document.createElement('div');
          handleEl.className = `resize-handle ${h}`;
          handleEl.dataset.annId = item.id;
          handleEl.dataset.handle = h;
          box.appendChild(handleEl);
        }

        const pill = document.createElement('span');
        pill.className = 'ann-coords-pill';
        pill.textContent = formatCoordsLabel('box', item.px);
        box.appendChild(pill);
      }

      fragment.appendChild(box);
    } else {
      const marker = document.createElement('div');
      marker.className = isSelected ? 'ann-point is-selected' : 'ann-point';
      marker.dataset.annId = item.id;
      marker.style.left = `${screenOrigin.x}px`;
      marker.style.top = `${screenOrigin.y}px`;

      const dot = document.createElement('span');
      dot.className = 'ann-point-dot';
      dot.textContent = `#${displayIndex}`;
      marker.appendChild(dot);

      if (isSelected) {
        const pill = document.createElement('span');
        pill.className = 'ann-coords-pill';
        pill.textContent = formatCoordsLabel('point', item.px);
        marker.appendChild(pill);
      }

      fragment.appendChild(marker);
    }
  });

  if (state.activeDrag.kind === 'draw-box') {
    const draft = rectFromDrag(
      state.activeDrag.startImg,
      state.activeDrag.currentImg,
      imageBounds(),
      1,
    );
    if (draft) {
      const origin = imageToScreen({ x: draft.x, y: draft.y }, state.transform);
      const draftEl = document.createElement('div');
      draftEl.className = 'ann-box is-selected is-draft';
      draftEl.style.left = `${origin.x}px`;
      draftEl.style.top = `${origin.y}px`;
      draftEl.style.width = `${draft.w * scale}px`;
      draftEl.style.height = `${draft.h * scale}px`;

      const pill = document.createElement('span');
      pill.className = 'ann-coords-pill';
      pill.textContent = formatCoordsLabel('box', draft);
      draftEl.appendChild(pill);

      fragment.appendChild(draftEl);
    }
  }

  el.overlayLayer.replaceChildren(fragment);
}

function renderSideRail(): void {
  const count = state.items.length;
  el.railCount.textContent = String(count);
  el.railSubCount.textContent = `${count} 条`;
  el.btnClearAll.hidden = count === 0;

  if (count === 0) {
    const empty = document.createElement('div');
    empty.className = 'rail-empty';
    empty.textContent = '在图像上拖拽框选或点击坐标点添加批注';
    el.annotationList.replaceChildren(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  state.items.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = item.id === state.selectedId ? 'rail-item is-selected' : 'rail-item';
    card.dataset.annId = item.id;

    const top = document.createElement('div');
    top.className = 'rail-item-top';

    const meta = document.createElement('div');
    meta.className = 'rail-item-meta';

    const indexBadge = document.createElement('span');
    indexBadge.className = 'rail-item-index';
    indexBadge.textContent = `#${idx + 1}`;

    const coords = document.createElement('span');
    coords.className = 'rail-item-coords';
    coords.textContent = formatCoordsLabel(item.shape, item.px);

    meta.append(indexBadge, coords);

    const actions = document.createElement('div');
    actions.className = 'rail-item-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'rail-icon-btn';
    editBtn.title = '编辑批注';
    editBtn.textContent = '✎';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      focusAnnotation(item.id, true);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'rail-icon-btn is-danger';
    delBtn.title = '删除批注';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteAnnotation(item.id);
    });

    actions.append(editBtn, delBtn);
    top.append(meta, actions);

    const noteEl = document.createElement('p');
    const trimmed = item.note.trim();
    noteEl.className = trimmed ? 'rail-item-note' : 'rail-item-note is-empty';
    noteEl.textContent = trimmed || '(待填写批注)';

    card.append(top, noteEl);
    card.addEventListener('click', () => {
      focusAnnotation(item.id, true);
    });

    fragment.appendChild(card);
  });

  el.annotationList.replaceChildren(fragment);
}

function renderAll(): void {
  renderOverlay();
  renderSideRail();
  updateImageDependentControls();
  updateSubmitState();
}

function positionPopover(): void {
  const item = getItemById(state.popoverOpenForId);
  if (!item || !state.hasImage || el.popover.hidden) return;

  const vp = viewportBounds();
  const popWidth = el.popover.offsetWidth || 300;
  const popHeight = el.popover.offsetHeight || 180;

  const origin = imageToScreen({ x: item.px.x, y: item.px.y }, state.transform);
  const targetLeft = item.shape === 'point' ? origin.x - 12 : origin.x;
  const targetTop = item.shape === 'point' ? origin.y - 12 : origin.y;
  const targetWidth = item.shape === 'point' ? 24 : item.px.w * state.transform.scale;
  const targetHeight = item.shape === 'point' ? 24 : item.px.h * state.transform.scale;

  const isNarrowOverlayRailOpen =
    window.innerWidth <= NARROW_BREAKPOINT && !state.railCollapsed;

  const pos = computePopoverPosition({
    anchorRect: {
      left: targetLeft,
      top: targetTop,
      width: targetWidth,
      height: targetHeight,
    },
    popoverSize: { width: popWidth, height: popHeight },
    viewportSize: vp,
    margin: 12,
    gap: 14,
    rightObstruction: isNarrowOverlayRailOpen ? SIDE_RAIL_WIDTH : 0,
  });

  el.popover.style.left = `${pos.x}px`;
  el.popover.style.top = `${pos.y}px`;
}

function syncPopoverHeader(item: DraftAnnotation): void {
  const idx = getItemIndex(item.id);
  el.popoverIndex.textContent = `#${idx}`;
  el.popoverCoords.textContent = formatCoordsLabel(item.shape, item.px);
}

function focusPopoverInput(moveCursorToEnd = true): void {
  requestAnimationFrame(() => {
    el.popoverNote.focus();
    if (moveCursorToEnd) {
      const len = el.popoverNote.value.length;
      el.popoverNote.setSelectionRange(len, len);
    }
  });
}

function openPopover(id: string, shouldFocus = true): void {
  const item = getItemById(id);
  if (!item) return;

  // Clicking the same annotation while already editing preserves the uncommitted draft & original note
  if (state.popoverOpenForId === id && !el.popover.hidden) {
    state.selectedId = id;
    syncPopoverHeader(item);
    renderAll();
    positionPopover();
    if (shouldFocus) {
      focusPopoverInput(false);
    }
    return;
  }

  state.selectedId = id;
  state.popoverOpenForId = id;
  state.editingOriginalNote = item.note;

  syncPopoverHeader(item);
  el.popoverNote.value = item.note;
  el.popover.hidden = false;

  renderAll();
  positionPopover();

  if (shouldFocus) {
    focusPopoverInput(true);
  }
}

function closePopover(commitIfNonEmpty = true): void {
  const openItem = getItemById(state.popoverOpenForId);
  if (openItem) {
    const draft = el.popoverNote.value.trim();
    if (commitIfNonEmpty && draft.length > 0) {
      openItem.note = draft;
      openItem.isNewDraft = false;
    } else if (openItem.isNewDraft) {
      state.items = state.items.filter((it) => it.id !== openItem.id);
      if (state.selectedId === openItem.id) {
        state.selectedId = null;
      }
    }
  }
  state.popoverOpenForId = null;
  el.popover.hidden = true;
  renderAll();
}

function confirmPopover(): void {
  const item = getItemById(state.popoverOpenForId);
  if (!item) return;

  const trimmed = el.popoverNote.value.trim();
  if (!trimmed) {
    el.popoverNote.focus();
    showSnackbar('请填写批注内容后再确认');
    return;
  }

  item.note = trimmed;
  item.isNewDraft = false;
  state.popoverOpenForId = null;
  el.popover.hidden = true;
  renderAll();
}

function cancelPopoverWithEscape(): void {
  const item = getItemById(state.popoverOpenForId);
  if (!item) return;

  if (item.isNewDraft) {
    deleteAnnotation(item.id, false);
    return;
  }

  item.note = state.editingOriginalNote;
  state.popoverOpenForId = null;
  el.popover.hidden = true;
  renderAll();
}

function cloneItems(items: DraftAnnotation[]): DraftAnnotation[] {
  return items.map((it) => ({ ...it, px: { ...it.px } }));
}

function pushUndoSnapshot(label: string): void {
  state.undoStack.push({
    items: cloneItems(state.items),
    selectedId: state.selectedId,
    label,
  });
  if (state.undoStack.length > MAX_UNDO_STACK) {
    state.undoStack.shift();
  }
}

function undoLastAction(): void {
  const entry = state.undoStack.pop();
  if (!entry) {
    showSnackbar('没有可撤销的操作');
    return;
  }

  state.items = cloneItems(entry.items);
  state.selectedId = entry.selectedId;
  state.popoverOpenForId = null;
  el.popover.hidden = true;
  renderAll();
  showSnackbar(`已撤销（恢复至 ${state.items.length} 条批注）`);
}

function deleteAnnotation(id: string, recordUndo = true): void {
  const idx = state.items.findIndex((it) => it.id === id);
  const item = idx >= 0 ? state.items[idx] : undefined;
  const shouldUndo = Boolean(
    recordUndo && item && !(item.isNewDraft && item.note.trim() === ''),
  );

  if (shouldUndo) {
    pushUndoSnapshot(`已删除 #${idx + 1}`);
  }

  state.items = state.items.filter((it) => it.id !== id);
  if (state.selectedId === id) {
    state.selectedId = null;
  }
  if (state.popoverOpenForId === id) {
    state.popoverOpenForId = null;
    el.popover.hidden = true;
  }
  renderAll();

  if (shouldUndo) {
    showSnackbar(`已删除 #${idx + 1}`, { label: '撤销', onClick: undoLastAction });
  }
}

function clearAllAnnotations(): void {
  if (state.items.length === 0) return;
  const count = state.items.length;
  pushUndoSnapshot(`已清空 ${count} 条批注`);
  state.items = [];
  state.selectedId = null;
  state.popoverOpenForId = null;
  el.popover.hidden = true;
  renderAll();
  showSnackbar(`已清空 ${count} 条批注`, { label: '撤销', onClick: undoLastAction });
}

function focusAnnotation(id: string, openEditor = true): void {
  const item = getItemById(id);
  if (!item) return;

  if (state.popoverOpenForId && state.popoverOpenForId !== id) {
    closePopover(true);
  }

  const vp = viewportBounds();
  const centerImg = {
    x: item.px.x + item.px.w / 2,
    y: item.px.y + item.px.h / 2,
  };
  const screenCenter = imageToScreen(centerImg, state.transform);
  const outOfView =
    screenCenter.x < 40 ||
    screenCenter.x > vp.width - 40 ||
    screenCenter.y < 40 ||
    screenCenter.y > vp.height - 40;

  if (outOfView) {
    state.isFitMode = false;
    state.transform = {
      ...state.transform,
      panX: vp.width / 2 - centerImg.x * state.transform.scale,
      panY: vp.height / 2 - centerImg.y * state.transform.scale,
    };
    applyTransform();
  }

  state.selectedId = id;
  if (openEditor) {
    openPopover(id, true);
  } else {
    renderAll();
  }
}

function createAnnotation(shape: 'box' | 'point', px: RectPx): void {
  // Clean up any previous empty new draft before creating another
  const prevOpen = getItemById(state.popoverOpenForId);
  if (prevOpen && prevOpen.isNewDraft && prevOpen.note.trim() === '') {
    state.items = state.items.filter((it) => it.id !== prevOpen.id);
  }

  const item: DraftAnnotation = {
    id: `ann_${state.nextIdSeq++}`,
    shape,
    px,
    note: '',
    isNewDraft: true,
  };
  state.items.push(item);
  openPopover(item.id, true);
}

function handleCanvasPointerDown(e: PointerEvent): void {
  if (!state.hasImage) return;

  // Ignore clicks inside floating popover or hint pill
  const target = e.target as HTMLElement | null;
  if (target?.closest('#annotation-popover')) return;

  // Middle mouse button or Space + left button => pan
  if (e.button === 1 || (e.button === 0 && state.isSpaceDown)) {
    e.preventDefault();
    state.activeDrag = {
      kind: 'pan',
      startClient: { x: e.clientX, y: e.clientY },
      startPanX: state.transform.panX,
      startPanY: state.transform.panY,
    };
    el.canvasViewport.classList.add('is-panning-active');
    el.canvasViewport.setPointerCapture(e.pointerId);
    return;
  }

  if (e.button !== 0) return;

  const vpPt = clientToViewport(e.clientX, e.clientY);
  const imgPt = screenToImage(vpPt, state.transform);

  const handleEl = target?.closest<HTMLElement>('.resize-handle');
  if (handleEl?.dataset.annId && handleEl.dataset.handle) {
    const item = getItemById(handleEl.dataset.annId);
    if (item && item.shape === 'box') {
      e.preventDefault();
      state.selectedId = item.id;
      state.activeDrag = {
        kind: 'resize-box',
        id: item.id,
        handle: handleEl.dataset.handle as ResizeHandle,
        startImg: imgPt,
        initialRect: { ...item.px },
      };
      el.canvasViewport.setPointerCapture(e.pointerId);
      renderOverlay();
      return;
    }
  }

  const boxEl = target?.closest<HTMLElement>('.ann-box');
  if (boxEl?.dataset.annId) {
    const item = getItemById(boxEl.dataset.annId);
    if (item) {
      e.preventDefault();
      if (state.popoverOpenForId && state.popoverOpenForId !== item.id) {
        closePopover(true);
      }
      state.selectedId = item.id;
      state.activeDrag = {
        kind: 'move-box',
        id: item.id,
        startClient: { x: e.clientX, y: e.clientY },
        startImg: imgPt,
        initialRect: { ...item.px },
        moved: false,
      };
      el.canvasViewport.setPointerCapture(e.pointerId);
      renderAll();
      return;
    }
  }

  const pointEl = target?.closest<HTMLElement>('.ann-point');
  if (pointEl?.dataset.annId) {
    const item = getItemById(pointEl.dataset.annId);
    if (item) {
      e.preventDefault();
      if (state.popoverOpenForId && state.popoverOpenForId !== item.id) {
        closePopover(true);
      }
      state.selectedId = item.id;
      state.activeDrag = {
        kind: 'move-point',
        id: item.id,
        startClient: { x: e.clientX, y: e.clientY },
        startImg: imgPt,
        initialRect: { ...item.px },
        moved: false,
      };
      el.canvasViewport.setPointerCapture(e.pointerId);
      renderAll();
      return;
    }
  }

  // Clicked empty canvas area
  if (state.popoverOpenForId) {
    closePopover(true);
  }

  if (state.tool === 'point') {
    if (
      imgPt.x >= 0 &&
      imgPt.y >= 0 &&
      imgPt.x <= state.naturalWidth &&
      imgPt.y <= state.naturalHeight
    ) {
      const clamped = clampPointToImage(imgPt, imageBounds());
      createAnnotation('point', { x: clamped.x, y: clamped.y, w: 0, h: 0 });
    } else {
      state.selectedId = null;
      renderAll();
    }
    return;
  }

  // Box draw start
  e.preventDefault();
  state.activeDrag = {
    kind: 'draw-box',
    startImg: imgPt,
    currentImg: imgPt,
  };
  el.canvasViewport.setPointerCapture(e.pointerId);
}

function handleCanvasPointerMove(e: PointerEvent): void {
  const drag = state.activeDrag;
  if (drag.kind === 'none') return;

  if (drag.kind === 'pan') {
    state.isFitMode = false;
    state.transform = {
      ...state.transform,
      panX: drag.startPanX + (e.clientX - drag.startClient.x),
      panY: drag.startPanY + (e.clientY - drag.startClient.y),
    };
    applyTransform();
    return;
  }

  const vpPt = clientToViewport(e.clientX, e.clientY);
  const imgPt = screenToImage(vpPt, state.transform);

  if (drag.kind === 'draw-box') {
    drag.currentImg = imgPt;
    renderOverlay();
    return;
  }

  if (drag.kind === 'move-box') {
    const item = getItemById(drag.id);
    if (!item) return;
    if (
      Math.hypot(e.clientX - drag.startClient.x, e.clientY - drag.startClient.y) >= 3
    ) {
      drag.moved = true;
    }
    item.px = moveRect(
      drag.initialRect,
      imgPt.x - drag.startImg.x,
      imgPt.y - drag.startImg.y,
      imageBounds(),
    );
    renderOverlay();
    if (state.popoverOpenForId === item.id) {
      syncPopoverHeader(item);
      positionPopover();
    }
    return;
  }

  if (drag.kind === 'move-point') {
    const item = getItemById(drag.id);
    if (!item) return;
    if (
      Math.hypot(e.clientX - drag.startClient.x, e.clientY - drag.startClient.y) >= 3
    ) {
      drag.moved = true;
    }
    const movedPt = movePoint(
      drag.initialRect,
      imgPt.x - drag.startImg.x,
      imgPt.y - drag.startImg.y,
      imageBounds(),
    );
    item.px = { x: movedPt.x, y: movedPt.y, w: 0, h: 0 };
    renderOverlay();
    if (state.popoverOpenForId === item.id) {
      syncPopoverHeader(item);
      positionPopover();
    }
    return;
  }

  if (drag.kind === 'resize-box') {
    const item = getItemById(drag.id);
    if (!item) return;
    item.px = resizeRect(
      drag.initialRect,
      drag.handle,
      imgPt.x - drag.startImg.x,
      imgPt.y - drag.startImg.y,
      imageBounds(),
      MIN_BOX_SIZE,
    );
    renderOverlay();
    if (state.popoverOpenForId === item.id) {
      syncPopoverHeader(item);
      positionPopover();
    }
  }
}

function handleCanvasPointerUp(e: PointerEvent): void {
  const drag = state.activeDrag;
  if (drag.kind === 'none') return;

  state.activeDrag = { kind: 'none' };
  el.canvasViewport.classList.remove('is-panning-active');
  if (el.canvasViewport.hasPointerCapture(e.pointerId)) {
    el.canvasViewport.releasePointerCapture(e.pointerId);
  }

  if (drag.kind === 'draw-box') {
    const vpPt = clientToViewport(e.clientX, e.clientY);
    const endImg = screenToImage(vpPt, state.transform);
    const rect = rectFromDrag(drag.startImg, endImg, imageBounds(), MIN_BOX_SIZE);
    if (rect) {
      createAnnotation('box', rect);
    } else {
      state.selectedId = null;
      renderAll();
    }
    return;
  }

  if (drag.kind === 'move-box' || drag.kind === 'move-point') {
    if (!drag.moved) {
      openPopover(drag.id, true);
    } else {
      renderAll();
    }
    return;
  }

  if (drag.kind === 'resize-box') {
    renderAll();
  }
}

function setPreviewTab(tab: PreviewTab): void {
  state.previewTab = tab;
  const isSummary = tab === 'summary';
  el.tabSummary.classList.toggle('is-active', isSummary);
  el.tabSummary.setAttribute('aria-selected', String(isSummary));
  el.tabMarkdown.classList.toggle('is-active', !isSummary);
  el.tabMarkdown.setAttribute('aria-selected', String(!isSummary));
  el.mdSummaryPanel.hidden = !isSummary;
  el.mdPreviewContent.hidden = isSummary;
}

function renderPreviewSummary(batch: AnnotationBatch | null, isCommitted = true): void {
  if (!batch) {
    el.mdSummaryPanel.replaceChildren();
    return;
  }

  const fragment = document.createDocumentFragment();
  const encodedBatchId = encodeURIComponent(batch.id);

  // Zero-burn original image verification card
  const origCard = document.createElement('div');
  origCard.className = 'summary-original-card';

  const origHead = document.createElement('div');
  origHead.className = 'summary-original-head';

  const zeroBurnTag = document.createElement('span');
  zeroBurnTag.className = 'summary-zero-burn-tag';
  zeroBurnTag.textContent = isCommitted
    ? '原图对照 · 100% 干净无涂鸦'
    : '实时预览 · 提交后保存无涂鸦原图与切片';

  const imgCtx = batch.context as ImageContext;
  const dimsLabel = document.createElement('span');
  dimsLabel.className = 'summary-item-coords';
  dimsLabel.textContent = `${imgCtx.width}×${imgCtx.height}`;

  origHead.append(zeroBurnTag, dimsLabel);

  if (isCommitted) {
    const origImg = document.createElement('img');
    origImg.className = 'summary-original-thumb';
    origImg.src = `/api/batches/${encodedBatchId}/assets/original.png`;
    origImg.alt = '无标注原图预览';
    origImg.loading = 'lazy';
    origImg.addEventListener('error', () => {
      origImg.hidden = true;
    });
    origCard.append(origHead, origImg);
  } else {
    origCard.append(origHead);
  }
  fragment.appendChild(origCard);

  const list = document.createElement('div');
  list.className = 'summary-item-list';

  batch.items.forEach((item, idx) => {
    const itemIndex = item.index || idx + 1;
    const card = document.createElement('div');
    card.className = 'summary-item-card';

    const main = document.createElement('div');
    main.className = 'summary-item-main';

    const head = document.createElement('div');
    head.className = 'summary-item-head';

    const indexBadge = document.createElement('span');
    indexBadge.className = 'rail-item-index';
    indexBadge.textContent = `#${itemIndex}`;

    const target = item.target as ImageTarget;
    const kindBadge = document.createElement('span');
    kindBadge.className = 'summary-item-kind';
    kindBadge.textContent = target.shape === 'box' ? '框选区域' : '精准坐标点';

    const coords = document.createElement('span');
    coords.className = 'summary-item-coords';
    coords.textContent = formatCoordsLabel(target.shape, target.px);

    head.append(indexBadge, kindBadge, coords);

    const noteEl = document.createElement('p');
    noteEl.className = 'summary-item-note';
    noteEl.textContent = item.note;

    main.append(head, noteEl);
    card.appendChild(main);

    if (isCommitted && target.shape === 'box') {
      const cropImg = document.createElement('img');
      cropImg.className = 'summary-crop-thumb';
      cropImg.src = `/api/batches/${encodedBatchId}/assets/crops/item-${itemIndex}.png`;
      cropImg.alt = `批注 #${itemIndex} 局部裁图`;
      cropImg.loading = 'lazy';
      cropImg.addEventListener('error', () => {
        cropImg.hidden = true;
      });
      card.appendChild(cropImg);
    }

    list.appendChild(card);
  });

  fragment.appendChild(list);
  el.mdSummaryPanel.replaceChildren(fragment);
}

function cancelQuickClose(): void {
  if (quickCloseTimer !== undefined) {
    window.clearTimeout(quickCloseTimer);
    quickCloseTimer = undefined;
  }
}

function buildLiveAnnotatorPreview(): { batch: AnnotationBatch; markdown: string } | null {
  const ready = state.items.filter((it) => it.note.trim().length > 0);
  if (ready.length === 0 || !state.hasImage) return null;
  const now = new Date().toISOString();
  const batch: AnnotationBatch = {
    id: '待提交预览',
    version: 1,
    mode: 'image',
    status: 'open',
    createdAt: now,
    updatedAt: now,
    context: {
      source: state.source,
      sourceLabel: state.sourceLabel,
      width: state.naturalWidth,
      height: state.naturalHeight,
      originalImagePath: '（提交后自动保存无涂鸦原图 ~/.point2ai/assets/.../original.png）',
    },
    items: ready.map((item, idx) => ({
      id: item.id,
      index: idx + 1,
      note: item.note.trim(),
      target: {
        kind: 'image',
        shape: item.shape,
        px: item.px,
        norm: normalizeRect(item.px, state.naturalWidth, state.naturalHeight),
        cropPath:
          item.shape === 'box'
            ? `（提交后自动生成无字局部切片 crops/item-${idx + 1}.png）`
            : undefined,
      },
      createdAt: now,
    })),
    summary: `${ready.length} annotation(s)`,
  };
  return { batch, markdown: formatBatchMarkdown(batch) };
}

function openMarkdownDialog(): void {
  cancelQuickClose();
  if (state.lastBatch && state.lastMarkdown) {
    const count = state.lastBatch.items.length;
    el.mdDialogMeta.textContent = `共 ${count} 条批注 · 仅保存坐标与文字，原图未做任何涂鸦`;
    el.mdPreviewContent.textContent = state.lastMarkdown;
    renderPreviewSummary(state.lastBatch, true);
    setPreviewTab('summary');
    el.mdDialogBackdrop.hidden = false;
    return;
  }

  const live = buildLiveAnnotatorPreview();
  if (!live) {
    showSnackbar('请先完成至少一条批注再预览');
    return;
  }
  state.lastMarkdown = live.markdown;
  el.mdDialogMeta.textContent = `实时预览 (${live.batch.items.length} 条) · 可先复制提示词，提交后将保存干净原图与切片`;
  el.mdPreviewContent.textContent = live.markdown;
  renderPreviewSummary(live.batch, false);
  setPreviewTab('markdown');
  el.mdDialogBackdrop.hidden = false;
}

function closeMarkdownDialog(): void {
  el.mdDialogBackdrop.hidden = true;
}

async function submitBatch(): Promise<void> {
  if (!state.hasImage || state.isSubmitting) return;

  // Auto-save open popover text if non-empty
  const openItem = getItemById(state.popoverOpenForId);
  if (openItem) {
    const draftNote = el.popoverNote.value.trim();
    if (draftNote) {
      openItem.note = draftNote;
      openItem.isNewDraft = false;
    }
  }

  if (state.items.length === 0) {
    showSnackbar('请至少添加一个框选或点选批注');
    return;
  }

  const missingIdx = state.items.findIndex((it) => it.note.trim().length === 0);
  if (missingIdx !== -1) {
    const missingItem = state.items[missingIdx]!;
    openPopover(missingItem.id, true);
    showSnackbar(`请先为 #${missingIdx + 1} 填写批注内容`);
    return;
  }

  const payload: SubmitImageBatchRequest = {
    mode: 'image',
    context: {
      source: state.source,
      sourceLabel: state.sourceLabel,
      width: state.naturalWidth,
      height: state.naturalHeight,
      dpr: window.devicePixelRatio || 1,
    },
    items: state.items.map((item) => ({
      note: item.note.trim(),
      target: {
        kind: 'image',
        shape: item.shape,
        px: item.px,
        norm: normalizeRect(item.px, state.naturalWidth, state.naturalHeight),
      },
    })),
    originalImageBase64: state.originalImageBase64,
  };

  state.isSubmitting = true;
  state.popoverOpenForId = null;
  el.popover.hidden = true;
  updateSubmitState();

  try {
    const res = await fetch('/api/batches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = (await res.json()) as Partial<SubmitBatchResponse> & { error?: string };
    if (!res.ok || !data.ok || !data.markdown || !data.batch) {
      throw new Error(data.error || `提交失败 (HTTP ${res.status})`);
    }

    state.lastMarkdown = data.markdown;
    state.lastBatchId = data.batch.id;
    state.lastBatch = data.batch;
    el.btnToggleMd.hidden = false;

    const browserCopied = await copyTextSafe(data.markdown);
    const copied = browserCopied || Boolean(data.clipboardCopied);
    const count = data.batch.items.length;

    if (IS_QUICK_APP_WINDOW) {
      cancelQuickClose();
      quickCloseTimer = window.setTimeout(() => {
        quickCloseTimer = undefined;
        window.close();
      }, 1600);
      showSnackbar(
        copied
          ? `已提交 ${count} 条批注并写入剪贴板，即将自动关闭`
          : `已提交 ${count} 条批注，即将自动关闭`,
        {
          label: '留在此页',
          onClick: () => {
            cancelQuickClose();
            showSnackbar('已保留窗口，可点击右上角「核对」查看原图与切片', {
              label: '核对批注',
              onClick: openMarkdownDialog,
            });
          },
        },
      );
    } else {
      showSnackbar(
        copied
          ? `已提交 ${count} 条批注并写入剪贴板`
          : `已提交 ${count} 条批注（可点击核对或复制）`,
        { label: '核对批注', onClick: openMarkdownDialog },
      );
    }
    await checkHubHealth();
  } catch (err) {
    showSnackbar(err instanceof Error ? err.message : '提交批注失败，请检查本地服务是否运行');
  } finally {
    state.isSubmitting = false;
    renderAll();
  }
}

async function readClipboardImageManually(): Promise<void> {
  if (!navigator.clipboard?.read) {
    showSnackbar(`当前浏览器不支持按钮读取剪贴板，请直接按 ${PASTE_SHORTCUT} 粘贴`);
    return;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const clipItem of items) {
      const imageType = clipItem.types.find((t) => t.startsWith('image/'));
      if (imageType) {
        const blob = await clipItem.getType(imageType);
        await loadImageBlob(blob, 'paste', 'Clipboard Screenshot');
        return;
      }
    }
    showSnackbar('剪贴板中未检测到图片');
  } catch {
    showSnackbar(`请直接按 ${PASTE_SHORTCUT} 粘贴剪贴板截图`);
  }
}

function wireEvents(): void {
  // Tool segmented buttons
  for (const btn of el.segBtns) {
    btn.addEventListener('click', () => {
      if (!state.hasImage) return;
      const tool = btn.dataset.tool as ToolMode | undefined;
      if (tool === 'box' || tool === 'point') setTool(tool);
    });
  }

  // Zoom controls
  el.zoomOut.addEventListener('click', () => zoomByStep(1 / 1.25));
  el.zoomIn.addEventListener('click', () => zoomByStep(1.25));
  el.zoomFit.addEventListener('click', () => fitToViewport());
  el.zoomReset.addEventListener('click', () => zoomToActualSize());

  // Top bar right actions
  el.btnToggleRail.addEventListener('click', () => {
    state.railCollapsed = !state.railCollapsed;
    if (window.innerWidth <= NARROW_BREAKPOINT) {
      state.userOpenedRailInNarrow = !state.railCollapsed;
    }
    applyRailDomState();
    if (state.isFitMode && state.hasImage) {
      window.setTimeout(() => fitToViewport(), 190);
    } else if (state.hasImage) {
      positionPopover();
    }
  });

  el.btnReplaceImage.addEventListener('click', () => el.fileInput.click());
  el.btnBrowseEmpty.addEventListener('click', () => el.fileInput.click());
  el.btnPasteEmpty.addEventListener('click', () => void readClipboardImageManually());
  el.btnSubmit.addEventListener('click', () => void submitBatch());
  el.btnToggleMd.addEventListener('click', () => openMarkdownDialog());
  el.snackbarAction.addEventListener('click', () => {
    snackbarActionHandler?.();
  });

  el.btnClearAll.addEventListener('click', () => {
    clearAllAnnotations();
  });

  // File input
  el.fileInput.addEventListener('change', () => {
    const file = el.fileInput.files?.[0];
    if (file) {
      void loadImageBlob(file, 'file', file.name);
    }
    el.fileInput.value = '';
  });

  // Global paste (Cmd+V / Ctrl+V)
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const clipItem of Array.from(items)) {
      if (clipItem.type.startsWith('image/')) {
        const file = clipItem.getAsFile();
        if (file) {
          e.preventDefault();
          void loadImageBlob(file, 'paste', file.name || 'Clipboard Screenshot');
          return;
        }
      }
    }
  });

  // Drag & drop on stage
  el.canvasStage.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    dragEnterDepth += 1;
    el.dropOverlay.hidden = false;
  });

  el.canvasStage.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });

  el.canvasStage.addEventListener('dragleave', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    dragEnterDepth = Math.max(0, dragEnterDepth - 1);
    if (dragEnterDepth === 0) {
      el.dropOverlay.hidden = true;
    }
  });

  el.canvasStage.addEventListener('drop', (e) => {
    e.preventDefault();
    dragEnterDepth = 0;
    el.dropOverlay.hidden = true;
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const imageFile = Array.from(files).find((f) => f.type.startsWith('image/'));
    if (!imageFile) {
      showSnackbar('请拖入图片文件 (PNG / JPEG / WebP)');
      return;
    }
    void loadImageBlob(imageFile, 'file', imageFile.name);
  });

  // Canvas pointer & wheel interactions
  el.canvasViewport.addEventListener('pointerdown', handleCanvasPointerDown);
  el.canvasViewport.addEventListener('pointermove', handleCanvasPointerMove);
  el.canvasViewport.addEventListener('pointerup', handleCanvasPointerUp);
  el.canvasViewport.addEventListener('pointercancel', handleCanvasPointerUp);
  el.canvasViewport.addEventListener('auxclick', (e) => {
    if (e.button === 1) e.preventDefault();
  });

  el.canvasViewport.addEventListener(
    'wheel',
    (e) => {
      if (!state.hasImage) return;
      e.preventDefault();
      const pivot = clientToViewport(e.clientX, e.clientY);
      const intensity = e.ctrlKey ? 0.012 : 0.0025;
      const factor = Math.exp(-e.deltaY * intensity);
      zoomByStep(factor, pivot);
    },
    { passive: false },
  );

  // Popover events (draft stays isolated in #popover-note until confirm or click-away)
  el.popoverNote.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void submitBatch();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      confirmPopover();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelPopoverWithEscape();
    }
  });

  el.popoverConfirm.addEventListener('click', () => confirmPopover());
  el.popoverDelete.addEventListener('click', () => {
    if (state.popoverOpenForId) {
      deleteAnnotation(state.popoverOpenForId);
    }
  });

  // Markdown preview dialog & tabs
  el.tabSummary.addEventListener('click', () => setPreviewTab('summary'));
  el.tabMarkdown.addEventListener('click', () => setPreviewTab('markdown'));
  el.mdDialogClose.addEventListener('click', () => closeMarkdownDialog());
  el.mdDialogCloseBtn.addEventListener('click', () => closeMarkdownDialog());
  el.mdDialogBackdrop.addEventListener('click', (e) => {
    if (e.target === el.mdDialogBackdrop) closeMarkdownDialog();
  });
  el.mdDialogCopy.addEventListener('click', async () => {
    const ok = await copyTextSafe(state.lastMarkdown);
    showSnackbar(ok ? '已复制 Markdown 到剪贴板' : '复制失败，请手动选中文本复制');
  });

  // Global keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === 'TEXTAREA' || activeTag === 'INPUT';

    if (e.key === 'Escape') {
      if (!el.mdDialogBackdrop.hidden) {
        e.preventDefault();
        closeMarkdownDialog();
        return;
      }
      if (state.popoverOpenForId) {
        e.preventDefault();
        cancelPopoverWithEscape();
        return;
      }
    }

    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isTyping) {
      e.preventDefault();
      void submitBatch();
      return;
    }

    if (isTyping || !state.hasImage) return;

    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undoLastAction();
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (!state.isSpaceDown) {
        state.isSpaceDown = true;
        el.canvasViewport.classList.add('is-panning');
      }
      return;
    }

    if (e.key === 'b' || e.key === 'B') {
      setTool('box');
      return;
    }
    if (e.key === 'p' || e.key === 'P') {
      setTool('point');
      return;
    }
    if (e.key === '0') {
      fitToViewport();
      return;
    }
    if (e.key === '1') {
      zoomToActualSize();
      return;
    }
    if (e.key === '=' || e.key === '+') {
      zoomByStep(1.25);
      return;
    }
    if (e.key === '-') {
      zoomByStep(1 / 1.25);
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && state.selectedId) {
      e.preventDefault();
      deleteAnnotation(state.selectedId);
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && state.isSpaceDown) {
      state.isSpaceDown = false;
      el.canvasViewport.classList.remove('is-panning');
    }
  });

  window.addEventListener('blur', () => {
    if (state.isSpaceDown) {
      state.isSpaceDown = false;
      el.canvasViewport.classList.remove('is-panning');
    }
  });

  window.addEventListener('resize', () => {
    syncRailForViewport('resize');
    if (state.hasImage) {
      if (state.isFitMode) {
        fitToViewport();
      } else {
        positionPopover();
      }
    }
  });

  const resizeObserver = new ResizeObserver(() => {
    if (state.hasImage && state.isFitMode) {
      fitToViewport();
    } else if (state.hasImage) {
      positionPopover();
    }
  });
  resizeObserver.observe(el.canvasViewport);
}

function applyShortcutLabels(): void {
  el.emptyPasteKbd.textContent = PASTE_SHORTCUT;
  el.canvasHints.textContent = `Space+拖拽 平移 · 滚轮缩放 · B 框选 · P 点选 · ${SUBMIT_SHORTCUT} 提交 · ${UNDO_SHORTCUT} 撤销`;
}

function boot(): void {
  applyShortcutLabels();
  syncRailForViewport('boot');
  wireEvents();
  renderAll();
  void checkHubHealth();
  void loadStagedImageFromQuery();
}

boot();
