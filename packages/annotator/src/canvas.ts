import {
  arrowFromDrag,
  clampPointToImage,
  computePopoverPosition,
  describeDisplacement,
  fitImageToViewport,
  formatBatchMarkdown,
  imageToScreen,
  isMacPlatform,
  moveArrow,
  moveArrowEndpoint,
  movePoint,
  moveRect,
  normalizeRect,
  rectFromArrow,
  rectFromDrag,
  resizeRect,
  screenToImage,
  toDraftBatch,
  zoomAroundPoint,
  type ArrowPx,
  type ImageShape,
  type ImageSourceKind,
  type Locale,
  type Point2D,
  type RectPx,
  type ResizeHandle,
  type SubmitImageBatchRequest,
  type ViewportTransform,
} from '@point2ai/protocol';

import { tr, uiLocale } from './i18n.ts';
import {
  renderAnnotatedImageFromUrl,
  type AnnotatedImageResult,
  type ImageDeliveryMode,
} from './annotated-image.ts';

export { tr, uiLocale } from './i18n.ts';
export {
  renderAnnotatedImageFromUrl,
  type AnnotatedImageResult,
  type ImageDeliveryMode,
} from './annotated-image.ts';

export interface ImageAnnotationDraft {
  id: string;
  shape: ImageShape;
  px: RectPx;
  arrow?: ArrowPx;
  note: string;
}

export interface ImageAnnotatorSubmitContext {
  deliveryMode: ImageDeliveryMode;
  annotatedImage?: AnnotatedImageResult;
}

export interface ImageAnnotatorAction {
  id: string;
  label: string;
  previewLabel?: string;
  variant: 'tonal' | 'primary';
  isPrimarySubmit?: boolean;
  showItemCount?: boolean;
  onSubmit: (
    payload: SubmitImageBatchRequest,
    markdownPreview: string,
    context: ImageAnnotatorSubmitContext,
  ) => Promise<{ close?: boolean; message?: string } | void>;
}

export interface ImageAnnotatorOptions {
  container?: HTMLElement;
  embedded?: boolean;
  src: string;
  alt: string;
  source?: ImageSourceKind;
  originalPngBase64?: string;
  initialTool?: ImageShape;
  initialItems?: readonly ImageAnnotationDraft[];
  naturalSizeHint?: { width: number; height: number };
  enableDeliveryModeSwitch?: boolean;
  initialDeliveryMode?: ImageDeliveryMode;
  leftAction?: { label: string; title?: string; onClick: () => void };
  secondaryLeftAction?: { label: string; title?: string; onClick: () => void };
  actions: readonly ImageAnnotatorAction[];
  onDraftChange?: (items: ImageAnnotationDraft[]) => void;
  onClosed?: () => void;
}

export interface ImageAnnotatorHandle {
  destroy: () => void;
  showSnackbar: (message: string) => void;
  getItems: () => ImageAnnotationDraft[];
}

interface LocalItem extends ImageAnnotationDraft {
  isNewDraft: boolean;
}

type ActiveDrag =
  | { kind: 'none' }
  | { kind: 'pan'; startClient: Point2D; startPanX: number; startPanY: number }
  | { kind: 'draw-box'; startImg: Point2D; currentImg: Point2D }
  | { kind: 'draw-arrow'; startImg: Point2D; currentImg: Point2D }
  | { kind: 'move-box'; id: string; startClient: Point2D; startImg: Point2D; initialRect: RectPx; moved: boolean }
  | { kind: 'move-point'; id: string; startClient: Point2D; startImg: Point2D; initialRect: RectPx; moved: boolean }
  | { kind: 'move-arrow'; id: string; startClient: Point2D; startImg: Point2D; initialArrow: ArrowPx; moved: boolean }
  | { kind: 'resize-box'; id: string; handle: ResizeHandle; startImg: Point2D; initialRect: RectPx }
  | { kind: 'resize-arrow'; id: string; endpoint: 'from' | 'to'; initialArrow: ArrowPx };

const MIN_BOX_SIZE = 4;
const MIN_ARROW_LENGTH = 8;
const SVG_NS = 'http://www.w3.org/2000/svg';
const MIN_SCALE = 0.1;
const MAX_SCALE = 8;
const MAX_UNDO = 30;

const IS_MAC = isMacPlatform(
  typeof navigator !== 'undefined' ? navigator.platform : '',
  typeof navigator !== 'undefined' ? navigator.userAgent : '',
);
const SUBMIT_SHORTCUT = IS_MAC ? '⌘↵' : 'Ctrl+Enter';

function createItemId(): string {
  return `lb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function cloneArrow(arrow?: ArrowPx): ArrowPx | undefined {
  if (!arrow) return undefined;
  return {
    from: { x: arrow.from.x, y: arrow.from.y },
    to: { x: arrow.to.x, y: arrow.to.y },
  };
}

function resolveArrow(px: RectPx, arrow?: ArrowPx): ArrowPx {
  return (
    arrow ?? {
      from: { x: px.x, y: px.y },
      to: { x: px.x + px.w, y: px.y + px.h },
    }
  );
}

function formatCoords(shape: ImageShape, px: RectPx, arrow?: ArrowPx): string {
  if (shape === 'arrow') {
    const a = resolveArrow(px, arrow);
    const dx = Math.round(a.to.x - a.from.x);
    const dy = Math.round(a.to.y - a.from.y);
    const sx = dx > 0 ? `+${dx}` : String(dx);
    const sy = dy > 0 ? `+${dy}` : String(dy);
    return `(${a.from.x},${a.from.y})→(${a.to.x},${a.to.y}) Δ(${sx},${sy})`;
  }
  return shape === 'point' ? `px(${px.x}, ${px.y})` : `px(${px.x}, ${px.y}, ${px.w}, ${px.h})`;
}

/**
 * Copy text to clipboard with textarea execCommand fallback for Electron / non-HTTPS localhost contexts.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function buildLiveImagePreviewMarkdown(
  meta: {
    source?: ImageSourceKind;
    sourceLabel?: string;
    width: number;
    height: number;
    locale?: Locale;
  },
  items: readonly ImageAnnotationDraft[],
): string {
  const validItems = items.filter((it) => it.shape === 'arrow' || it.note.trim().length > 0);
  if (validItems.length === 0) {
    return '';
  }

  const batch = toDraftBatch({
    mode: 'image',
    locale: meta.locale ?? uiLocale,
    context: {
      source: meta.source ?? 'file',
      sourceLabel: meta.sourceLabel || 'image.png',
      width: meta.width,
      height: meta.height,
    },
    items: validItems,
  });

  return formatBatchMarkdown(batch, { textOnly: true });
}

export async function extractCleanPngBase64(
  img: HTMLImageElement,
  src: string,
  fallbackPngBase64?: string,
): Promise<{ base64: string; width: number; height: number }> {
  const width = img.naturalWidth || img.width || 1;
  const height = img.naturalHeight || img.height || 1;

  if (fallbackPngBase64) {
    const clean = fallbackPngBase64.startsWith('data:image/png;base64,')
      ? fallbackPngBase64.slice('data:image/png;base64,'.length)
      : fallbackPngBase64;
    return { base64: clean, width, height };
  }

  if (src.startsWith('data:image/png;base64,')) {
    return {
      base64: src.slice('data:image/png;base64,'.length),
      width,
      height,
    };
  }

  const canvasToBase64 = (source: CanvasImageSource, w: number, h: number): string => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(tr('无法创建画布上下文', 'Could not create a canvas context'));
    ctx.drawImage(source, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.slice('data:image/png;base64,'.length);
  };

  try {
    return { base64: canvasToBase64(img, width, height), width, height };
  } catch {
    const res = await fetch(src);
    if (!res.ok) throw new Error(tr(`读取图片失败 (HTTP ${res.status})`, `Could not read the image (HTTP ${res.status})`));
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    try {
      return {
        base64: canvasToBase64(bitmap, bitmap.width, bitmap.height),
        width: bitmap.width,
        height: bitmap.height,
      };
    } finally {
      bitmap.close();
    }
  }
}

class ImageAnnotatorSession implements ImageAnnotatorHandle {
  private readonly options: ImageAnnotatorOptions;
  private readonly root: HTMLDivElement;
  private readonly viewport: HTMLDivElement;
  private readonly stageTransform: HTMLDivElement;
  private readonly overlayLayer: HTMLDivElement;
  private readonly imgEl: HTMLImageElement;
  private readonly popover: HTMLDivElement;
  private readonly popoverIndex: HTMLSpanElement;
  private readonly popoverCoords: HTMLSpanElement;
  private readonly popoverTextarea: HTMLTextAreaElement;
  private readonly metaBadge: HTMLSpanElement;
  private readonly zoomBadge: HTMLButtonElement;
  private readonly listToggleBtn: HTMLButtonElement;
  private readonly listDropdown: HTMLDivElement;
  private readonly btnUndo: HTMLButtonElement;
  private readonly btnPreview: HTMLButtonElement;
  private readonly btnCopy: HTMLButtonElement;
  private readonly deliveryImageBtn?: HTMLButtonElement;
  private readonly deliveryTextBtn?: HTMLButtonElement;
  private readonly actionButtons: Array<{ action: ImageAnnotatorAction; btn: HTMLButtonElement }> = [];
  private readonly boxBtn: HTMLButtonElement;
  private readonly arrowBtn: HTMLButtonElement;
  private readonly pointBtn: HTMLButtonElement;
  private readonly hintsEl: HTMLDivElement;
  private readonly snackbar: HTMLDivElement;
  private readonly previewBackdrop: HTMLDivElement;
  private readonly previewCode: HTMLPreElement;
  private readonly previewSummaryList: HTMLDivElement;
  private readonly previewTabPrompt: HTMLButtonElement;
  private readonly previewTabSummary: HTMLButtonElement;

  private naturalWidth: number;
  private naturalHeight: number;
  private transform: ViewportTransform = { panX: 0, panY: 0, scale: 1 };
  private tool: ImageShape;
  private deliveryMode: ImageDeliveryMode;
  private items: LocalItem[] = [];
  private undoStack: LocalItem[][] = [];
  private selectedId: string | null = null;
  private popoverOpenForId: string | null = null;
  private suppressNextClick = false;
  private listOpen = false;
  private editingOriginalNote = '';
  private activeDrag: ActiveDrag = { kind: 'none' };
  private spacePressed = false;
  private isSubmitting = false;
  private snackbarTimer: number | undefined;
  private disposed = false;

  constructor(options: ImageAnnotatorOptions) {
    this.options = options;
    this.naturalWidth = options.naturalSizeHint?.width || 800;
    this.naturalHeight = options.naturalSizeHint?.height || 600;
    this.tool = options.initialTool ?? 'box';
    this.deliveryMode = options.initialDeliveryMode ?? 'structured-text';

    if (options.initialItems && options.initialItems.length > 0) {
      this.items = options.initialItems.map((it) => {
        const arrow = cloneArrow(it.arrow);
        return {
          id: it.id || createItemId(),
          shape: it.shape,
          px: arrow && it.shape === 'arrow' ? rectFromArrow(arrow) : { ...it.px },
          ...(arrow ? { arrow } : {}),
          note: it.note,
          isNewDraft: false,
        };
      });
    }

    this.root = document.createElement('div');
    this.root.className = `p2a-lb-root p2a-dsh-theme${options.embedded ? ' is-embedded' : ''}`;
    this.root.setAttribute('data-p2a-lightbox-root', '1');
    if (!options.embedded) {
      this.root.setAttribute('role', 'dialog');
      this.root.setAttribute('aria-modal', 'true');
      this.root.setAttribute('aria-label', tr('point2ai 图片原地批注', 'point2ai image annotator'));
    }

    // Floating Google M3 Pill Islands Bar
    const topDock = document.createElement('header');
    topDock.className = 'p2a-lb-pill-dock';

    // Left island: optional nav/replace actions + image meta + zero-burn chip
    const leftIsland = document.createElement('div');
    leftIsland.className = 'p2a-lb-island';

    if (options.leftAction) {
      const leftBtn = document.createElement('button');
      leftBtn.type = 'button';
      leftBtn.className = 'p2a-dsh-btn';
      leftBtn.textContent = options.leftAction.label;
      if (options.leftAction.title) leftBtn.title = options.leftAction.title;
      leftBtn.addEventListener('click', () => options.leftAction?.onClick());
      leftIsland.appendChild(leftBtn);
    }

    if (options.secondaryLeftAction) {
      const secBtn = document.createElement('button');
      secBtn.type = 'button';
      secBtn.className = 'p2a-dsh-btn';
      secBtn.textContent = options.secondaryLeftAction.label;
      if (options.secondaryLeftAction.title) secBtn.title = options.secondaryLeftAction.title;
      secBtn.addEventListener('click', () => options.secondaryLeftAction?.onClick());
      leftIsland.appendChild(secBtn);
    }

    this.metaBadge = document.createElement('span');
    this.metaBadge.className = 'p2a-lb-pill';
    this.metaBadge.textContent = `${this.naturalWidth}×${this.naturalHeight}`;

    const cleanBadge = document.createElement('span');
    cleanBadge.className = 'p2a-lb-pill is-clean';
    cleanBadge.textContent = tr('原图零涂鸦', 'Original untouched');

    leftIsland.append(this.metaBadge, cleanBadge);

    // Center island: Box/Point + Zoom + Collapsed Item List Chip + Undo
    const centerIsland = document.createElement('div');
    centerIsland.className = 'p2a-lb-island';

    const seg = document.createElement('div');
    seg.className = 'p2a-lb-seg';
    this.boxBtn = document.createElement('button');
    this.boxBtn.type = 'button';
    this.boxBtn.className = `p2a-lb-seg-btn${this.tool === 'box' ? ' is-active' : ''}`;
    this.boxBtn.textContent = tr('框选', 'Area');
    this.boxBtn.title = tr('框选区域 (B)', 'Drag over an area (B)');
    this.boxBtn.addEventListener('click', () => this.setTool('box'));

    this.arrowBtn = document.createElement('button');
    this.arrowBtn.type = 'button';
    this.arrowBtn.className = `p2a-lb-seg-btn${this.tool === 'arrow' ? ' is-active' : ''}`;
    this.arrowBtn.textContent = tr('箭头', 'Arrow');
    this.arrowBtn.title = tr('拖拽画箭头调整元素位置 (A)', 'Drag an arrow to move an element (A)');
    this.arrowBtn.addEventListener('click', () => this.setTool('arrow'));

    this.pointBtn = document.createElement('button');
    this.pointBtn.type = 'button';
    this.pointBtn.className = `p2a-lb-seg-btn${this.tool === 'point' ? ' is-active' : ''}`;
    this.pointBtn.textContent = tr('点选', 'Point');
    this.pointBtn.title = tr('点选坐标 (P)', 'Click a position (P)');
    this.pointBtn.addEventListener('click', () => this.setTool('point'));
    seg.append(this.boxBtn, this.arrowBtn, this.pointBtn);

    const zoomOut = document.createElement('button');
    zoomOut.type = 'button';
    zoomOut.className = 'p2a-dsh-btn p2a-lb-icon-btn';
    zoomOut.textContent = '−';
    zoomOut.title = tr('缩小', 'Zoom out');
    zoomOut.addEventListener('click', () => this.zoomBy(0.8));

    this.zoomBadge = document.createElement('button');
    this.zoomBadge.type = 'button';
    this.zoomBadge.className = 'p2a-dsh-btn';
    this.zoomBadge.textContent = '100%';
    this.zoomBadge.title = tr('点击适应窗口', 'Fit to window');
    this.zoomBadge.addEventListener('click', () => this.fitToViewport());

    const zoomIn = document.createElement('button');
    zoomIn.type = 'button';
    zoomIn.className = 'p2a-dsh-btn p2a-lb-icon-btn';
    zoomIn.textContent = '+';
    zoomIn.title = tr('放大', 'Zoom in');
    zoomIn.addEventListener('click', () => this.zoomBy(1.25));

    const listAnchor = document.createElement('div');
    listAnchor.className = 'p2a-lb-list-anchor';
    this.listToggleBtn = document.createElement('button');
    this.listToggleBtn.type = 'button';
    this.listToggleBtn.className = 'p2a-dsh-btn';
    this.listToggleBtn.setAttribute('aria-expanded', 'false');
    this.listToggleBtn.textContent = tr('已标 0 条 ▾', '0 marked ▾');
    this.listToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleListDropdown();
    });

    this.listDropdown = document.createElement('div');
    this.listDropdown.className = 'p2a-lb-list-dropdown';
    this.listDropdown.hidden = true;
    this.listDropdown.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.listDropdown.addEventListener('mousedown', (e) => e.stopPropagation());
    listAnchor.append(this.listToggleBtn, this.listDropdown);

    this.btnUndo = document.createElement('button');
    this.btnUndo.type = 'button';
    this.btnUndo.className = 'p2a-dsh-btn';
    this.btnUndo.textContent = tr('撤销', 'Undo');
    this.btnUndo.disabled = true;
    this.btnUndo.addEventListener('click', () => this.undo());

    centerIsland.append(seg, zoomOut, this.zoomBadge, zoomIn, listAnchor, this.btnUndo);

    // Right island: Delivery Mode + Preview Prompt + Copy + Host Actions
    const rightIsland = document.createElement('div');
    rightIsland.className = 'p2a-lb-island';

    if (options.enableDeliveryModeSwitch) {
      const deliverySeg = document.createElement('div');
      deliverySeg.className = 'p2a-lb-seg';

      const imgBtn = document.createElement('button');
      imgBtn.type = 'button';
      imgBtn.className = `p2a-lb-seg-btn${this.deliveryMode === 'annotated-image' ? ' is-active' : ''}`;
      imgBtn.textContent = tr('标注文图', 'Marked image');
      imgBtn.addEventListener('click', () => this.setDeliveryMode('annotated-image'));

      const textBtn = document.createElement('button');
      textBtn.type = 'button';
      textBtn.className = `p2a-lb-seg-btn${this.deliveryMode === 'structured-text' ? ' is-active' : ''}`;
      textBtn.textContent = tr('文本提示词', 'Text prompt');
      textBtn.addEventListener('click', () => this.setDeliveryMode('structured-text'));

      deliverySeg.append(imgBtn, textBtn);
      rightIsland.appendChild(deliverySeg);
      this.deliveryImageBtn = imgBtn;
      this.deliveryTextBtn = textBtn;
    }

    this.btnPreview = document.createElement('button');
    this.btnPreview.type = 'button';
    this.btnPreview.className = 'p2a-dsh-btn p2a-dsh-btn-tonal';
    this.btnPreview.textContent = tr('预览提示词', 'Preview');
    this.btnPreview.disabled = true;
    this.btnPreview.addEventListener('click', () => this.openPreviewDialog());

    this.btnCopy = document.createElement('button');
    this.btnCopy.type = 'button';
    this.btnCopy.className = 'p2a-dsh-btn';
    this.btnCopy.textContent = tr('复制', 'Copy');
    this.btnCopy.title = tr('直接复制当前提示词到剪贴板', 'Copy the prompt to the clipboard');
    this.btnCopy.disabled = true;
    this.btnCopy.addEventListener('click', () => void this.copyLivePrompt());

    rightIsland.append(this.btnPreview, this.btnCopy);
    for (const action of options.actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        action.variant === 'primary' ? 'p2a-dsh-btn p2a-dsh-btn-primary' : 'p2a-dsh-btn p2a-dsh-btn-tonal';
      btn.textContent = action.label;
      btn.disabled = true;
      btn.addEventListener('click', () => void this.runAction(action));
      rightIsland.appendChild(btn);
      this.actionButtons.push({ action, btn });
    }

    topDock.append(leftIsland, centerIsland, rightIsland);

    // Canvas viewport
    this.viewport = document.createElement('div');
    this.viewport.className = 'p2a-lb-viewport';
    this.viewport.dataset.tool = this.tool;

    this.stageTransform = document.createElement('div');
    this.stageTransform.className = 'p2a-lb-transform';

    this.imgEl = document.createElement('img');
    this.imgEl.className = 'p2a-lb-image';
    this.imgEl.src = options.src;
    this.imgEl.alt = options.alt;
    this.imgEl.draggable = false;
    this.imgEl.addEventListener('load', () => {
      if (this.imgEl.naturalWidth > 0) {
        this.naturalWidth = this.imgEl.naturalWidth;
        this.naturalHeight = this.imgEl.naturalHeight;
        this.metaBadge.textContent = `${this.naturalWidth}×${this.naturalHeight}`;
        this.fitToViewport();
      }
    });
    this.stageTransform.appendChild(this.imgEl);

    this.overlayLayer = document.createElement('div');
    this.overlayLayer.className = 'p2a-lb-overlay';

    // Collapsed-by-default floating popover (only shown when drawing new or clicking existing box/pin)
    this.popover = document.createElement('div');
    this.popover.className = 'p2a-lb-popover';
    this.popover.hidden = true;
    this.popover.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.popover.addEventListener('mousedown', (e) => e.stopPropagation());

    const popHead = document.createElement('div');
    popHead.className = 'p2a-lb-pop-head';
    this.popoverIndex = document.createElement('span');
    this.popoverIndex.className = 'p2a-lb-pop-idx';
    this.popoverCoords = document.createElement('span');
    this.popoverCoords.className = 'p2a-lb-pop-coords';
    popHead.append(this.popoverIndex, this.popoverCoords);

    this.popoverTextarea = document.createElement('textarea');
    this.popoverTextarea.className = 'p2a-lb-textarea';
    this.popoverTextarea.rows = 3;
    this.popoverTextarea.placeholder = tr('输入需要修改的样式、布局或文案指令…', 'Describe the change to style, layout or copy…');
    this.popoverTextarea.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void this.runPrimaryAction();
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.confirmPopover();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        this.cancelPopover();
      }
    });
    this.popoverTextarea.addEventListener('keyup', (e) => e.stopPropagation());
    this.popoverTextarea.addEventListener('keypress', (e) => e.stopPropagation());

    const popFooter = document.createElement('div');
    popFooter.className = 'p2a-lb-pop-footer';
    const popHint = document.createElement('span');
    popHint.className = 'p2a-lb-pop-hint';
    popHint.textContent = tr('Enter 确认并收起 · Esc 取消', 'Enter to confirm · Esc to cancel');

    const popActions = document.createElement('div');
    popActions.className = 'p2a-lb-pop-actions';
    const popDel = document.createElement('button');
    popDel.type = 'button';
    popDel.className = 'p2a-lb-del';
    popDel.textContent = tr('删除', 'Delete');
    popDel.addEventListener('click', () => this.deleteOpenItem());

    const popConfirm = document.createElement('button');
    popConfirm.type = 'button';
    popConfirm.className = 'p2a-dsh-btn p2a-dsh-btn-primary';
    popConfirm.style.height = '28px';
    popConfirm.textContent = tr('确认', 'Confirm');
    popConfirm.addEventListener('click', () => this.confirmPopover());

    popActions.append(popDel, popConfirm);
    popFooter.append(popHint, popActions);
    this.popover.append(popHead, this.popoverTextarea, popFooter);

    this.hintsEl = document.createElement('div');
    this.hintsEl.className = 'p2a-lb-hints';
    this.hintsEl.textContent = tr('拖拽框选 (B) · 拖箭头移位置 (A) · 点选 (P) · Space+拖拽平移', 'Drag an area (B) · Drag an arrow to move (A) · Click a point (P) · Space+drag to pan');

    this.snackbar = document.createElement('div');
    this.snackbar.className = 'p2a-lb-snackbar';
    this.snackbar.hidden = true;

    // Live Prompt Preview Modal Sheet
    this.previewBackdrop = document.createElement('div');
    this.previewBackdrop.className = 'p2a-lb-preview-backdrop';
    this.previewBackdrop.hidden = true;
    this.previewBackdrop.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.previewBackdrop.addEventListener('mousedown', (e) => e.stopPropagation());
    this.previewBackdrop.addEventListener('click', (e) => {
      if (e.target === this.previewBackdrop) this.closePreviewDialog();
    });

    const previewCard = document.createElement('div');
    previewCard.className = 'p2a-lb-preview-card';
    previewCard.setAttribute('role', 'dialog');
    previewCard.setAttribute('aria-modal', 'true');
    previewCard.setAttribute('aria-label', tr('预览 AI 提示词', 'Prompt preview'));

    const prevHead = document.createElement('div');
    prevHead.className = 'p2a-dsh-header';
    const prevTitleWrap = document.createElement('div');
    const prevTitle = document.createElement('h3');
    prevTitle.className = 'p2a-dsh-title';
    prevTitle.textContent = tr('预览发给 AI 的提示词', 'Prompt preview');
    const prevSub = document.createElement('div');
    prevSub.className = 'p2a-dsh-subtitle';
    prevSub.textContent = tr('复制得到的就是下面的文字；提交时会另外附上图片', 'Copy gives you exactly this text. Submit also attaches the images');
    prevTitleWrap.append(prevTitle, prevSub);

    const prevSeg = document.createElement('div');
    prevSeg.className = 'p2a-lb-seg';
    this.previewTabPrompt = document.createElement('button');
    this.previewTabPrompt.type = 'button';
    this.previewTabPrompt.className = 'p2a-lb-seg-btn is-active';
    this.previewTabPrompt.textContent = tr('AI 提示词', 'Prompt');
    this.previewTabPrompt.addEventListener('click', () => this.switchPreviewTab('prompt'));

    this.previewTabSummary = document.createElement('button');
    this.previewTabSummary.type = 'button';
    this.previewTabSummary.className = 'p2a-lb-seg-btn';
    this.previewTabSummary.textContent = tr('批注核对', 'Annotations');
    this.previewTabSummary.addEventListener('click', () => this.switchPreviewTab('summary'));
    prevSeg.append(this.previewTabPrompt, this.previewTabSummary);

    prevHead.append(prevTitleWrap, prevSeg);

    const prevBody = document.createElement('div');
    prevBody.className = 'p2a-lb-preview-body';
    this.previewCode = document.createElement('pre');
    this.previewCode.className = 'p2a-lb-preview-code';
    this.previewSummaryList = document.createElement('div');
    this.previewSummaryList.className = 'p2a-lb-preview-list';
    this.previewSummaryList.hidden = true;
    prevBody.append(this.previewCode, this.previewSummaryList);

    const prevFooter = document.createElement('div');
    prevFooter.className = 'p2a-lb-preview-footer';
    const prevBack = document.createElement('button');
    prevBack.type = 'button';
    prevBack.className = 'p2a-dsh-btn';
    prevBack.textContent = tr('继续标注', 'Keep annotating');
    prevBack.addEventListener('click', () => this.closePreviewDialog());

    const prevCopy = document.createElement('button');
    prevCopy.type = 'button';
    prevCopy.className = 'p2a-dsh-btn';
    prevCopy.textContent = tr('复制提示词', 'Copy prompt');
    prevCopy.addEventListener('click', () => void this.copyLivePrompt());

    prevFooter.append(prevBack, prevCopy);
    for (const action of options.actions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        action.variant === 'primary' ? 'p2a-dsh-btn p2a-dsh-btn-primary' : 'p2a-dsh-btn p2a-dsh-btn-tonal';
      btn.textContent = action.previewLabel ?? action.label;
      btn.addEventListener('click', () => {
        this.closePreviewDialog();
        void this.runAction(action);
      });
      prevFooter.appendChild(btn);
    }

    previewCard.append(prevHead, prevBody, prevFooter);
    this.previewBackdrop.appendChild(previewCard);

    this.viewport.append(
      this.stageTransform,
      this.overlayLayer,
      this.popover,
      this.hintsEl,
    );
    this.root.append(topDock, this.viewport, this.previewBackdrop, this.snackbar);
    (options.container ?? document.body).appendChild(this.root);

    this.updateActionsState();
    this.bindEvents();
    requestAnimationFrame(() => {
      if (!this.disposed) this.fitToViewport();
    });
  }

  getItems(): ImageAnnotationDraft[] {
    return this.items.map((it) => {
      const arrow = cloneArrow(it.arrow);
      return {
        id: it.id,
        shape: it.shape,
        px: { ...it.px },
        ...(arrow ? { arrow } : {}),
        note: it.note,
      };
    });
  }

  private readonly onKeyDownCapture = (e: KeyboardEvent): void => {
    if (this.disposed) return;

    if (!this.previewBackdrop.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.closePreviewDialog();
      }
      return;
    }

    if (e.key === ' ') {
      const target = e.target;
      if (!(target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) {
        this.spacePressed = true;
        this.viewport.classList.add('is-panning');
      }
    }
    if (e.key === 'Escape') {
      if (this.listOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.toggleListDropdown(false);
      } else if (this.popoverOpenForId) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.cancelPopover();
      } else if (!this.options.embedded) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.destroy();
      }
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      e.stopImmediatePropagation();
      void this.runPrimaryAction();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      const target = e.target;
      if (!(target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.undo();
      }
      return;
    }
    if (!this.popoverOpenForId && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const target = e.target;
      if (!(target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) {
        if (e.key.toLowerCase() === 'b') {
          this.setTool('box');
          return;
        }
        if (e.key.toLowerCase() === 'a') {
          this.setTool('arrow');
          return;
        }
        if (e.key.toLowerCase() === 'p') {
          this.setTool('point');
          return;
        }
      }
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !this.popoverOpenForId && this.selectedId) {
      const target = e.target;
      if (!(target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.deleteItem(this.selectedId);
      }
    }
  };

  private readonly onKeyUpCapture = (e: KeyboardEvent): void => {
    if (e.key === ' ') {
      this.spacePressed = false;
      this.viewport.classList.remove('is-panning');
    }
  };

  private readonly onResize = (): void => {
    if (!this.disposed) this.fitToViewport();
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDownCapture, true);
    window.addEventListener('keyup', this.onKeyUpCapture, true);
    window.addEventListener('resize', this.onResize);

    this.viewport.addEventListener('pointerdown', (e) => this.handlePointerDown(e));
    this.viewport.addEventListener('pointercancel', (e) => {
      try {
        if (this.viewport.hasPointerCapture(e.pointerId)) {
          this.viewport.releasePointerCapture(e.pointerId);
        }
      } catch {}
      this.activeDrag = { kind: 'none' };
    });
    this.overlayLayer.addEventListener('click', (e) => {
      if (this.suppressNextClick) {
        this.suppressNextClick = false;
        return;
      }
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest('.p2a-lb-handle, .p2a-lb-arrow-handle')) return;
      const arrowHit = target.closest<Element>('[data-arrow-id]');
      if (arrowHit) {
        const arrowId = arrowHit.getAttribute('data-arrow-id');
        if (arrowId) {
          e.stopPropagation();
          this.openPopover(arrowId);
          return;
        }
      }
      const el = target.closest<HTMLElement>('.p2a-lb-box, .p2a-lb-point');
      if (el?.dataset.id) {
        e.stopPropagation();
        this.openPopover(el.dataset.id);
      }
    });
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);

    this.viewport.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = this.viewport.getBoundingClientRect();
        const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.transform = zoomAroundPoint(
          this.transform,
          this.transform.scale * factor,
          anchor,
          MIN_SCALE,
          MAX_SCALE,
        );
        this.applyTransform();
      },
      { passive: false },
    );
  }

  destroy(): void {
    if (this.disposed) return;
    this.emitDraftChange();
    this.disposed = true;
    window.removeEventListener('keydown', this.onKeyDownCapture, true);
    window.removeEventListener('keyup', this.onKeyUpCapture, true);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    if (this.snackbarTimer !== undefined) {
      window.clearTimeout(this.snackbarTimer);
    }
    this.root.remove();
    this.options.onClosed?.();
  }

  private emitDraftChange(): void {
    if (!this.options.onDraftChange) return;
    const confirmed = this.items
      .filter((it) => it.note.trim().length > 0 || (it.shape === 'arrow' && !it.isNewDraft))
      .map((it) => {
        const arrow = cloneArrow(it.arrow);
        return {
          id: it.id,
          shape: it.shape,
          px: { ...it.px },
          ...(arrow ? { arrow } : {}),
          note: it.note.trim(),
        };
      });
    this.options.onDraftChange(confirmed);
  }

  private setDeliveryMode(mode: ImageDeliveryMode): void {
    this.deliveryMode = mode;
    this.deliveryImageBtn?.classList.toggle('is-active', mode === 'annotated-image');
    this.deliveryTextBtn?.classList.toggle('is-active', mode === 'structured-text');
  }

  private setTool(tool: ImageShape): void {
    this.tool = tool;
    this.boxBtn.classList.toggle('is-active', tool === 'box');
    this.arrowBtn.classList.toggle('is-active', tool === 'arrow');
    this.pointBtn.classList.toggle('is-active', tool === 'point');
    this.viewport.dataset.tool = tool;
  }

  private fitToViewport(): void {
    const rect = this.viewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.transform = fitImageToViewport(
      { width: this.naturalWidth, height: this.naturalHeight },
      { width: rect.width, height: rect.height },
      56,
    );
    this.applyTransform();
  }

  private zoomBy(factor: number): void {
    const rect = this.viewport.getBoundingClientRect();
    const center = { x: rect.width / 2, y: rect.height / 2 };
    this.transform = zoomAroundPoint(
      this.transform,
      this.transform.scale * factor,
      center,
      MIN_SCALE,
      MAX_SCALE,
    );
    this.applyTransform();
  }

  private applyTransform(): void {
    this.stageTransform.style.width = `${this.naturalWidth}px`;
    this.stageTransform.style.height = `${this.naturalHeight}px`;
    this.stageTransform.style.transform = `translate(${this.transform.panX}px, ${this.transform.panY}px) scale(${this.transform.scale})`;
    this.zoomBadge.textContent = `${Math.round(this.transform.scale * 100)}%`;
    this.renderOverlay();
    this.positionPopover();
  }

  private clientToViewport(clientX: number, clientY: number): Point2D {
    const rect = this.viewport.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  private bounds() {
    return { width: this.naturalWidth, height: this.naturalHeight };
  }

  private pushUndo(): void {
    this.undoStack.push(
      this.items.map((it) => {
        const arrow = cloneArrow(it.arrow);
        return {
          ...it,
          px: { ...it.px },
          ...(arrow ? { arrow } : {}),
        };
      }),
    );
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.btnUndo.disabled = this.undoStack.length === 0;
  }

  private undo(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.items = prev;
    this.selectedId = this.items[this.items.length - 1]?.id ?? null;
    this.popoverOpenForId = null;
    this.popover.hidden = true;
    this.emitDraftChange();
    this.updateActionsState();
    this.renderOverlay();
  }

  private clearAll(): void {
    if (this.items.length === 0) return;
    this.pushUndo();
    this.items = [];
    this.selectedId = null;
    this.popoverOpenForId = null;
    this.popover.hidden = true;
    this.toggleListDropdown(false);
    this.emitDraftChange();
    this.updateActionsState();
    this.renderOverlay();
  }

  private deleteItem(id: string): void {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx === -1) return;
    const item = this.items[idx]!;
    if (!item.isNewDraft) {
      this.pushUndo();
    }
    this.items.splice(idx, 1);
    if (this.selectedId === id) this.selectedId = null;
    if (this.popoverOpenForId === id) {
      this.popoverOpenForId = null;
      this.popover.hidden = true;
    }
    this.emitDraftChange();
    this.updateActionsState();
    this.renderOverlay();
  }

  private deleteOpenItem(): void {
    if (this.popoverOpenForId) {
      this.deleteItem(this.popoverOpenForId);
    }
  }

  private getEffectiveItemsForPrompt(): ImageAnnotationDraft[] {
    const result: ImageAnnotationDraft[] = [];
    for (const item of this.items) {
      const note =
        this.popoverOpenForId === item.id
          ? this.popoverTextarea.value.trim() || item.note.trim()
          : item.note.trim();
      if (note || item.shape === 'arrow') {
        const arrow = cloneArrow(item.arrow);
        result.push({
          id: item.id,
          shape: item.shape,
          px: { ...item.px },
          ...(arrow ? { arrow } : {}),
          note,
        });
      }
    }
    return result;
  }

  private updateActionsState(): void {
    const count = this.items.length;
    const effectiveCount = this.getEffectiveItemsForPrompt().length;
    this.btnUndo.disabled = this.undoStack.length === 0;
    this.btnPreview.disabled = effectiveCount === 0 || this.isSubmitting;
    this.btnCopy.disabled = effectiveCount === 0 || this.isSubmitting;
    for (const { action, btn } of this.actionButtons) {
      btn.disabled = count === 0 || this.isSubmitting;
      if (action.showItemCount) {
        btn.textContent =
          count > 0 ? `${action.label} (${count}) ${SUBMIT_SHORTCUT}` : `${action.label} (${SUBMIT_SHORTCUT})`;
      }
    }
    this.listToggleBtn.textContent = tr(`已标 ${count} 条 ${this.listOpen ? '▴' : '▾'}`, `${count} marked ${this.listOpen ? '▴' : '▾'}`);
    this.hintsEl.hidden = count > 0;
    if (this.listOpen) {
      this.renderListDropdown();
    }
  }

  private toggleListDropdown(force?: boolean): void {
    const next = force ?? !this.listOpen;
    this.listOpen = next;
    this.listDropdown.hidden = !next;
    this.listToggleBtn.setAttribute('aria-expanded', String(next));
    this.listToggleBtn.textContent = tr(`已标 ${this.items.length} 条 ${next ? '▴' : '▾'}`, `${this.items.length} marked ${next ? '▴' : '▾'}`);
    if (next) {
      this.renderListDropdown();
    }
  }

  private renderListDropdown(): void {
    if (this.items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'p2a-lb-drop-empty';
      empty.textContent = tr('暂无批注，在图片上框选即可添加', 'Nothing marked yet. Drag over the image to add one');
      this.listDropdown.replaceChildren(empty);
      return;
    }

    const head = document.createElement('div');
    head.className = 'p2a-lb-drop-head';
    const title = document.createElement('span');
    title.textContent = tr(`全部批注 (${this.items.length})`, `All annotations (${this.items.length})`);
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'p2a-lb-del';
    clearBtn.textContent = tr('清空', 'Clear');
    clearBtn.addEventListener('click', () => this.clearAll());
    head.append(title, clearBtn);

    const rows = this.items.map((item, idx) => {
      const row = document.createElement('div');
      row.className = `p2a-lb-drop-row${item.id === this.selectedId ? ' is-selected' : ''}`;
      const infoBtn = document.createElement('button');
      infoBtn.type = 'button';
      infoBtn.className = 'p2a-lb-drop-main';
      infoBtn.addEventListener('click', () => {
        this.toggleListDropdown(false);
        this.openPopover(item.id);
      });

      const badge = document.createElement('span');
      badge.className = 'p2a-lb-pop-idx';
      badge.textContent = `#${idx + 1}`;
      const note = document.createElement('span');
      note.className = 'p2a-lb-drop-note';
      if (item.note.trim()) {
        note.textContent = item.note.trim();
      } else if (item.shape === 'arrow') {
        const a = resolveArrow(item.px, item.arrow);
        note.textContent = tr(
          `移位（${describeDisplacement(a.from, a.to)}）`,
          `Move (${describeDisplacement(a.from, a.to, 'px', 'en')})`,
        );
      } else {
        note.textContent = tr('(点击补充说明)', '(click to describe)');
      }
      infoBtn.append(badge, note);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'p2a-lb-drop-del';
      delBtn.textContent = '✕';
      delBtn.title = tr('删除此条', 'Delete this annotation');
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.deleteItem(item.id);
      });

      row.append(infoBtn, delBtn);
      return row;
    });

    this.listDropdown.replaceChildren(head, ...rows);
  }

  private openPopover(id: string): void {
    const idx = this.items.findIndex((it) => it.id === id);
    if (idx === -1) return;
    const item = this.items[idx]!;
    if (this.popoverOpenForId === id && !this.popover.hidden) {
      this.popoverTextarea.focus();
      return;
    }
    this.selectedId = id;
    this.popoverOpenForId = id;
    this.editingOriginalNote = item.note;
    this.popoverIndex.textContent = `#${idx + 1}`;
    this.popoverCoords.textContent = formatCoords(item.shape, item.px, item.arrow);
    this.popoverTextarea.placeholder =
      item.shape === 'arrow'
        ? tr('可选输入对齐或布局说明（直接按 Enter 即可按箭头调整位置）…', 'Optional: how it should align (or press Enter to move it along the arrow)…')
        : tr('输入需要修改的样式、布局或文案指令…', 'Describe the change to style, layout or copy…');
    this.popoverTextarea.value = item.note;
    this.popover.hidden = false;
    this.renderOverlay();
    this.positionPopover();
    requestAnimationFrame(() => {
      this.popoverTextarea.focus();
      const len = this.popoverTextarea.value.length;
      this.popoverTextarea.setSelectionRange(len, len);
    });
  }

  private confirmPopover(): void {
    const item = this.items.find((it) => it.id === this.popoverOpenForId);
    if (!item) return;
    const text = this.popoverTextarea.value.trim();
    if (!text && item.shape !== 'arrow') {
      this.popoverTextarea.focus();
      this.showSnackbar(tr('请填写修改说明后再确认，或点击「删除」移除选区', 'Describe the change first, or click Delete to remove this mark'));
      return;
    }
    item.note = text;
    item.isNewDraft = false;
    this.popoverOpenForId = null;
    this.popover.hidden = true;
    this.emitDraftChange();
    this.updateActionsState();
    this.renderOverlay();
  }

  private cancelPopover(): void {
    const id = this.popoverOpenForId;
    if (!id) return;
    const item = this.items.find((it) => it.id === id);
    this.popoverOpenForId = null;
    this.popover.hidden = true;
    if (item && item.isNewDraft && !this.editingOriginalNote.trim()) {
      this.deleteItem(id);
      return;
    }
    this.renderOverlay();
  }

  private commitOrDiscardOpenPopover(): void {
    const id = this.popoverOpenForId;
    if (!id) return;
    const item = this.items.find((it) => it.id === id);
    if (!item) return;
    const text = this.popoverTextarea.value.trim();
    this.popoverOpenForId = null;
    this.popover.hidden = true;
    if (text || item.shape === 'arrow') {
      item.note = text;
      item.isNewDraft = false;
      this.emitDraftChange();
    } else if (item.isNewDraft) {
      this.deleteItem(id);
      return;
    }
    this.updateActionsState();
    this.renderOverlay();
  }

  private positionPopover(): void {
    if (!this.popoverOpenForId || this.popover.hidden) return;
    const item = this.items.find((it) => it.id === this.popoverOpenForId);
    if (!item) return;

    const tl = imageToScreen({ x: item.px.x, y: item.px.y }, this.transform);
    const vpRect = this.viewport.getBoundingClientRect();
    let anchor: { left: number; top: number; width: number; height: number };
    if (item.shape === 'box') {
      anchor = {
        left: tl.x,
        top: tl.y,
        width: Math.max(20, item.px.w * this.transform.scale),
        height: Math.max(20, item.px.h * this.transform.scale),
      };
    } else if (item.shape === 'arrow') {
      const a = resolveArrow(item.px, item.arrow);
      const sTo = imageToScreen(a.to, this.transform);
      anchor = { left: sTo.x - 16, top: sTo.y - 16, width: 32, height: 32 };
    } else {
      anchor = { left: tl.x - 14, top: tl.y - 14, width: 28, height: 28 };
    }

    const pos = computePopoverPosition({
      anchorRect: anchor,
      popoverSize: {
        width: this.popover.offsetWidth || 312,
        height: this.popover.offsetHeight || 176,
      },
      viewportSize: { width: vpRect.width, height: vpRect.height },
      margin: 16,
      gap: 14,
    });
    this.popover.style.left = `${Math.round(pos.x)}px`;
    this.popover.style.top = `${Math.round(pos.y)}px`;
  }

  private switchPreviewTab(tab: 'prompt' | 'summary'): void {
    const isPrompt = tab === 'prompt';
    this.previewTabPrompt.classList.toggle('is-active', isPrompt);
    this.previewTabSummary.classList.toggle('is-active', !isPrompt);
    this.previewCode.hidden = !isPrompt;
    this.previewSummaryList.hidden = isPrompt;
  }

  private openPreviewDialog(): void {
    this.commitOrDiscardOpenPopover();
    const effective = this.getEffectiveItemsForPrompt();
    if (effective.length === 0) {
      this.showSnackbar(tr('请先完成至少一条批注再预览', 'Add at least one annotation to preview'));
      return;
    }
    const md = buildLiveImagePreviewMarkdown(
      {
        source: this.options.source ?? 'file',
        sourceLabel: this.options.alt,
        width: this.naturalWidth,
        height: this.naturalHeight,
      },
      effective,
    );
    this.previewCode.textContent = md;

    const rows = effective.map((it, idx) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'p2a-lb-preview-item';
      row.addEventListener('click', () => {
        this.closePreviewDialog();
        this.openPopover(it.id);
      });

      const head = document.createElement('div');
      head.className = 'p2a-lb-preview-item-head';
      const badge = document.createElement('span');
      badge.className = 'p2a-lb-pop-idx';
      badge.textContent = `#${idx + 1}`;
      const shapeLabel =
        it.shape === 'box' ? tr('框选', 'Area') : it.shape === 'arrow' ? tr('箭头移位', 'Move') : tr('点选', 'Point');
      const coords = document.createElement('span');
      coords.className = 'p2a-lb-pop-coords';
      coords.textContent = `${shapeLabel} · ${formatCoords(it.shape, it.px, it.arrow)}`;
      const editHint = document.createElement('span');
      editHint.className = 'p2a-lb-preview-edit';
      editHint.textContent = tr('点击修改', 'Edit');
      head.append(badge, coords, editHint);

      const note = document.createElement('div');
      note.className = 'p2a-lb-preview-note';
      if (it.note) {
        note.textContent = it.note;
      } else if (it.shape === 'arrow') {
        const a = resolveArrow(it.px, it.arrow);
        note.textContent = tr(
          `将起点元素移动至终点（${describeDisplacement(a.from, a.to)}）`,
          `Move the element at the start to the end (${describeDisplacement(a.from, a.to, 'px', 'en')})`,
        );
      } else {
        note.textContent = '';
      }

      row.append(head, note);
      return row;
    });
    this.previewSummaryList.replaceChildren(...rows);
    this.switchPreviewTab('prompt');
    this.previewBackdrop.hidden = false;
  }

  private closePreviewDialog(): void {
    this.previewBackdrop.hidden = true;
  }

  private async copyLivePrompt(): Promise<void> {
    this.commitOrDiscardOpenPopover();
    const effective = this.getEffectiveItemsForPrompt();
    if (effective.length === 0) {
      this.showSnackbar(tr('暂无可复制的批注内容', 'Nothing to copy yet'));
      return;
    }
    const md = buildLiveImagePreviewMarkdown(
      {
        source: this.options.source ?? 'file',
        sourceLabel: this.options.alt,
        width: this.naturalWidth,
        height: this.naturalHeight,
      },
      effective,
    );
    const copied = await copyTextToClipboard(md);
    this.showSnackbar(
      copied ? tr('已复制。粘贴给 AI 时，请把这张截图也一起发过去', 'Copied. Send this screenshot along when you paste it into your AI tool') : tr('浏览器限制剪贴板写入，请点击「预览提示词」手动复制', 'The browser blocked the clipboard. Open Preview and copy the text by hand'),
    );
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.disposed) return;
    if (e.target instanceof Element && e.target.closest('.p2a-lb-popover')) return;
    if (this.listOpen) {
      this.toggleListDropdown(false);
    }

    if (e.button === 1 || (e.button === 0 && this.spacePressed)) {
      e.preventDefault();
      this.activeDrag = {
        kind: 'pan',
        startClient: { x: e.clientX, y: e.clientY },
        startPanX: this.transform.panX,
        startPanY: this.transform.panY,
      };
      try {
        this.viewport.setPointerCapture(e.pointerId);
      } catch {}
      return;
    }
    if (e.button !== 0) return;

    const targetEl = e.target instanceof Element ? e.target : null;
    const target = e.target instanceof HTMLElement ? e.target : null;
    this.commitOrDiscardOpenPopover();

    const arrowHandleEl = target?.closest<HTMLElement>('.p2a-lb-arrow-handle');
    const handleEl = target?.closest<HTMLElement>('.p2a-lb-handle');
    const vpPt = this.clientToViewport(e.clientX, e.clientY);
    const imgPt = screenToImage(vpPt, this.transform);

    if (
      arrowHandleEl?.dataset.id &&
      (arrowHandleEl.dataset.arrowEnd === 'from' || arrowHandleEl.dataset.arrowEnd === 'to')
    ) {
      const item = this.items.find((it) => it.id === arrowHandleEl.dataset.id);
      if (item && item.shape === 'arrow') {
        e.preventDefault();
        this.pushUndo();
        this.selectedId = item.id;
        this.activeDrag = {
          kind: 'resize-arrow',
          id: item.id,
          endpoint: arrowHandleEl.dataset.arrowEnd,
          initialArrow: resolveArrow(item.px, item.arrow),
        };
        try {
          this.viewport.setPointerCapture(e.pointerId);
        } catch {}
        this.renderOverlay();
        return;
      }
    }

    if (handleEl?.dataset.id && handleEl.dataset.handle) {
      const item = this.items.find((it) => it.id === handleEl.dataset.id);
      if (item) {
        e.preventDefault();
        this.selectedId = item.id;
        this.activeDrag = {
          kind: 'resize-box',
          id: item.id,
          handle: handleEl.dataset.handle as ResizeHandle,
          startImg: imgPt,
          initialRect: { ...item.px },
        };
        try {
          this.viewport.setPointerCapture(e.pointerId);
        } catch {}
        this.renderOverlay();
        return;
      }
    }

    const arrowHitEl = targetEl?.closest<Element>('[data-arrow-id]');
    if (arrowHitEl) {
      const arrowId = arrowHitEl.getAttribute('data-arrow-id');
      const item = arrowId ? this.items.find((it) => it.id === arrowId) : undefined;
      if (item && item.shape === 'arrow') {
        e.preventDefault();
        this.selectedId = item.id;
        this.activeDrag = {
          kind: 'move-arrow',
          id: item.id,
          startClient: { x: e.clientX, y: e.clientY },
          startImg: imgPt,
          initialArrow: resolveArrow(item.px, item.arrow),
          moved: false,
        };
        try {
          this.viewport.setPointerCapture(e.pointerId);
        } catch {}
        return;
      }
    }

    const boxEl = target?.closest<HTMLElement>('.p2a-lb-box');
    if (boxEl?.dataset.id) {
      const item = this.items.find((it) => it.id === boxEl.dataset.id);
      if (item) {
        e.preventDefault();
        this.selectedId = item.id;
        this.activeDrag = {
          kind: 'move-box',
          id: item.id,
          startClient: { x: e.clientX, y: e.clientY },
          startImg: imgPt,
          initialRect: { ...item.px },
          moved: false,
        };
        try {
          this.viewport.setPointerCapture(e.pointerId);
        } catch {}
        return;
      }
    }

    const ptEl = target?.closest<HTMLElement>('.p2a-lb-point');
    if (ptEl?.dataset.id) {
      const item = this.items.find((it) => it.id === ptEl.dataset.id);
      if (item) {
        e.preventDefault();
        this.selectedId = item.id;
        this.activeDrag = {
          kind: 'move-point',
          id: item.id,
          startClient: { x: e.clientX, y: e.clientY },
          startImg: imgPt,
          initialRect: { ...item.px },
          moved: false,
        };
        try {
          this.viewport.setPointerCapture(e.pointerId);
        } catch {}
        return;
      }
    }

    if (this.tool === 'point') {
      if (imgPt.x < 0 || imgPt.y < 0 || imgPt.x > this.naturalWidth || imgPt.y > this.naturalHeight) {
        return;
      }
      const clamped = clampPointToImage(imgPt, this.bounds());
      const item: LocalItem = {
        id: createItemId(),
        shape: 'point',
        px: { x: clamped.x, y: clamped.y, w: 0, h: 0 },
        note: '',
        isNewDraft: true,
      };
      this.items.push(item);
      this.updateActionsState();
      this.openPopover(item.id);
      return;
    }

    e.preventDefault();
    this.activeDrag =
      this.tool === 'arrow'
        ? { kind: 'draw-arrow', startImg: imgPt, currentImg: imgPt }
        : { kind: 'draw-box', startImg: imgPt, currentImg: imgPt };
    try {
      this.viewport.setPointerCapture(e.pointerId);
    } catch {}
  }

  private readonly handlePointerMove = (e: PointerEvent): void => {
    const drag = this.activeDrag;
    if (drag.kind === 'none') return;

    if (drag.kind === 'pan') {
      this.transform = {
        ...this.transform,
        panX: drag.startPanX + (e.clientX - drag.startClient.x),
        panY: drag.startPanY + (e.clientY - drag.startClient.y),
      };
      this.applyTransform();
      return;
    }

    const imgPt = screenToImage(this.clientToViewport(e.clientX, e.clientY), this.transform);

    if (drag.kind === 'draw-box' || drag.kind === 'draw-arrow') {
      drag.currentImg = imgPt;
      this.renderOverlay();
      return;
    }

    const item = this.items.find((it) => it.id === drag.id);
    if (!item) return;

    if (drag.kind === 'move-arrow') {
      if (!drag.moved && Math.hypot(e.clientX - drag.startClient.x, e.clientY - drag.startClient.y) >= 3) {
        drag.moved = true;
        this.pushUndo();
      }
      if (!drag.moved) return;
      const movedArrow = moveArrow(
        drag.initialArrow,
        imgPt.x - drag.startImg.x,
        imgPt.y - drag.startImg.y,
        this.bounds(),
      );
      item.arrow = movedArrow;
      item.px = rectFromArrow(movedArrow);
      this.renderOverlay();
      return;
    }

    if (drag.kind === 'resize-arrow') {
      const nextArrow = moveArrowEndpoint(
        drag.initialArrow,
        drag.endpoint,
        imgPt,
        this.bounds(),
        4,
      );
      item.arrow = nextArrow;
      item.px = rectFromArrow(nextArrow);
      this.renderOverlay();
      return;
    }

    if (drag.kind === 'move-box') {
      if (!drag.moved && Math.hypot(e.clientX - drag.startClient.x, e.clientY - drag.startClient.y) >= 3) {
        drag.moved = true;
      }
      if (!drag.moved) return;
      item.px = moveRect(drag.initialRect, imgPt.x - drag.startImg.x, imgPt.y - drag.startImg.y, this.bounds());
      this.renderOverlay();
      return;
    }

    if (drag.kind === 'move-point') {
      if (!drag.moved && Math.hypot(e.clientX - drag.startClient.x, e.clientY - drag.startClient.y) >= 3) {
        drag.moved = true;
      }
      if (!drag.moved) return;
      const moved = movePoint(drag.initialRect, imgPt.x - drag.startImg.x, imgPt.y - drag.startImg.y, this.bounds());
      item.px = { x: moved.x, y: moved.y, w: 0, h: 0 };
      this.renderOverlay();
      return;
    }

    if (drag.kind === 'resize-box') {
      item.px = resizeRect(
        drag.initialRect,
        drag.handle,
        imgPt.x - drag.startImg.x,
        imgPt.y - drag.startImg.y,
        this.bounds(),
        MIN_BOX_SIZE,
      );
      this.renderOverlay();
    }
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    try {
      if (this.viewport.hasPointerCapture(e.pointerId)) {
        this.viewport.releasePointerCapture(e.pointerId);
      }
    } catch {}
    const drag = this.activeDrag;
    if (drag.kind === 'none') return;
    this.activeDrag = { kind: 'none' };

    if (drag.kind === 'draw-box') {
      const endImg = screenToImage(this.clientToViewport(e.clientX, e.clientY), this.transform);
      const rect = rectFromDrag(drag.startImg, endImg, this.bounds(), MIN_BOX_SIZE);
      if (rect) {
        const item: LocalItem = {
          id: createItemId(),
          shape: 'box',
          px: rect,
          note: '',
          isNewDraft: true,
        };
        this.items.push(item);
        this.updateActionsState();
        this.openPopover(item.id);
      } else {
        this.selectedId = null;
        this.renderOverlay();
      }
      return;
    }

    if (drag.kind === 'draw-arrow') {
      const endImg = screenToImage(this.clientToViewport(e.clientX, e.clientY), this.transform);
      const arrow = arrowFromDrag(drag.startImg, endImg, this.bounds(), MIN_ARROW_LENGTH);
      if (arrow) {
        this.pushUndo();
        const item: LocalItem = {
          id: createItemId(),
          shape: 'arrow',
          px: rectFromArrow(arrow),
          arrow,
          note: '',
          isNewDraft: true,
        };
        this.items.push(item);
        this.updateActionsState();
        this.openPopover(item.id);
      } else {
        this.selectedId = null;
        this.renderOverlay();
      }
      return;
    }

    if (drag.kind === 'move-box' || drag.kind === 'move-point' || drag.kind === 'move-arrow') {
      this.suppressNextClick = true;
      window.setTimeout(() => {
        this.suppressNextClick = false;
      }, 0);
      if (!drag.moved) {
        this.openPopover(drag.id);
      } else {
        this.emitDraftChange();
        this.renderOverlay();
      }
      return;
    }

    if (drag.kind === 'resize-box' || drag.kind === 'resize-arrow') {
      this.emitDraftChange();
      this.renderOverlay();
    }
  };

  private renderOverlay(): void {
    const frag = document.createDocumentFragment();

    this.items.forEach((item, idx) => {
      const displayIdx = idx + 1;
      const isSelected = item.id === this.selectedId;
      const showHoverNote = this.popoverOpenForId !== item.id && item.note.trim().length > 0;
      const tl = imageToScreen({ x: item.px.x, y: item.px.y }, this.transform);

      if (item.shape === 'box') {
        const box = document.createElement('div');
        box.className = `p2a-lb-box${isSelected ? ' is-selected' : ''}`;
        box.dataset.id = item.id;
        box.style.left = `${tl.x}px`;
        box.style.top = `${tl.y}px`;
        box.style.width = `${Math.max(4, item.px.w * this.transform.scale)}px`;
        box.style.height = `${Math.max(4, item.px.h * this.transform.scale)}px`;

        const badge = document.createElement('span');
        badge.className = 'p2a-lb-badge';
        badge.textContent = `#${displayIdx}`;
        box.appendChild(badge);

        if (showHoverNote) {
          const tip = document.createElement('span');
          tip.className = 'p2a-lb-hover-note';
          tip.textContent = item.note.trim();
          box.appendChild(tip);
        }

        if (isSelected) {
          const pill = document.createElement('span');
          pill.className = 'p2a-lb-coords';
          pill.textContent = formatCoords('box', item.px);
          box.appendChild(pill);

          for (const hName of ['nw', 'ne', 'sw', 'se'] as const) {
            const handle = document.createElement('span');
            handle.className = `p2a-lb-handle ${hName}`;
            handle.dataset.id = item.id;
            handle.dataset.handle = hName;
            box.appendChild(handle);
          }
        }
        frag.appendChild(box);
      } else if (item.shape === 'arrow') {
        const arrow = resolveArrow(item.px, item.arrow);
        const sFrom = imageToScreen(arrow.from, this.transform);
        const sTo = imageToScreen(arrow.to, this.transform);
        const pad = 24;
        const minX = Math.min(sFrom.x, sTo.x) - pad;
        const minY = Math.min(sFrom.y, sTo.y) - pad;
        const width = Math.max(1, Math.abs(sTo.x - sFrom.x) + pad * 2);
        const height = Math.max(1, Math.abs(sTo.y - sFrom.y) + pad * 2);

        const wrap = document.createElement('div');
        wrap.className = `p2a-lb-arrow${isSelected ? ' is-selected' : ''}`;
        wrap.style.left = `${minX}px`;
        wrap.style.top = `${minY}px`;
        wrap.style.width = `${width}px`;
        wrap.style.height = `${height}px`;

        const fx = sFrom.x - minX;
        const fy = sFrom.y - minY;
        const tx = sTo.x - minX;
        const ty = sTo.y - minY;
        const svg = this.createArrowSvg(fx, fy, tx, ty, width, height, { id: item.id });
        wrap.appendChild(svg);

        const midX = fx * 0.6 + tx * 0.4;
        const midY = fy * 0.6 + ty * 0.4;
        const badge = document.createElement('span');
        badge.className = 'p2a-lb-arrow-badge';
        badge.setAttribute('data-arrow-id', item.id);
        badge.style.left = `${midX}px`;
        badge.style.top = `${midY}px`;
        badge.textContent = `#${displayIdx}`;
        wrap.appendChild(badge);

        if (showHoverNote) {
          const tip = document.createElement('span');
          tip.className = 'p2a-lb-hover-note';
          tip.style.left = `${midX}px`;
          tip.style.top = `${Math.max(0, midY - 32)}px`;
          tip.textContent = item.note.trim();
          wrap.appendChild(tip);
        }

        if (isSelected) {
          const pill = document.createElement('span');
          pill.className = 'p2a-lb-coords';
          pill.style.left = `${Math.min(fx, tx)}px`;
          pill.style.bottom = 'auto';
          pill.style.top = `${Math.max(fy, ty) + 12}px`;
          pill.textContent = formatCoords('arrow', item.px, arrow);
          wrap.appendChild(pill);

          for (const endName of ['from', 'to'] as const) {
            const h = document.createElement('span');
            h.className = 'p2a-lb-arrow-handle';
            h.dataset.id = item.id;
            h.dataset.arrowEnd = endName;
            h.title = endName === 'from' ? tr('拖拽调整箭头起点', 'Drag to adjust the start') : tr('拖拽调整箭头终点', 'Drag to adjust the end');
            h.style.left = `${endName === 'from' ? fx : tx}px`;
            h.style.top = `${endName === 'from' ? fy : ty}px`;
            wrap.appendChild(h);
          }
        }

        frag.appendChild(wrap);
      } else {
        const pt = document.createElement('div');
        pt.className = `p2a-lb-point${isSelected ? ' is-selected' : ''}`;
        pt.dataset.id = item.id;
        pt.style.left = `${tl.x}px`;
        pt.style.top = `${tl.y}px`;

        const dot = document.createElement('span');
        dot.className = 'p2a-lb-point-dot';
        dot.textContent = `#${displayIdx}`;
        pt.appendChild(dot);

        if (showHoverNote) {
          const tip = document.createElement('span');
          tip.className = 'p2a-lb-hover-note';
          tip.textContent = item.note.trim();
          pt.appendChild(tip);
        }

        if (isSelected) {
          const pill = document.createElement('span');
          pill.className = 'p2a-lb-coords';
          pill.textContent = formatCoords('point', item.px);
          pt.appendChild(pill);
        }
        frag.appendChild(pt);
      }
    });

    if (this.activeDrag.kind === 'draw-box') {
      const previewRect = rectFromDrag(
        this.activeDrag.startImg,
        this.activeDrag.currentImg,
        this.bounds(),
        1,
      );
      if (previewRect) {
        const tl = imageToScreen({ x: previewRect.x, y: previewRect.y }, this.transform);
        const draft = document.createElement('div');
        draft.className = 'p2a-lb-draft';
        draft.style.left = `${tl.x}px`;
        draft.style.top = `${tl.y}px`;
        draft.style.width = `${previewRect.w * this.transform.scale}px`;
        draft.style.height = `${previewRect.h * this.transform.scale}px`;
        frag.appendChild(draft);
      }
    }

    if (this.activeDrag.kind === 'draw-arrow') {
      const sFrom = imageToScreen(this.activeDrag.startImg, this.transform);
      const sTo = imageToScreen(this.activeDrag.currentImg, this.transform);
      if (Math.hypot(sTo.x - sFrom.x, sTo.y - sFrom.y) >= 3) {
        const draftSvg = this.createArrowSvg(sFrom.x, sFrom.y, sTo.x, sTo.y, 1, 1, {
          dashed: true,
        });
        draftSvg.setAttribute('class', 'p2a-lb-arrow-draft-svg');
        draftSvg.removeAttribute('width');
        draftSvg.removeAttribute('height');
        frag.appendChild(draftSvg);
      }
    }

    this.overlayLayer.replaceChildren(frag);
  }

  private createArrowSvg(
    fx: number,
    fy: number,
    tx: number,
    ty: number,
    width: number,
    height: number,
    opts: { id?: string; dashed?: boolean },
  ): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'p2a-lb-arrow-svg');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));

    const vx = tx - fx;
    const vy = ty - fy;
    const len = Math.max(1, Math.hypot(vx, vy));
    const ux = vx / len;
    const uy = vy / len;
    const nx = -uy;
    const ny = ux;
    const headLen = Math.min(len * 0.55, 15);
    const headHalfW = 7.5;
    const bx = tx - ux * headLen;
    const by = ty - uy * headLen;

    if (opts.id) {
      const hitLine = document.createElementNS(SVG_NS, 'line');
      hitLine.setAttribute('class', 'p2a-lb-arrow-hit');
      hitLine.setAttribute('data-arrow-id', opts.id);
      hitLine.setAttribute('x1', String(fx));
      hitLine.setAttribute('y1', String(fy));
      hitLine.setAttribute('x2', String(tx));
      hitLine.setAttribute('y2', String(ty));
      hitLine.setAttribute('stroke', 'transparent');
      hitLine.setAttribute('stroke-width', '18');
      hitLine.setAttribute('stroke-linecap', 'round');
      svg.appendChild(hitLine);
    }

    const haloLine = document.createElementNS(SVG_NS, 'line');
    haloLine.setAttribute('x1', String(fx));
    haloLine.setAttribute('y1', String(fy));
    haloLine.setAttribute('x2', String(bx));
    haloLine.setAttribute('y2', String(by));
    haloLine.setAttribute('stroke', 'var(--p2a-surface)');
    haloLine.setAttribute('stroke-width', '6');
    haloLine.setAttribute('stroke-linecap', 'round');
    if (opts.dashed) haloLine.setAttribute('stroke-dasharray', '6 4');
    svg.appendChild(haloLine);

    const shaft = document.createElementNS(SVG_NS, 'line');
    shaft.setAttribute('x1', String(fx));
    shaft.setAttribute('y1', String(fy));
    shaft.setAttribute('x2', String(bx));
    shaft.setAttribute('y2', String(by));
    shaft.setAttribute('stroke', 'var(--p2a-primary)');
    shaft.setAttribute('stroke-width', '3');
    shaft.setAttribute('stroke-linecap', 'round');
    if (opts.dashed) shaft.setAttribute('stroke-dasharray', '6 4');
    svg.appendChild(shaft);

    const originDot = document.createElementNS(SVG_NS, 'circle');
    originDot.setAttribute('cx', String(fx));
    originDot.setAttribute('cy', String(fy));
    originDot.setAttribute('r', '4.5');
    originDot.setAttribute('fill', 'var(--p2a-primary)');
    originDot.setAttribute('stroke', 'var(--p2a-surface)');
    originDot.setAttribute('stroke-width', '1.8');
    svg.appendChild(originDot);

    const points = `${tx},${ty} ${bx + nx * headHalfW},${by + ny * headHalfW} ${bx - nx * headHalfW},${by - ny * headHalfW}`;
    const head = document.createElementNS(SVG_NS, 'polygon');
    head.setAttribute('points', points);
    head.setAttribute('fill', 'var(--p2a-primary)');
    head.setAttribute('stroke', 'var(--p2a-surface)');
    head.setAttribute('stroke-width', '1.6');
    head.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(head);

    return svg;
  }

  showSnackbar(message: string): void {
    this.snackbar.textContent = message;
    this.snackbar.hidden = false;
    if (this.snackbarTimer !== undefined) window.clearTimeout(this.snackbarTimer);
    this.snackbarTimer = window.setTimeout(() => {
      this.snackbar.hidden = true;
      this.snackbarTimer = undefined;
    }, 3500);
  }

  private runPrimaryAction(): Promise<void> {
    const primary = this.options.actions.find((a) => a.isPrimarySubmit) ?? this.options.actions[0];
    if (!primary) return Promise.resolve();
    return this.runAction(primary);
  }

  private async runAction(action: ImageAnnotatorAction): Promise<void> {
    if (this.isSubmitting) return;

    if (this.popoverOpenForId) {
      const openItem = this.items.find((it) => it.id === this.popoverOpenForId);
      const draft = this.popoverTextarea.value.trim();
      if (openItem && (draft || openItem.shape === 'arrow')) {
        openItem.note = draft;
        openItem.isNewDraft = false;
        this.popoverOpenForId = null;
        this.popover.hidden = true;
      }
    }

    if (this.items.length === 0) {
      this.showSnackbar(tr('请先在图片上框选、画箭头或点选至少一处批注', 'Mark at least one area, arrow or point on the image first'));
      return;
    }

    const emptyIdx = this.items.findIndex((it) => it.shape !== 'arrow' && !it.note.trim());
    if (emptyIdx !== -1) {
      this.openPopover(this.items[emptyIdx]!.id);
      this.showSnackbar(tr(`请先填写 #${emptyIdx + 1} 的批注内容`, `Describe #${emptyIdx + 1} first`));
      return;
    }

    this.isSubmitting = true;
    this.updateActionsState();
    try {
      const clean = await extractCleanPngBase64(
        this.imgEl,
        this.options.src,
        this.options.originalPngBase64,
      );
      const payload: SubmitImageBatchRequest = {
        mode: 'image',
        locale: uiLocale,
        context: {
          source: this.options.source ?? 'file',
          sourceLabel: this.options.alt || 'image.png',
          width: clean.width,
          height: clean.height,
          dpr: window.devicePixelRatio || 1,
        },
        items: this.items.map((item) => {
          const arrow = item.shape === 'arrow' ? resolveArrow(item.px, item.arrow) : undefined;
          const px = arrow ? rectFromArrow(arrow) : item.px;
          return {
            note: item.note.trim(),
            target: {
              kind: 'image' as const,
              shape: item.shape,
              px,
              norm: normalizeRect(px, clean.width, clean.height),
              ...(arrow ? { arrow } : {}),
            },
          };
        }),
        originalImageBase64: clean.base64,
      };
      const markdownPreview = buildLiveImagePreviewMarkdown(
        {
          source: payload.context.source,
          sourceLabel: payload.context.sourceLabel,
          width: clean.width,
          height: clean.height,
        },
        this.items,
      );

      const annotatedImage =
        this.deliveryMode === 'annotated-image'
          ? await renderAnnotatedImageFromUrl(this.options.src, this.items, {
              sourceLabel: payload.context.sourceLabel,
              imgEl: this.imgEl,
            })
          : undefined;

      const outcome = await action.onSubmit(payload, markdownPreview, {
        deliveryMode: this.deliveryMode,
        annotatedImage,
      });
      if (outcome?.close) {
        this.destroy();
      } else if (outcome?.message) {
        this.showSnackbar(outcome.message);
      }
    } catch (err) {
      this.showSnackbar(err instanceof Error ? err.message : tr('提交批注失败', 'Submit failed'));
    } finally {
      this.isSubmitting = false;
      if (!this.disposed) this.updateActionsState();
    }
  }
}

export function mountImageAnnotator(options: ImageAnnotatorOptions): ImageAnnotatorHandle {
  return new ImageAnnotatorSession(options);
}
