import { normalizeRect, type RectPx, type SubmitImageBatchRequest } from '@point2ai/protocol';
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
  type ViewportTransform,
} from '../../../annotator/src/geometry';
import {
  extractLightboxImageInfo,
  isDshImageLightboxNode,
  type LightboxImageInfo,
} from './lightbox-utils';

export interface LightboxComposerBridge {
  deliver: (markdown: string, sendNow: boolean) => boolean;
  onBatchSubmitted?: () => void;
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

async function extractCleanPngBase64(img: HTMLImageElement, src: string): Promise<{ base64: string; width: number; height: number }> {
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
    // Fallback if img element is tainted by cross-origin headers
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
  private readonly btnUndo: HTMLButtonElement;
  private readonly btnClear: HTMLButtonElement;
  private readonly btnFill: HTMLButtonElement;
  private readonly btnSend: HTMLButtonElement;
  private readonly boxBtn: HTMLButtonElement;
  private readonly pointBtn: HTMLButtonElement;
  private readonly snackbar: HTMLDivElement;

  private naturalWidth: number;
  private naturalHeight: number;
  private transform: ViewportTransform = { panX: 0, panY: 0, scale: 1 };
  private tool: 'box' | 'point' = 'box';
  private items: LocalItem[] = [];
  private undoStack: LocalItem[][] = [];
  private selectedId: string | null = null;
  private popoverOpenForId: string | null = null;
  private editingOriginalNote = '';
  private activeDrag: ActiveDrag = { kind: 'none' };
  private spacePressed = false;
  private isSubmitting = false;
  private snackbarTimer: number | undefined;
  private disposed = false;

  constructor(
    private readonly info: LightboxImageInfo,
    private readonly bridge: LightboxComposerBridge,
    private readonly onClosed: () => void,
  ) {
    this.naturalWidth = info.img.naturalWidth || info.img.width || 800;
    this.naturalHeight = info.img.naturalHeight || info.img.height || 600;

    this.root = document.createElement('div');
    this.root.className = 'p2a-lb-root p2a-dsh-theme';
    this.root.setAttribute('data-p2a-lightbox-root', '1');
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'point2ai 图片原地批注');

    const topBar = document.createElement('header');
    topBar.className = 'p2a-lb-topbar';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'p2a-lb-group';
    const title = document.createElement('span');
    title.className = 'p2a-lb-brand';
    title.textContent = 'point2ai · 图片原地批注';
    this.metaBadge = document.createElement('span');
    this.metaBadge.className = 'p2a-lb-pill';
    this.metaBadge.textContent = `${this.naturalWidth}×${this.naturalHeight}`;
    const cleanBadge = document.createElement('span');
    cleanBadge.className = 'p2a-lb-pill is-clean';
    cleanBadge.textContent = '原图零涂鸦';
    leftGroup.append(title, this.metaBadge, cleanBadge);

    const centerGroup = document.createElement('div');
    centerGroup.className = 'p2a-lb-group';

    const seg = document.createElement('div');
    seg.className = 'p2a-lb-seg';
    this.boxBtn = document.createElement('button');
    this.boxBtn.type = 'button';
    this.boxBtn.className = 'p2a-lb-seg-btn is-active';
    this.boxBtn.textContent = '框选 Box';
    this.boxBtn.addEventListener('click', () => this.setTool('box'));

    this.pointBtn = document.createElement('button');
    this.pointBtn.type = 'button';
    this.pointBtn.className = 'p2a-lb-seg-btn';
    this.pointBtn.textContent = '点选 Point';
    this.pointBtn.addEventListener('click', () => this.setTool('point'));
    seg.append(this.boxBtn, this.pointBtn);

    const zoomOut = document.createElement('button');
    zoomOut.type = 'button';
    zoomOut.className = 'p2a-dsh-btn';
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
    zoomIn.className = 'p2a-dsh-btn';
    zoomIn.textContent = '+';
    zoomIn.title = '放大';
    zoomIn.addEventListener('click', () => this.zoomBy(1.25));

    this.btnUndo = document.createElement('button');
    this.btnUndo.type = 'button';
    this.btnUndo.className = 'p2a-dsh-btn';
    this.btnUndo.textContent = '撤销';
    this.btnUndo.disabled = true;
    this.btnUndo.addEventListener('click', () => this.undo());

    this.btnClear = document.createElement('button');
    this.btnClear.type = 'button';
    this.btnClear.className = 'p2a-dsh-btn';
    this.btnClear.textContent = '清空';
    this.btnClear.disabled = true;
    this.btnClear.addEventListener('click', () => this.clearAll());

    centerGroup.append(seg, zoomOut, this.zoomBadge, zoomIn, this.btnUndo, this.btnClear);

    const rightGroup = document.createElement('div');
    rightGroup.className = 'p2a-lb-group';

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'p2a-dsh-btn';
    btnCancel.textContent = '返回预览';
    btnCancel.addEventListener('click', () => this.destroy());

    this.btnFill = document.createElement('button');
    this.btnFill.type = 'button';
    this.btnFill.className = 'p2a-dsh-btn p2a-dsh-btn-primary';
    this.btnFill.textContent = `填入输入框 (${SUBMIT_SHORTCUT})`;
    this.btnFill.disabled = true;
    this.btnFill.addEventListener('click', () => void this.submit(false));

    this.btnSend = document.createElement('button');
    this.btnSend.type = 'button';
    this.btnSend.className = 'p2a-dsh-btn p2a-dsh-btn-tonal';
    this.btnSend.textContent = '填入并发送';
    this.btnSend.disabled = true;
    this.btnSend.addEventListener('click', () => void this.submit(true));

    rightGroup.append(btnCancel, this.btnFill, this.btnSend);
    topBar.append(leftGroup, centerGroup, rightGroup);

    this.viewport = document.createElement('div');
    this.viewport.className = 'p2a-lb-viewport';

    this.stageTransform = document.createElement('div');
    this.stageTransform.className = 'p2a-lb-transform';

    this.imgEl = document.createElement('img');
    this.imgEl.className = 'p2a-lb-image';
    this.imgEl.src = info.src;
    this.imgEl.alt = info.alt;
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
    popHint.textContent = 'Enter 确认 · Esc 取消';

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

    const hints = document.createElement('div');
    hints.className = 'p2a-lb-hints';
    hints.textContent = `拖拽框选或点击坐标 · Space+拖拽平移 · 滚轮缩放 · ${SUBMIT_SHORTCUT} 提交并填入输入框`;

    this.snackbar = document.createElement('div');
    this.snackbar.className = 'p2a-lb-snackbar';
    this.snackbar.hidden = true;

    this.viewport.append(
      this.stageTransform,
      this.overlayLayer,
      this.popover,
      hints,
      this.snackbar,
    );
    this.root.append(topBar, this.viewport);
    document.body.appendChild(this.root);

    this.bindEvents();
    requestAnimationFrame(() => {
      if (!this.disposed) this.fitToViewport();
    });
  }

  private readonly onKeyDownCapture = (e: KeyboardEvent): void => {
    if (this.disposed) return;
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
      if (this.popoverOpenForId) {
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
    this.onClosed();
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
      44,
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
    this.updateActionsState();
    this.renderOverlay();
  }

  private deleteOpenItem(): void {
    if (this.popoverOpenForId) {
      this.deleteItem(this.popoverOpenForId);
    }
  }

  private updateActionsState(): void {
    const count = this.items.length;
    this.btnUndo.disabled = this.undoStack.length === 0;
    this.btnClear.disabled = count === 0;
    this.btnFill.disabled = count === 0 || this.isSubmitting;
    this.btnSend.disabled = count === 0 || this.isSubmitting;
    this.btnFill.textContent =
      count > 0 ? `填入输入框 (${count}) ${SUBMIT_SHORTCUT}` : `填入输入框 (${SUBMIT_SHORTCUT})`;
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
      margin: 12,
      gap: 14,
    });
    this.popover.style.left = `${Math.round(pos.x)}px`;
    this.popover.style.top = `${Math.round(pos.y)}px`;
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.disposed) return;
    if (e.target instanceof Element && e.target.closest('.p2a-lb-popover')) return;

    if (e.button === 1 || (e.button === 0 && this.spacePressed)) {
      e.preventDefault();
      this.activeDrag = {
        kind: 'pan',
        startClient: { x: e.clientX, y: e.clientY },
        startPanX: this.transform.panX,
        startPanY: this.transform.panY,
      };
      return;
    }
    if (e.button !== 0) return;

    this.commitOrDiscardOpenPopover();

    const target = e.target instanceof HTMLElement ? e.target : null;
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
        this.renderOverlay();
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
        this.renderOverlay();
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
      if (Math.hypot(e.clientX - drag.startClient.x, e.clientY - drag.startClient.y) >= 3) {
        drag.moved = true;
      }
      item.px = moveRect(drag.initialRect, imgPt.x - drag.startImg.x, imgPt.y - drag.startImg.y, this.bounds());
      this.renderOverlay();
      return;
    }

    if (drag.kind === 'move-point') {
      if (Math.hypot(e.clientX - drag.startClient.x, e.clientY - drag.startClient.y) >= 3) {
        drag.moved = true;
      }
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

    if ((drag.kind === 'move-box' || drag.kind === 'move-point') && !drag.moved) {
      this.openPopover(drag.id);
    }
  };

  private renderOverlay(): void {
    const frag = document.createDocumentFragment();

    this.items.forEach((item, idx) => {
      const displayIdx = idx + 1;
      const isSelected = item.id === this.selectedId;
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
      const clean = await extractCleanPngBase64(this.imgEl, this.info.src);
      const payload: SubmitImageBatchRequest = {
        mode: 'image',
        context: {
          source: 'file',
          sourceLabel: this.info.alt || 'chat-image.png',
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

      const delivered = this.bridge.deliver(data.markdown, sendNow);
      this.bridge.onBatchSubmitted?.();

      if (delivered) {
        this.destroy();
        this.info.closeBtn?.click();
      } else {
        await navigator.clipboard?.writeText?.(data.markdown).catch(() => undefined);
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

export function installLightboxEnhancer(bridge: LightboxComposerBridge): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }

  let activeLightbox: HTMLElement | null = null;
  let triggerPill: HTMLButtonElement | null = null;
  let activeSession: InLightboxAnnotatorSession | null = null;

  const removeTrigger = () => {
    if (triggerPill) {
      triggerPill.remove();
      triggerPill = null;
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
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'p2a-lb-trigger p2a-dsh-theme';
    pill.setAttribute('data-p2a-lightbox-trigger', '1');
    pill.title = '在原图上框选并填写文字指令（不污染原图，坐标与文字直接填入输入框）';
    pill.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5" stroke="currentColor" stroke-width="2"/>' +
      '<circle cx="12" cy="12" r="2.6" fill="currentColor"/>' +
      '</svg><span>✦ 框选批注</span>';

    pill.addEventListener('mousedown', (e) => e.stopPropagation());
    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      const latestInfo = extractLightboxImageInfo(match);
      if (!latestInfo || activeSession) return;
      pill.hidden = true;
      activeSession = new InLightboxAnnotatorSession(latestInfo, bridge, () => {
        activeSession = null;
        if (triggerPill && activeLightbox && document.body.contains(activeLightbox)) {
          triggerPill.hidden = false;
        }
      });
    });

    document.body.appendChild(pill);
    triggerPill = pill;
  };

  const observer = new MutationObserver(() => syncWithDom());
  observer.observe(document.body, { childList: true });
  syncWithDom();

  return () => {
    observer.disconnect();
    removeTrigger();
    activeSession?.destroy();
    activeSession = null;
    activeLightbox = null;
  };
}
