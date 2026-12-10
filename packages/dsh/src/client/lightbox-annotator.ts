import { normalizeRect, type RectPx, type SubmitImageBatchRequest } from '@point2ai/protocol';
import {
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
  type ViewportTransform,
} from '../../../annotator/src/geometry';
import {
  buildLiveImagePreviewMarkdown,
  clearImageDraft,
  extractLightboxImageInfo,
  getImageDraft,
  isDshImageLightboxNode,
  saveImageDraft,
  type LiveAnnotationDraftItem,
} from './lightbox-utils';

export interface LightboxComposerBridge {
  deliver: (markdown: string, sendNow: boolean) => boolean;
  onBatchSubmitted?: () => void;
}

export interface OpenImageAnnotatorOptions {
  src: string;
  alt: string;
  draftKey?: string;
  initialItems?: LiveAnnotationDraftItem[];
  bridge: LightboxComposerBridge;
  onSubmitted?: (markdown: string, sendNow: boolean) => void;
  onClosed?: () => void;
}

interface LocalItem {
  id: string;
  shape: 'box' | 'point';
  px: RectPx;
  note: string;
  isNewDraft: boolean;
}

type ActiveDrag =
  | { kind: 'none' }
  | { kind: 'pan'; startClient: Point2D; startPanX: number; startPanY: number }
  | { kind: 'draw-box'; startImg: Point2D; currentImg: Point2D }
  | { kind: 'move-box'; id: string; startClient: Point2D; startImg: Point2D; initialRect: RectPx; moved: boolean }
  | { kind: 'move-point'; id: string; startClient: Point2D; startImg: Point2D; initialRect: RectPx; moved: boolean }
  | { kind: 'resize-box'; id: string; handle: ResizeHandle; startImg: Point2D; initialRect: RectPx };

const API_BASE = '/point2ai/api';
const MIN_BOX_SIZE = 4;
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

function formatCoords(shape: 'box' | 'point', px: RectPx): string {
  return shape === 'point' ? `px(${px.x}, ${px.y})` : `px(${px.x}, ${px.y}, ${px.w}, ${px.h})`;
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

async function extractCleanPngBase64(
  img: HTMLImageElement,
  src: string,
): Promise<{ base64: string; width: number; height: number }> {
  const width = img.naturalWidth || img.width || 1;
  const height = img.naturalHeight || img.height || 1;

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
    if (!ctx) throw new Error('无法创建画布上下文');
    ctx.drawImage(source, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.slice('data:image/png;base64,'.length);
  };

  try {
    return { base64: canvasToBase64(img, width, height), width, height };
  } catch {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`读取图片失败 (HTTP ${res.status})`);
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

class InLightboxAnnotatorSession {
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
  private readonly btnFill: HTMLButtonElement;
  private readonly btnSend: HTMLButtonElement;
  private readonly boxBtn: HTMLButtonElement;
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
  private tool: 'box' | 'point' = 'box';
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

  constructor(
    private readonly options: OpenImageAnnotatorOptions,
    initialTool: 'box' | 'point' = 'box',
    naturalSizeHint?: { width: number; height: number },
  ) {
    this.naturalWidth = naturalSizeHint?.width || 800;
    this.naturalHeight = naturalSizeHint?.height || 600;
    this.tool = initialTool;

    if (options.initialItems && options.initialItems.length > 0) {
      this.items = options.initialItems.map((it) => ({
        id: it.id || createItemId(),
        shape: it.shape,
        px: { ...it.px },
        note: it.note,
        isNewDraft: false,
      }));
    } else if (options.draftKey) {
      this.items = getImageDraft(options.draftKey).map((it) => ({
        id: it.id,
        shape: it.shape,
        px: { ...it.px },
        note: it.note,
        isNewDraft: false,
      }));
    }

    this.root = document.createElement('div');
    this.root.className = 'p2a-lb-root p2a-dsh-theme';
    this.root.setAttribute('data-p2a-lightbox-root', '1');
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'point2ai 图片原地批注');

    // Floating Google M3 Pill Islands Bar
    const topDock = document.createElement('header');
    topDock.className = 'p2a-lb-pill-dock';

    // Left island: back + image meta + zero-burn chip
    const leftIsland = document.createElement('div');
    leftIsland.className = 'p2a-lb-island';

    const btnBack = document.createElement('button');
    btnBack.type = 'button';
    btnBack.className = 'p2a-dsh-btn';
    btnBack.textContent = '← 返回';
    btnBack.addEventListener('click', () => this.destroy());

    this.metaBadge = document.createElement('span');
    this.metaBadge.className = 'p2a-lb-pill';
    this.metaBadge.textContent = `${this.naturalWidth}×${this.naturalHeight}`;

    const cleanBadge = document.createElement('span');
    cleanBadge.className = 'p2a-lb-pill is-clean';
    cleanBadge.textContent = '原图零涂鸦';

    leftIsland.append(btnBack, this.metaBadge, cleanBadge);

    // Center island: Box/Point + Zoom + Collapsed Item List Chip + Undo
    const centerIsland = document.createElement('div');
    centerIsland.className = 'p2a-lb-island';

    const seg = document.createElement('div');
    seg.className = 'p2a-lb-seg';
    this.boxBtn = document.createElement('button');
    this.boxBtn.type = 'button';
    this.boxBtn.className = `p2a-lb-seg-btn${this.tool === 'box' ? ' is-active' : ''}`;
    this.boxBtn.textContent = '框选';
    this.boxBtn.title = '框选区域 (B)';
    this.boxBtn.addEventListener('click', () => this.setTool('box'));

    this.pointBtn = document.createElement('button');
    this.pointBtn.type = 'button';
    this.pointBtn.className = `p2a-lb-seg-btn${this.tool === 'point' ? ' is-active' : ''}`;
    this.pointBtn.textContent = '点选';
    this.pointBtn.title = '点选坐标 (P)';
    this.pointBtn.addEventListener('click', () => this.setTool('point'));
    seg.append(this.boxBtn, this.pointBtn);

    const zoomOut = document.createElement('button');
    zoomOut.type = 'button';
    zoomOut.className = 'p2a-dsh-btn p2a-lb-icon-btn';
    zoomOut.textContent = '−';
    zoomOut.title = '缩小';
    zoomOut.addEventListener('click', () => this.zoomBy(0.8));

    this.zoomBadge = document.createElement('button');
    this.zoomBadge.type = 'button';
    this.zoomBadge.className = 'p2a-dsh-btn';
    this.zoomBadge.textContent = '100%';
    this.zoomBadge.title = '点击适应窗口';
    this.zoomBadge.addEventListener('click', () => this.fitToViewport());

    const zoomIn = document.createElement('button');
    zoomIn.type = 'button';
    zoomIn.className = 'p2a-dsh-btn p2a-lb-icon-btn';
    zoomIn.textContent = '+';
    zoomIn.title = '放大';
    zoomIn.addEventListener('click', () => this.zoomBy(1.25));

    const listAnchor = document.createElement('div');
    listAnchor.className = 'p2a-lb-list-anchor';
    this.listToggleBtn = document.createElement('button');
    this.listToggleBtn.type = 'button';
    this.listToggleBtn.className = 'p2a-dsh-btn';
    this.listToggleBtn.setAttribute('aria-expanded', 'false');
    this.listToggleBtn.textContent = '已标 0 条 ▾';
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
    this.btnUndo.textContent = '撤销';
    this.btnUndo.disabled = true;
    this.btnUndo.addEventListener('click', () => this.undo());

    centerIsland.append(seg, zoomOut, this.zoomBadge, zoomIn, listAnchor, this.btnUndo);

    // Right island: Preview Prompt + Copy + Fill + Send
    const rightIsland = document.createElement('div');
    rightIsland.className = 'p2a-lb-island';

    this.btnPreview = document.createElement('button');
    this.btnPreview.type = 'button';
    this.btnPreview.className = 'p2a-dsh-btn p2a-dsh-btn-tonal';
    this.btnPreview.textContent = '预览提示词';
    this.btnPreview.disabled = true;
    this.btnPreview.addEventListener('click', () => this.openPreviewDialog());

    this.btnCopy = document.createElement('button');
    this.btnCopy.type = 'button';
    this.btnCopy.className = 'p2a-dsh-btn';
    this.btnCopy.textContent = '复制';
    this.btnCopy.title = '直接复制当前提示词到剪贴板';
    this.btnCopy.disabled = true;
    this.btnCopy.addEventListener('click', () => void this.copyLivePrompt());

    this.btnFill = document.createElement('button');
    this.btnFill.type = 'button';
    this.btnFill.className = 'p2a-dsh-btn p2a-dsh-btn-primary';
    this.btnFill.textContent = `填入输入框 (${SUBMIT_SHORTCUT})`;
    this.btnFill.disabled = true;
    this.btnFill.addEventListener('click', () => void this.submit(false));

    this.btnSend = document.createElement('button');
    this.btnSend.type = 'button';
    this.btnSend.className = 'p2a-dsh-btn p2a-dsh-btn-tonal';
    this.btnSend.textContent = '发送';
    this.btnSend.disabled = true;
    this.btnSend.addEventListener('click', () => void this.submit(true));

    rightIsland.append(this.btnPreview, this.btnCopy, this.btnFill, this.btnSend);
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
    this.popoverTextarea.placeholder = '输入需要修改的样式、布局或文案指令…';
    this.popoverTextarea.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void this.submit(false);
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
    popHint.textContent = 'Enter 确认并收起 · Esc 取消';

    const popActions = document.createElement('div');
    popActions.className = 'p2a-lb-pop-actions';
    const popDel = document.createElement('button');
    popDel.type = 'button';
    popDel.className = 'p2a-lb-del';
    popDel.textContent = '删除';
    popDel.addEventListener('click', () => this.deleteOpenItem());

    const popConfirm = document.createElement('button');
    popConfirm.type = 'button';
    popConfirm.className = 'p2a-dsh-btn p2a-dsh-btn-primary';
    popConfirm.style.height = '28px';
    popConfirm.textContent = '确认';
    popConfirm.addEventListener('click', () => this.confirmPopover());

    popActions.append(popDel, popConfirm);
    popFooter.append(popHint, popActions);
    this.popover.append(popHead, this.popoverTextarea, popFooter);

    // Gentle bottom hint pill (auto-hides once items exist)
    this.hintsEl = document.createElement('div');
    this.hintsEl.className = 'p2a-lb-hints';
    this.hintsEl.textContent = '直接在图片上拖拽框选区域 · 点击已有标注可重新编辑 · Space+拖拽平移';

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
    previewCard.setAttribute('aria-label', '预览 AI 提示词');

    const prevHead = document.createElement('div');
    prevHead.className = 'p2a-dsh-header';
    const prevTitleWrap = document.createElement('div');
    const prevTitle = document.createElement('h3');
    prevTitle.className = 'p2a-dsh-title';
    prevTitle.textContent = '预览发给 AI 的提示词';
    const prevSub = document.createElement('div');
    prevSub.className = 'p2a-dsh-subtitle';
    prevSub.textContent = '定位坐标与纯文本指令已解耦，原图保持 100% 干净';
    prevTitleWrap.append(prevTitle, prevSub);

    const prevSeg = document.createElement('div');
    prevSeg.className = 'p2a-lb-seg';
    this.previewTabPrompt = document.createElement('button');
    this.previewTabPrompt.type = 'button';
    this.previewTabPrompt.className = 'p2a-lb-seg-btn is-active';
    this.previewTabPrompt.textContent = 'AI 提示词';
    this.previewTabPrompt.addEventListener('click', () => this.switchPreviewTab('prompt'));

    this.previewTabSummary = document.createElement('button');
    this.previewTabSummary.type = 'button';
    this.previewTabSummary.className = 'p2a-lb-seg-btn';
    this.previewTabSummary.textContent = '批注核对';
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
    prevBack.textContent = '继续标注';
    prevBack.addEventListener('click', () => this.closePreviewDialog());

    const prevCopy = document.createElement('button');
    prevCopy.type = 'button';
    prevCopy.className = 'p2a-dsh-btn';
    prevCopy.textContent = '复制提示词';
    prevCopy.addEventListener('click', () => void this.copyLivePrompt());

    const prevFill = document.createElement('button');
    prevFill.type = 'button';
    prevFill.className = 'p2a-dsh-btn p2a-dsh-btn-primary';
    prevFill.textContent = '填入输入框';
    prevFill.addEventListener('click', () => {
      this.closePreviewDialog();
      void this.submit(false);
    });

    const prevSend = document.createElement('button');
    prevSend.type = 'button';
    prevSend.className = 'p2a-dsh-btn p2a-dsh-btn-tonal';
    prevSend.textContent = '填入并发送';
    prevSend.addEventListener('click', () => {
      this.closePreviewDialog();
      void this.submit(true);
    });

    prevFooter.append(prevBack, prevCopy, prevFill, prevSend);
    previewCard.append(prevHead, prevBody, prevFooter);
    this.previewBackdrop.appendChild(previewCard);

    this.viewport.append(
      this.stageTransform,
      this.overlayLayer,
      this.popover,
      this.hintsEl,
      this.snackbar,
    );
    this.root.append(topDock, this.viewport, this.previewBackdrop);
    document.body.appendChild(this.root);

    this.updateActionsState();
    this.bindEvents();
    requestAnimationFrame(() => {
      if (!this.disposed) this.fitToViewport();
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
      e.preventDefault();
      e.stopImmediatePropagation();
      if (this.listOpen) {
        this.toggleListDropdown(false);
      } else if (this.popoverOpenForId) {
        this.cancelPopover();
      } else {
        this.destroy();
      }
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      e.stopImmediatePropagation();
      void this.submit(false);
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
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (!target || target.closest('.p2a-lb-handle')) return;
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
    this.persistDraft();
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

  private persistDraft(): void {
    if (!this.options.draftKey) return;
    const confirmed = this.items.filter((it) => it.note.trim().length > 0);
    saveImageDraft(
      this.options.draftKey,
      confirmed.map((it) => ({
        id: it.id,
        shape: it.shape,
        px: it.px,
        note: it.note.trim(),
      })),
    );
  }

  private setTool(tool: 'box' | 'point'): void {
    this.tool = tool;
    this.boxBtn.classList.toggle('is-active', tool === 'box');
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
    this.undoStack.push(this.items.map((it) => ({ ...it, px: { ...it.px } })));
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
    this.persistDraft();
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
    this.persistDraft();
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
    this.persistDraft();
    this.updateActionsState();
    this.renderOverlay();
  }

  private deleteOpenItem(): void {
    if (this.popoverOpenForId) {
      this.deleteItem(this.popoverOpenForId);
    }
  }

  private getEffectiveItemsForPrompt(): LiveAnnotationDraftItem[] {
    const result: LiveAnnotationDraftItem[] = [];
    for (const item of this.items) {
      const note =
        this.popoverOpenForId === item.id
          ? this.popoverTextarea.value.trim() || item.note.trim()
          : item.note.trim();
      if (note) {
        result.push({
          id: item.id,
          shape: item.shape,
          px: item.px,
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
    this.btnFill.disabled = count === 0 || this.isSubmitting;
    this.btnSend.disabled = count === 0 || this.isSubmitting;
    this.listToggleBtn.textContent = `已标 ${count} 条 ${this.listOpen ? '▴' : '▾'}`;
    this.btnFill.textContent =
      count > 0 ? `填入输入框 (${count}) ${SUBMIT_SHORTCUT}` : `填入输入框 (${SUBMIT_SHORTCUT})`;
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
    this.listToggleBtn.textContent = `已标 ${this.items.length} 条 ${next ? '▴' : '▾'}`;
    if (next) {
      this.renderListDropdown();
    }
  }

  private renderListDropdown(): void {
    if (this.items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'p2a-lb-drop-empty';
      empty.textContent = '暂无批注，在图片上框选即可添加';
      this.listDropdown.replaceChildren(empty);
      return;
    }

    const head = document.createElement('div');
    head.className = 'p2a-lb-drop-head';
    const title = document.createElement('span');
    title.textContent = `全部批注 (${this.items.length})`;
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'p2a-lb-del';
    clearBtn.textContent = '清空';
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
      note.textContent = item.note.trim() || '(点击补充说明)';
      infoBtn.append(badge, note);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'p2a-lb-drop-del';
      delBtn.textContent = '✕';
      delBtn.title = '删除此条';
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
    this.popoverCoords.textContent = formatCoords(item.shape, item.px);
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
    if (!text) {
      this.popoverTextarea.focus();
      this.showSnackbar('请填写修改说明后再确认，或点击「删除」移除选区');
      return;
    }
    item.note = text;
    item.isNewDraft = false;
    this.popoverOpenForId = null;
    this.popover.hidden = true;
    this.persistDraft();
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
    if (text) {
      item.note = text;
      item.isNewDraft = false;
      this.persistDraft();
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
    const anchor =
      item.shape === 'box'
        ? {
            left: tl.x,
            top: tl.y,
            width: Math.max(20, item.px.w * this.transform.scale),
            height: Math.max(20, item.px.h * this.transform.scale),
          }
        : { left: tl.x - 14, top: tl.y - 14, width: 28, height: 28 };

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
      this.showSnackbar('请先完成至少一条批注再预览');
      return;
    }
    const md = buildLiveImagePreviewMarkdown(
      {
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
      const coords = document.createElement('span');
      coords.className = 'p2a-lb-pop-coords';
      coords.textContent = `${it.shape === 'box' ? '框选' : '点选'} · ${formatCoords(it.shape, it.px)}`;
      const editHint = document.createElement('span');
      editHint.className = 'p2a-lb-preview-edit';
      editHint.textContent = '点击修改';
      head.append(badge, coords, editHint);

      const note = document.createElement('div');
      note.className = 'p2a-lb-preview-note';
      note.textContent = it.note;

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
      this.showSnackbar('暂无可复制的批注内容');
      return;
    }
    const md = buildLiveImagePreviewMarkdown(
      {
        sourceLabel: this.options.alt,
        width: this.naturalWidth,
        height: this.naturalHeight,
      },
      effective,
    );
    const copied = await copyTextSafe(md);
    this.showSnackbar(
      copied ? '已复制完整提示词到剪贴板' : '浏览器限制剪贴板写入，请点击「预览提示词」手动复制',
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

    const target = e.target instanceof HTMLElement ? e.target : null;
    this.commitOrDiscardOpenPopover();

    const handleEl = target?.closest<HTMLElement>('.p2a-lb-handle');
    const vpPt = this.clientToViewport(e.clientX, e.clientY);
    const imgPt = screenToImage(vpPt, this.transform);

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
    this.activeDrag = { kind: 'draw-box', startImg: imgPt, currentImg: imgPt };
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

    if (drag.kind === 'draw-box') {
      drag.currentImg = imgPt;
      this.renderOverlay();
      return;
    }

    const item = this.items.find((it) => it.id === drag.id);
    if (!item) return;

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

    if (drag.kind === 'move-box' || drag.kind === 'move-point') {
      this.suppressNextClick = true;
      window.setTimeout(() => {
        this.suppressNextClick = false;
      }, 0);
      if (!drag.moved) {
        this.openPopover(drag.id);
      } else {
        this.persistDraft();
        this.renderOverlay();
      }
      return;
    }

    if (drag.kind === 'resize-box') {
      this.persistDraft();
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

    this.overlayLayer.replaceChildren(frag);
  }

  private showSnackbar(message: string): void {
    this.snackbar.textContent = message;
    this.snackbar.hidden = false;
    if (this.snackbarTimer !== undefined) window.clearTimeout(this.snackbarTimer);
    this.snackbarTimer = window.setTimeout(() => {
      this.snackbar.hidden = true;
      this.snackbarTimer = undefined;
    }, 3500);
  }

  private async submit(sendNow: boolean): Promise<void> {
    if (this.isSubmitting) return;

    if (this.popoverOpenForId) {
      const openItem = this.items.find((it) => it.id === this.popoverOpenForId);
      const draft = this.popoverTextarea.value.trim();
      if (openItem && draft) {
        openItem.note = draft;
        openItem.isNewDraft = false;
        this.popoverOpenForId = null;
        this.popover.hidden = true;
      }
    }

    if (this.items.length === 0) {
      this.showSnackbar('请先在图片上框选或点选至少一处批注');
      return;
    }

    const emptyIdx = this.items.findIndex((it) => !it.note.trim());
    if (emptyIdx !== -1) {
      this.openPopover(this.items[emptyIdx]!.id);
      this.showSnackbar(`请先填写 #${emptyIdx + 1} 的批注内容`);
      return;
    }

    this.isSubmitting = true;
    this.updateActionsState();
    try {
      const clean = await extractCleanPngBase64(this.imgEl, this.options.src);
      const payload: SubmitImageBatchRequest = {
        mode: 'image',
        context: {
          source: 'file',
          sourceLabel: this.options.alt || 'chat-image.png',
          width: clean.width,
          height: clean.height,
          dpr: window.devicePixelRatio || 1,
        },
        items: this.items.map((item) => ({
          note: item.note.trim(),
          target: {
            kind: 'image',
            shape: item.shape,
            px: item.px,
            norm: normalizeRect(item.px, clean.width, clean.height),
          },
        })),
        originalImageBase64: clean.base64,
      };

      const res = await fetch(`${API_BASE}/batches`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { ok?: boolean; markdown?: string; error?: string };
      if (!res.ok || !data.ok || !data.markdown) {
        throw new Error(data.error || `提交失败 (HTTP ${res.status})`);
      }

      if (this.options.draftKey) {
        clearImageDraft(this.options.draftKey);
      }
      this.persistDraft();

      const delivered = this.options.bridge.deliver(data.markdown, sendNow);
      this.options.bridge.onBatchSubmitted?.();
      this.options.onSubmitted?.(data.markdown, sendNow);

      if (delivered) {
        this.destroy();
      } else {
        await copyTextSafe(data.markdown);
        this.showSnackbar('已保存批注并写入剪贴板，可直接粘贴到会话输入框');
      }
    } catch (err) {
      this.showSnackbar(err instanceof Error ? err.message : '提交批注失败');
    } finally {
      this.isSubmitting = false;
      if (!this.disposed) this.updateActionsState();
    }
  }
}

export function openImageAnnotatorModal(options: OpenImageAnnotatorOptions): () => void {
  const session = new InLightboxAnnotatorSession(options);
  return () => session.destroy();
}

export function installLightboxEnhancer(bridge: LightboxComposerBridge): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }

  let activeLightbox: HTMLElement | null = null;
  let triggerDock: HTMLDivElement | null = null;
  let triggerBtn: HTMLButtonElement | null = null;
  let activeSession: InLightboxAnnotatorSession | null = null;

  const removeTrigger = () => {
    if (triggerDock) {
      triggerDock.remove();
      triggerDock = null;
      triggerBtn = null;
    }
  };

  const updateTriggerLabel = (src: string) => {
    if (!triggerBtn) return;
    const draftCount = getImageDraft(src).length;
    const labelSpan = triggerBtn.querySelector('.p2a-lb-trigger-label');
    if (labelSpan) {
      labelSpan.textContent = draftCount > 0 ? `继续批注 (${draftCount})` : '框选批注';
    }
  };

  const launchAnnotator = (match: HTMLElement, tool: 'box' | 'point' = 'box') => {
    const latestInfo = extractLightboxImageInfo(match);
    if (!latestInfo || activeSession) return;
    if (triggerDock) triggerDock.hidden = true;
    activeSession = new InLightboxAnnotatorSession(
      {
        src: latestInfo.src,
        alt: latestInfo.alt,
        draftKey: latestInfo.src,
        bridge,
        onSubmitted: () => {
          latestInfo.closeBtn?.click();
        },
        onClosed: () => {
          activeSession = null;
          if (triggerDock && activeLightbox && document.body.contains(activeLightbox)) {
            updateTriggerLabel(latestInfo.src);
            triggerDock.hidden = false;
          }
        },
      },
      tool,
      {
        width: latestInfo.img.naturalWidth || latestInfo.img.width || 800,
        height: latestInfo.img.naturalHeight || latestInfo.img.height || 600,
      },
    );
  };

  const onLightboxShortcut = (e: KeyboardEvent) => {
    if (!activeLightbox || activeSession || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target;
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) return;
    const lower = e.key.toLowerCase();
    if (lower === 'b') {
      e.preventDefault();
      e.stopPropagation();
      launchAnnotator(activeLightbox, 'box');
    } else if (lower === 'p') {
      e.preventDefault();
      e.stopPropagation();
      launchAnnotator(activeLightbox, 'point');
    }
  };

  const syncWithDom = () => {
    if (activeLightbox && !document.body.contains(activeLightbox)) {
      activeLightbox = null;
      removeTrigger();
      activeSession?.destroy();
      activeSession = null;
    }

    if (activeLightbox) return;

    const children = Array.from(document.body.children);
    const match = children.find((node) => isDshImageLightboxNode(node));
    if (!match || !(match instanceof HTMLElement)) return;

    const info = extractLightboxImageInfo(match);
    if (!info) return;

    activeLightbox = match;
    const dock = document.createElement('div');
    dock.className = 'p2a-lb-trigger-dock p2a-dsh-theme';
    dock.setAttribute('data-p2a-lightbox-trigger', '1');

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'p2a-lb-trigger';
    pill.title = '在原图上框选并填写文字指令（原图保持干净，坐标与文字直填输入框）';

    const draftCount = getImageDraft(info.src).length;
    const labelText = draftCount > 0 ? `继续批注 (${draftCount})` : '框选批注';
    pill.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5" stroke="currentColor" stroke-width="2.1"/>' +
      '<circle cx="12" cy="12" r="2.7" fill="currentColor"/>' +
      '<path d="M12 6.5v2M12 15.5v2M6.5 12h2M15.5 12h2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' +
      '</svg>' +
      `<span class="p2a-lb-trigger-label">${labelText}</span>` +
      '<span class="p2a-lb-trigger-kbd">B</span>';

    const subHint = document.createElement('div');
    subHint.className = 'p2a-lb-trigger-hint';
    subHint.textContent = '拖拽画框或按 B / P 标记，不涂鸦原图';

    pill.addEventListener('mousedown', (e) => e.stopPropagation());
    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      launchAnnotator(match, 'box');
    });

    dock.append(pill, subHint);
    document.body.appendChild(dock);
    triggerDock = dock;
    triggerBtn = pill;
  };

  window.addEventListener('keydown', onLightboxShortcut, false);
  const observer = new MutationObserver(() => syncWithDom());
  observer.observe(document.body, { childList: true });
  syncWithDom();

  return () => {
    window.removeEventListener('keydown', onLightboxShortcut, false);
    observer.disconnect();
    removeTrigger();
    activeSession?.destroy();
    activeSession = null;
    activeLightbox = null;
  };
}
