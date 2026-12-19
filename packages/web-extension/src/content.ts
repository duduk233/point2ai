import {
  createOverlayId,
  describeDisplacement,
  validatePushOverlayRequest,
  type AgentOverlayPayload,
  type RectPx,
  type SubmitWebBatchRequest,
  type WebElementReference,
  type WebMoveIntent,
  type WebTarget,
} from '@point2ai/protocol';
import { AiOverlayController, type AiOverlayReplyContext } from './ai-overlay.js';
import type {
  CaptureScreenshotResponse,
  ExtensionMessage,
  HubHealthResponse,
  OverlayActionResponse,
  SubmitBatchMessageResponse,
  ToggleResponse,
} from './messages.js';
import {
  createEmptyOverlayRefs,
  createOverlayHost,
} from './overlay-dom.js';
import {
  copyTextToClipboard,
  ensurePageProbeScript,
  ensureWebMcpScript,
  mountCursorStyle,
  nextAnimationFrame,
  probeElementSourceLocation,
  unmountCursorStyle,
} from './page-bridge.js';
import { WEBMCP_REQUEST_EVENT, WEBMCP_RESPONSE_EVENT } from './webmcp.js';
import {
  computeUnionRect,
  findElementsInRegion,
  normalizeDragRect,
} from './region.js';
import {
  buildBreadcrumb,
  buildCssSelector,
  extractAttributes,
  extractComputedStyles,
  extractTextPreview,
  renderWebBatchMarkdownFallback,
  renderWebBatchMarkdownPreview,
  sanitizeOuterHtml,
} from './selector.js';
import {
  type Point2D,
  computeHoverPillPosition,
  computePopoverPosition,
  getSubmitShortcutLabel,
  isMacOs,
  isRectOutsideViewport,
  resolvePinPosition,
} from './utils.js';

type PickerToolMode = 'box' | 'arrow' | 'element';

const WEB_SVG_NS = 'http://www.w3.org/2000/svg';

interface DragState {
  mode: 'box' | 'arrow';
  sourceEl?: Element | null;
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  active: boolean;
}

interface AnnotatedItemDraft {
  id: string;
  element: Element;
  elements: Element[];
  selectionRect?: RectPx;
  move?: WebMoveIntent;
  scrollAtCapture?: Point2D;
  note: string;
  confirmed: boolean;
  target: WebTarget;
}

interface ItemDomNodes {
  box: HTMLDivElement;
  arrowSvg: SVGSVGElement;
  pin: HTMLButtonElement;
  pinNumEl: HTMLSpanElement;
  pinTipEl: HTMLSpanElement;
  pinPos: Point2D;
  visible: boolean;
}

interface ContentWindow extends Window {
  __POINT2AI_CONTENT_INITIALIZED__?: boolean;
}

const IS_MAC = isMacOs();
const SUBMIT_SHORTCUT_LABEL = getSubmitShortcutLabel(IS_MAC);

class Point2AiOverlay {
  private active = false;
  private toolMode: PickerToolMode = 'box';
  private submitting = false;
  private attachScreenshot = true;
  private items: AnnotatedItemDraft[] = [];
  private itemNodes = new Map<string, ItemDomNodes>();
  private activeItemId: string | null = null;
  private listOpen = false;
  private moreOpen = false;
  private previewOpen = false;
  private previewTab: 'prompt' | 'summary' = 'prompt';
  private hoveredEl: Element | null = null;
  private hoveredItemId: string | null = null;
  private focusedRefEl: Element | null = null;
  private previewParentEl: Element | null = null;
  private dragState: DragState | null = null;
  private dragMatchedEls: Element[] = [];
  private dragRafPending = false;
  private popoverManuallyMoved = false;
  private popoverDrag: {
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
  } | null = null;
  private hudManuallyMoved = false;
  private hudDrag: {
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
  } | null = null;
  private lastEscAt = 0;
  private suppressNextClickUntil = 0;
  private lastMouseX: number | null = null;
  private lastMouseY: number | null = null;
  private hoverRafPending = false;
  private viewportRafPending = false;
  private snackbarTimer: number | null = null;

  private hostEl: HTMLDivElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private rootEl: HTMLDivElement | null = null;
  private viewportGlowEl: HTMLDivElement | null = null;
  private hoverBoxEl: HTMLDivElement | null = null;
  private hoverPillEl: HTMLDivElement | null = null;
  private dragBoxEl: HTMLDivElement | null = null;
  private dragArrowSvgEl: SVGSVGElement | null = null;
  private dragPillEl: HTMLDivElement | null = null;
  private previewMatchesEl: HTMLDivElement | null = null;
  private itemsLayerEl: HTMLDivElement | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private popoverHeaderEl: HTMLDivElement | null = null;
  private popoverBadgeEl: HTMLSpanElement | null = null;
  private popoverChipEl: HTMLSpanElement | null = null;
  private popoverParentBtnEl: HTMLButtonElement | null = null;
  private popoverRefChipsEl: HTMLDivElement | null = null;
  private popoverSourceEl: HTMLDivElement | null = null;
  private popoverTextareaEl: HTMLTextAreaElement | null = null;
  private popoverCancelBtn: HTMLButtonElement | null = null;
  private popoverConfirmBtn: HTMLButtonElement | null = null;
  private popoverDeleteBtn: HTMLButtonElement | null = null;
  private hudEl: HTMLDivElement | null = null;
  private hudDragEl: HTMLSpanElement | null = null;
  private hudProgressiveEl: HTMLDivElement | null = null;
  private moreBtnEl: HTMLButtonElement | null = null;
  private moreMenuEl: HTMLDivElement | null = null;
  private modeBoxBtnEl: HTMLButtonElement | null = null;
  private modeArrowBtnEl: HTMLButtonElement | null = null;
  private modeElementBtnEl: HTMLButtonElement | null = null;
  private listToggleBtnEl: HTMLButtonElement | null = null;
  private listDropdownEl: HTMLDivElement | null = null;
  private listItemsEl: HTMLDivElement | null = null;
  private screenshotCheckboxEl: HTMLInputElement | null = null;
  private clearBtnEl: HTMLButtonElement | null = null;
  private hudClearBtnEl: HTMLButtonElement | null = null;
  private previewBtnEl: HTMLButtonElement | null = null;
  private copyBtnEl: HTMLButtonElement | null = null;
  private submitBtnEl: HTMLButtonElement | null = null;
  private exitBtnEl: HTMLButtonElement | null = null;
  private previewBackdropEl: HTMLDivElement | null = null;
  private previewTabPromptEl: HTMLButtonElement | null = null;
  private previewTabSummaryEl: HTMLButtonElement | null = null;
  private previewCodeEl: HTMLPreElement | null = null;
  private previewSummaryEl: HTMLDivElement | null = null;
  private previewBackBtnEl: HTMLButtonElement | null = null;
  private previewCopyBtnEl: HTMLButtonElement | null = null;
  private previewSubmitBtnEl: HTMLButtonElement | null = null;
  private snackbarEl: HTMLDivElement | null = null;

  toggle(initialMode?: PickerToolMode, forceOpen = false): boolean {
    if (initialMode) {
      this.toolMode = initialMode;
    }
    if (this.active) {
      if (forceOpen) {
        this.renderAll();
        return true;
      }
      this.exitPicker();
    } else {
      this.activate();
    }
    return this.active;
  }

  annotateContextTarget(target: Element | null, capturedAt: number): boolean {
    this.toolMode = 'element';
    if (!this.active) {
      this.activate();
    } else {
      this.renderAll();
    }

    const fresh =
      target &&
      target.isConnected &&
      Date.now() - capturedAt < 15_000 &&
      target !== this.hostEl &&
      !this.hostEl?.contains(target) &&
      target.tagName !== 'HTML';

    if (fresh) {
      this.selectElement(target);
      return true;
    }

    this.showSnackbar('已进入元素点选模式，点击目标元素即可批注');
    return true;
  }

  isInsideOverlay(node: Node | null): boolean {
    if (!node || !this.hostEl) return false;
    return node === this.hostEl || this.hostEl.contains(node);
  }

  private ensureHost(): void {
    if (this.hostEl && this.shadowRoot && this.hostEl.isConnected) {
      return;
    }

    Object.assign(this, createOverlayHost(SUBMIT_SHORTCUT_LABEL));
    this.bindUiEvents();
  }

  private bindUiEvents(): void {
    this.popoverHeaderEl?.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.popoverEl || !this.popoverHeaderEl) return;
      if (e.target instanceof Element && e.target.closest('button')) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = this.popoverEl.getBoundingClientRect();
      this.popoverDrag = {
        startX: e.clientX,
        startY: e.clientY,
        origLeft: rect.left,
        origTop: rect.top,
      };
      this.popoverHeaderEl.classList.add('is-dragging');
    });

    this.popoverParentBtnEl?.addEventListener('click', () => {
      this.stepActiveItemToParent();
    });

    this.popoverParentBtnEl?.addEventListener('mouseenter', () => {
      if (!this.activeItemId) return;
      const item = this.items.find((i) => i.id === this.activeItemId);
      if (item && item.elements.length === 1 && this.canStepToParent(item.element)) {
        this.previewParentEl = item.element.parentElement;
        this.renderMatchHighlights();
      }
    });

    this.popoverParentBtnEl?.addEventListener('mouseleave', () => {
      if (this.previewParentEl) {
        this.previewParentEl = null;
        this.renderMatchHighlights();
      }
    });

    this.popoverConfirmBtn?.addEventListener('click', () => {
      this.confirmActivePopover();
    });

    this.popoverCancelBtn?.addEventListener('click', () => {
      this.cancelActivePopover();
    });

    this.popoverDeleteBtn?.addEventListener('click', () => {
      if (this.activeItemId) {
        this.deleteItem(this.activeItemId);
      }
    });

    this.popoverTextareaEl?.addEventListener('input', () => {
      this.syncConfirmButtonLabel();
      this.renderHud();
    });

    this.modeBoxBtnEl?.addEventListener('click', () => {
      this.setToolMode('box');
    });

    this.modeArrowBtnEl?.addEventListener('click', () => {
      this.setToolMode('arrow');
    });

    this.modeElementBtnEl?.addEventListener('click', () => {
      this.setToolMode('element');
    });

    this.popoverTextareaEl?.addEventListener('keydown', (e) => {
      e.stopPropagation();

      if (this.isSubmitShortcut(e)) {
        e.preventDefault();
        void this.submitAll();
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        this.cancelActivePopover();
        return;
      }

      if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.isComposing &&
        e.keyCode !== 229
      ) {
        e.preventDefault();
        this.confirmActivePopover();
      }
    });

    this.popoverTextareaEl?.addEventListener('keyup', (e) => {
      e.stopPropagation();
    });

    this.popoverTextareaEl?.addEventListener('keypress', (e) => {
      e.stopPropagation();
    });

    this.screenshotCheckboxEl?.addEventListener('change', () => {
      this.attachScreenshot = Boolean(this.screenshotCheckboxEl?.checked);
      if (this.previewOpen) {
        this.refreshPreviewContent();
      }
    });

    this.hudDragEl?.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.hudEl) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = this.hudEl.getBoundingClientRect();
      this.hudDrag = {
        startX: e.clientX,
        startY: e.clientY,
        origLeft: rect.left,
        origTop: rect.top,
      };
      this.hudEl.classList.add('is-dragging');
    });

    this.moreBtnEl?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleMoreMenu();
    });

    this.listToggleBtnEl?.addEventListener('click', () => {
      if (this.items.length === 0) return;
      this.toggleMoreMenu(false);
      this.toggleListDropdown();
    });

    this.clearBtnEl?.addEventListener('click', () => {
      this.toggleMoreMenu(false);
      this.clearAllItems(true);
    });

    this.hudClearBtnEl?.addEventListener('click', () => {
      this.toggleMoreMenu(false);
      this.clearAllItems(true);
    });

    this.previewBtnEl?.addEventListener('click', () => {
      this.toggleMoreMenu(false);
      this.openPreviewModal();
    });

    this.copyBtnEl?.addEventListener('click', () => {
      this.toggleMoreMenu(false);
      void this.copyLivePrompt();
    });

    this.submitBtnEl?.addEventListener('click', () => {
      void this.submitAll();
    });

    this.exitBtnEl?.addEventListener('click', () => {
      this.exitPicker();
    });

    this.previewBackdropEl?.addEventListener('click', (e) => {
      if (e.target === this.previewBackdropEl) {
        this.closePreviewModal();
      }
    });

    this.previewTabPromptEl?.addEventListener('click', () => {
      this.switchPreviewTab('prompt');
    });

    this.previewTabSummaryEl?.addEventListener('click', () => {
      this.switchPreviewTab('summary');
    });

    this.previewBackBtnEl?.addEventListener('click', () => {
      this.closePreviewModal();
    });

    this.previewCopyBtnEl?.addEventListener('click', () => {
      void this.copyLivePrompt();
    });

    this.previewSubmitBtnEl?.addEventListener('click', () => {
      this.closePreviewModal();
      void this.submitAll();
    });
  }

  private isSubmitShortcut(event: KeyboardEvent): boolean {
    if (event.key !== 'Enter' || event.altKey || event.shiftKey) return false;
    return IS_MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  }

  private setToolMode(mode: PickerToolMode): void {
    if (this.toolMode === mode) return;
    this.toolMode = mode;
    this.resetDragState();
    this.renderToolMode();
    this.renderHud();
  }

  private renderToolMode(): void {
    this.modeBoxBtnEl?.classList.toggle('is-active', this.toolMode === 'box');
    this.modeArrowBtnEl?.classList.toggle('is-active', this.toolMode === 'arrow');
    this.modeElementBtnEl?.classList.toggle('is-active', this.toolMode === 'element');
  }

  private resetDragState(): void {
    this.dragState = null;
    this.dragMatchedEls = [];
    this.dragRafPending = false;
    if (this.dragBoxEl) this.dragBoxEl.style.display = 'none';
    if (this.dragArrowSvgEl) {
      this.dragArrowSvgEl.style.display = 'none';
      this.dragArrowSvgEl.replaceChildren();
    }
    if (this.dragPillEl) this.dragPillEl.style.display = 'none';
    this.renderMatchHighlights();
  }

  private activate(): void {
    if (this.active) return;
    this.active = true;
    this.ensureHost();
    ensurePageProbeScript();
    mountCursorStyle();

    if (this.snackbarTimer !== null) {
      window.clearTimeout(this.snackbarTimer);
      this.snackbarTimer = null;
    }
    this.snackbarEl?.classList.remove('show');

    if (this.hudEl) this.hudEl.style.display = 'flex';
    if (this.viewportGlowEl) this.viewportGlowEl.style.display = 'block';
    if (this.itemsLayerEl) this.itemsLayerEl.style.display = 'block';
    if (this.screenshotCheckboxEl) {
      this.screenshotCheckboxEl.checked = this.attachScreenshot;
    }
    this.renderToolMode();

    document.addEventListener('pointerdown', this.handleDocumentPointerDown, true);
    document.addEventListener('pointermove', this.handleDocumentPointerMove, true);
    document.addEventListener('pointerup', this.handleDocumentPointerUp, true);
    document.addEventListener('pointercancel', this.handleDocumentPointerCancel, true);
    document.addEventListener('mousedown', this.handlePointerBlock, true);
    document.addEventListener('mouseup', this.handlePointerBlock, true);
    document.addEventListener('touchstart', this.handlePointerBlock, {
      capture: true,
      passive: false,
    });
    document.addEventListener('click', this.handleDocumentClick, true);
    document.addEventListener('keydown', this.handleKeyDown, true);
    document.addEventListener('keyup', this.handleKeyUp, true);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('scroll', this.handleViewportChange, true);
    window.addEventListener('resize', this.handleViewportChange, true);

    document.dispatchEvent(new CustomEvent('point2ai:picker-state', { detail: { active: true } }));
    this.renderAll();
  }

  private exitPicker(): void {
    if (this.activeItemId) {
      this.cancelActivePopover();
    }

    const confirmedCount = this.items.filter((i) => i.confirmed).length;
    if (confirmedCount > 0) {
      this.deactivate(true);
      this.showSnackbar(`已暂存 ${confirmedCount} 条批注，按快捷键可继续编辑`, 3800, () => {
        if (!this.active) this.destroyHost();
      });
      return;
    }

    this.deactivate(false);
  }

  private deactivate(keepSnackbar = false): void {
    this.active = false;
    this.hoveredEl = null;
    this.hoveredItemId = null;
    this.focusedRefEl = null;
    this.previewParentEl = null;
    this.activeItemId = null;
    this.lastMouseX = null;
    this.lastMouseY = null;
    this.hoverRafPending = false;
    this.viewportRafPending = false;
    this.hudDrag = null;
    this.hudManuallyMoved = false;
    this.lastEscAt = 0;
    this.rootEl?.classList.remove('is-peeking');
    this.resetDragState();

    unmountCursorStyle();
    document.dispatchEvent(new CustomEvent('point2ai:picker-state', { detail: { active: false } }));

    document.removeEventListener('pointerdown', this.handleDocumentPointerDown, true);
    document.removeEventListener('pointermove', this.handleDocumentPointerMove, true);
    document.removeEventListener('pointerup', this.handleDocumentPointerUp, true);
    document.removeEventListener('pointercancel', this.handleDocumentPointerCancel, true);
    document.removeEventListener('mousedown', this.handlePointerBlock, true);
    document.removeEventListener('mouseup', this.handlePointerBlock, true);
    document.removeEventListener('touchstart', this.handlePointerBlock, true);
    document.removeEventListener('click', this.handleDocumentClick, true);
    document.removeEventListener('keydown', this.handleKeyDown, true);
    document.removeEventListener('keyup', this.handleKeyUp, true);
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('scroll', this.handleViewportChange, true);
    window.removeEventListener('resize', this.handleViewportChange, true);

    if (this.hoverBoxEl) this.hoverBoxEl.style.display = 'none';
    if (this.hoverPillEl) this.hoverPillEl.style.display = 'none';
    if (this.popoverEl) this.popoverEl.classList.remove('open');
    this.toggleListDropdown(false);
    this.toggleMoreMenu(false);
    this.closePreviewModal();

    if (keepSnackbar) {
      if (this.hudEl) this.hudEl.style.display = 'none';
      if (this.viewportGlowEl) this.viewportGlowEl.style.display = 'none';
      if (this.itemsLayerEl) this.itemsLayerEl.style.display = 'none';
      if (this.previewMatchesEl) this.previewMatchesEl.replaceChildren();
      return;
    }

    if (this.snackbarTimer !== null) {
      window.clearTimeout(this.snackbarTimer);
      this.snackbarTimer = null;
    }
    this.destroyHost();
  }

  private destroyHost(): void {
    this.itemNodes.clear();
    this.hostEl?.remove();
    Object.assign(this, createEmptyOverlayRefs());
  }

  private isInsideHost(event: Event): boolean {
    if (!this.hostEl) return false;
    if (typeof event.composedPath === 'function' && event.composedPath().includes(this.hostEl)) {
      return true;
    }
    return event.target instanceof Node && this.hostEl.contains(event.target);
  }

  private pickTargetAt(clientX: number, clientY: number): Element | null {
    const candidates = document.elementsFromPoint(clientX, clientY);
    return (
      candidates.find(
        (el) => el !== this.hostEl && el.tagName !== 'HTML' && !this.hostEl?.contains(el),
      ) ?? null
    );
  }

  private handlePointerBlock = (event: Event): void => {
    if (!this.active) return;
    if (this.isInsideHost(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };

  private handleDocumentPointerDown = (event: PointerEvent): void => {
    if (!this.active) return;
    if (this.isInsideHost(event)) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    if (this.previewOpen || event.button !== 0) return;

    if (this.toolMode === 'box') {
      this.dragState = {
        mode: 'box',
        startX: event.clientX,
        startY: event.clientY,
        curX: event.clientX,
        curY: event.clientY,
        active: false,
      };
    } else if (this.toolMode === 'arrow') {
      this.dragState = {
        mode: 'arrow',
        sourceEl: this.pickTargetAt(event.clientX, event.clientY),
        startX: event.clientX,
        startY: event.clientY,
        curX: event.clientX,
        curY: event.clientY,
        active: false,
      };
    }
  };

  private handleDocumentPointerMove = (event: PointerEvent): void => {
    if (!this.active) return;

    if (this.hudDrag && this.hudEl) {
      event.preventDefault();
      event.stopPropagation();
      this.hudManuallyMoved = true;
      const hudW = this.hudEl.offsetWidth || 320;
      const hudH = this.hudEl.offsetHeight || 40;
      const maxLeft = Math.max(12, window.innerWidth - hudW - 12);
      const maxTop = Math.max(12, window.innerHeight - hudH - 12);
      const nextLeft = Math.max(
        12,
        Math.min(maxLeft, this.hudDrag.origLeft + (event.clientX - this.hudDrag.startX)),
      );
      const nextTop = Math.max(
        12,
        Math.min(maxTop, this.hudDrag.origTop + (event.clientY - this.hudDrag.startY)),
      );
      this.hudEl.style.transform = 'none';
      this.hudEl.style.bottom = 'auto';
      this.hudEl.style.left = `${Math.round(nextLeft)}px`;
      this.hudEl.style.top = `${Math.round(nextTop)}px`;
      this.positionHudDropdowns();
      return;
    }

    if (this.popoverDrag && this.popoverEl) {
      event.preventDefault();
      event.stopPropagation();
      this.popoverManuallyMoved = true;
      const popW = this.popoverEl.offsetWidth || 348;
      const popH = this.popoverEl.offsetHeight || 220;
      const maxLeft = Math.max(12, window.innerWidth - popW - 12);
      const maxTop = Math.max(12, window.innerHeight - this.getHudReserveHeight() - popH);
      const nextLeft = Math.max(
        12,
        Math.min(maxLeft, this.popoverDrag.origLeft + (event.clientX - this.popoverDrag.startX)),
      );
      const nextTop = Math.max(
        12,
        Math.min(maxTop, this.popoverDrag.origTop + (event.clientY - this.popoverDrag.startY)),
      );
      this.popoverEl.style.left = `${nextLeft}px`;
      this.popoverEl.style.top = `${nextTop}px`;
      return;
    }

    if (this.dragState) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      this.dragState.curX = event.clientX;
      this.dragState.curY = event.clientY;

      if (!this.dragState.active) {
        const dist = Math.hypot(
          this.dragState.curX - this.dragState.startX,
          this.dragState.curY - this.dragState.startY,
        );
        if (dist >= 6) {
          this.dragState.active = true;
          this.hoveredEl = null;
          this.renderHover();
        }
      }

      if (this.dragState.active && !this.dragRafPending) {
        this.dragRafPending = true;
        window.requestAnimationFrame(() => {
          this.dragRafPending = false;
          if (this.active && this.dragState?.active) {
            this.renderDragSelection();
          }
        });
      }
      return;
    }

    if (this.isInsideHost(event)) {
      this.lastMouseX = null;
      this.lastMouseY = null;
      this.hoveredEl = null;
      this.renderHover();
      return;
    }

    this.lastMouseX = event.clientX;
    this.lastMouseY = event.clientY;
    this.hoveredEl = this.pickTargetAt(event.clientX, event.clientY);

    if (!this.hoverRafPending) {
      this.hoverRafPending = true;
      window.requestAnimationFrame(() => {
        this.hoverRafPending = false;
        if (this.active && !this.dragState?.active) {
          this.renderHover();
        }
      });
    }
  };

  private handleDocumentPointerUp = (event: PointerEvent): void => {
    if (!this.active) return;

    if (this.hudDrag) {
      this.hudDrag = null;
      this.hudEl?.classList.remove('is-dragging');
      return;
    }

    if (this.popoverDrag) {
      this.popoverDrag = null;
      this.popoverHeaderEl?.classList.remove('is-dragging');
      return;
    }

    if (!this.dragState) {
      if (!this.isInsideHost(event)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const finished = this.dragState;
    this.resetDragState();
    this.suppressNextClickUntil = Date.now() + 250;

    if (event.button !== 0) return;

    if (finished.mode === 'arrow') {
      const dist = Math.hypot(
        event.clientX - finished.startX,
        event.clientY - finished.startY,
      );
      if (!finished.active || dist < 8) {
        this.showSnackbar('请从待移动元素按住拖拽至目标位置画出移位箭头');
        return;
      }
      const sourceEl = finished.sourceEl ?? this.pickTargetAt(finished.startX, finished.startY);
      if (!sourceEl) {
        this.showSnackbar('箭头起点未命中可移动的网页元素');
        return;
      }
      const destEl = this.pickTargetAt(event.clientX, event.clientY);
      const destinationSelector =
        destEl && destEl !== sourceEl && !sourceEl.contains(destEl)
          ? buildCssSelector(destEl)
          : undefined;
      this.selectElementMove(sourceEl, {
        from: { x: Math.round(finished.startX), y: Math.round(finished.startY) },
        to: { x: Math.round(event.clientX), y: Math.round(event.clientY) },
        ...(destinationSelector ? { destinationSelector } : {}),
      });
      return;
    }

    if (finished.active) {
      const dragRect = normalizeDragRect(
        finished.startX,
        finished.startY,
        event.clientX,
        event.clientY,
      );
      const matched = findElementsInRegion(document, dragRect, this.hostEl);
      this.selectRegion(dragRect, matched);
      return;
    }

    const target = this.pickTargetAt(event.clientX, event.clientY);
    if (target) {
      this.selectElement(target);
    }
  };

  private handleDocumentPointerCancel = (): void => {
    if (this.hudDrag) {
      this.hudDrag = null;
      this.hudEl?.classList.remove('is-dragging');
    }
    if (this.popoverDrag) {
      this.popoverDrag = null;
      this.popoverHeaderEl?.classList.remove('is-dragging');
    }
    if (this.dragState) {
      this.resetDragState();
    }
  };

  private handleDocumentClick = (event: MouseEvent): void => {
    if (!this.active) return;
    if (this.isInsideHost(event)) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    if (Date.now() < this.suppressNextClickUntil) return;
    if (event.button !== 0) return;
    if (this.toolMode === 'arrow') return;

    const target = this.pickTargetAt(event.clientX, event.clientY);
    if (!target) return;

    this.selectElement(target);
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) return;

    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (this.popoverTextareaEl && path.includes(this.popoverTextareaEl)) {
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      const now = Date.now();
      const isDoubleEsc = now - this.lastEscAt <= 350;
      this.lastEscAt = now;

      if (isDoubleEsc) {
        this.exitPicker();
        return;
      }

      if (this.dragState) {
        this.resetDragState();
      } else if (this.previewOpen) {
        this.closePreviewModal();
      } else if (this.moreOpen) {
        this.toggleMoreMenu(false);
      } else if (this.listOpen) {
        this.toggleListDropdown(false);
      } else if (this.activeItemId) {
        this.cancelActivePopover();
      } else {
        this.exitPicker();
      }
      return;
    }

    if (event.code === 'Space' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      this.rootEl?.classList.add('is-peeking');
      return;
    }

    if (this.isSubmitShortcut(event)) {
      event.preventDefault();
      event.stopPropagation();
      void this.submitAll();
      return;
    }

    if (!event.metaKey && !event.ctrlKey && !event.altKey) {
      const lower = event.key.toLowerCase();
      if (lower === 'b') {
        event.preventDefault();
        this.setToolMode('box');
      } else if (lower === 'a') {
        event.preventDefault();
        this.setToolMode('arrow');
      } else if (lower === 'p') {
        event.preventDefault();
        this.setToolMode('element');
      }
    }
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    if (event.code === 'Space') {
      this.rootEl?.classList.remove('is-peeking');
    }
  };

  private handleWindowBlur = (): void => {
    this.rootEl?.classList.remove('is-peeking');
  };

  private handleViewportChange = (): void => {
    if (!this.active || this.viewportRafPending) return;
    this.viewportRafPending = true;
    window.requestAnimationFrame(() => {
      this.viewportRafPending = false;
      if (!this.active) return;

      if (this.lastMouseX !== null && this.lastMouseY !== null) {
        this.hoveredEl = this.pickTargetAt(this.lastMouseX, this.lastMouseY);
      } else {
        this.hoveredEl = null;
      }

      this.renderHover();
      this.renderItems();
      this.renderMatchHighlights();
      this.positionPopover();
    });
  };

  private captureElementReference(el: Element): WebElementReference {
    const rect = el.getBoundingClientRect();
    return {
      selector: buildCssSelector(el),
      breadcrumb: buildBreadcrumb(el),
      tagName: el.tagName.toLowerCase(),
      rect: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        w: Math.max(0, Math.round(rect.width)),
        h: Math.max(0, Math.round(rect.height)),
      },
      textPreview: extractTextPreview(el),
      attributes: extractAttributes(el),
      computedStyles: extractComputedStyles(el),
      outerHtmlSnippet: sanitizeOuterHtml(el, 1200),
      sourceLocation: probeElementSourceLocation(el),
    };
  }

  private captureDraftTarget(
    elements: Element[],
    selectionRect?: RectPx,
    move?: WebMoveIntent,
  ): WebTarget {
    const connected = elements.filter((el) => el.isConnected);
    const activeEls = connected.length > 0 ? connected : elements;
    const refs = activeEls.map((el) => this.captureElementReference(el));
    const primary = refs[0]!;
    const unionRect =
      computeUnionRect(refs.map((r) => r.rect)) ?? selectionRect ?? primary.rect;

    return {
      kind: 'web',
      ...primary,
      rect: unionRect,
      ...(selectionRect ? { selectionRect } : {}),
      ...(refs.length > 1 ? { references: refs } : {}),
      ...(move ? { move } : {}),
    };
  }

  private flushOpenPopoverBeforeSwitch(): void {
    if (!this.activeItemId) return;
    const current = this.items.find((i) => i.id === this.activeItemId);
    const trimmed = this.popoverTextareaEl?.value.trim() ?? '';
    if (trimmed || (current && (current.elements.length > 1 || Boolean(current.move)))) {
      this.confirmActivePopover();
    } else if (current && !current.confirmed) {
      this.items = this.items.filter((i) => i.id !== current.id);
      this.activeItemId = null;
      this.popoverEl?.classList.remove('open');
    } else {
      this.cancelActivePopover();
    }
  }

  private selectElement(el: Element): void {
    if (this.listOpen) {
      this.toggleListDropdown(false);
    }
    this.flushOpenPopoverBeforeSwitch();

    const existing = this.items.find((i) => i.elements.length === 1 && i.element === el);
    if (existing) {
      this.openPopover(existing.id);
      this.renderAll();
      return;
    }

    const draft: AnnotatedItemDraft = {
      id: `item_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      element: el,
      elements: [el],
      note: '',
      confirmed: false,
      target: this.captureDraftTarget([el]),
    };

    this.items.push(draft);
    this.renderItems();
    this.openPopover(draft.id);
    this.renderAll();
  }

  private selectElementMove(el: Element, move: WebMoveIntent): void {
    if (this.listOpen) {
      this.toggleListDropdown(false);
    }
    this.flushOpenPopoverBeforeSwitch();

    const captureScroll = { x: window.scrollX, y: window.scrollY };
    const draft: AnnotatedItemDraft = {
      id: `item_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      element: el,
      elements: [el],
      move,
      scrollAtCapture: captureScroll,
      note: '',
      confirmed: false,
      target: this.captureDraftTarget([el], undefined, move),
    };

    this.items.push(draft);
    this.renderItems();
    this.openPopover(draft.id);
    this.renderAll();
  }

  private selectRegion(selectionRect: RectPx, matched: Element[]): void {
    if (matched.length === 0) {
      this.showSnackbar('框选区域内未命中可引用的网页元素');
      return;
    }

    if (this.listOpen) {
      this.toggleListDropdown(false);
    }
    this.flushOpenPopoverBeforeSwitch();

    const captureScroll = { x: window.scrollX, y: window.scrollY };

    if (matched.length === 1) {
      const singleEl = matched[0]!;
      const existing = this.items.find((i) => i.elements.length === 1 && i.element === singleEl);
      if (existing) {
        existing.selectionRect = selectionRect;
        existing.scrollAtCapture = captureScroll;
        existing.target = this.captureDraftTarget([singleEl], selectionRect);
        this.openPopover(existing.id);
        this.renderAll();
        return;
      }
    }

    const draft: AnnotatedItemDraft = {
      id: `item_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      element: matched[0]!,
      elements: [...matched],
      selectionRect,
      scrollAtCapture: captureScroll,
      note: '',
      confirmed: false,
      target: this.captureDraftTarget(matched, selectionRect),
    };

    this.items.push(draft);
    this.renderItems();
    this.openPopover(draft.id);
    this.renderAll();
  }

  private formatShortElementLabel(el: Element, ref?: WebElementReference): string {
    const comp = ref?.sourceLocation?.componentName;
    if (comp) return `<${comp}>`;
    const tag = el.tagName.toLowerCase();
    if (el.id) return `${tag}#${el.id}`;
    const firstClass = el.classList.length > 0 && el.classList[0] ? `.${el.classList[0]}` : '';
    const txt = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 14);
    return txt ? `${tag}${firstClass} "${txt}"` : `${tag}${firstClass}`;
  }

  private canStepToParent(el: Element): boolean {
    const parent = el.parentElement;
    if (!parent) return false;
    const tag = parent.tagName.toUpperCase();
    return tag !== 'BODY' && tag !== 'HTML';
  }

  private stepActiveItemToParent(): void {
    if (!this.activeItemId) return;
    const item = this.items.find((i) => i.id === this.activeItemId);
    if (!item || item.elements.length !== 1 || !this.canStepToParent(item.element)) return;

    const parent = item.element.parentElement!;
    this.previewParentEl = null;
    this.focusedRefEl = null;
    item.element = parent;
    item.elements = [parent];
    item.selectionRect = undefined;
    if (!item.move) {
      item.scrollAtCapture = undefined;
    }
    item.note = this.popoverTextareaEl?.value ?? item.note;
    item.target = this.captureDraftTarget([parent], undefined, item.move);

    this.openPopover(item.id);
    this.renderAll();
  }

  private removeRefElement(itemId: string, el: Element): void {
    const item = this.items.find((i) => i.id === itemId);
    if (!item || item.elements.length <= 1) return;

    this.focusedRefEl = null;
    item.elements = item.elements.filter((candidate) => candidate !== el);
    item.element = item.elements[0]!;
    item.note = this.popoverTextareaEl?.value ?? item.note;
    item.target = this.captureDraftTarget(item.elements, item.selectionRect);

    this.openPopover(item.id);
    this.renderAll();
  }

  private syncConfirmButtonLabel(): void {
    if (!this.popoverConfirmBtn || !this.popoverTextareaEl) return;
    const hasNote = this.popoverTextareaEl.value.trim().length > 0;
    const activeItem = this.activeItemId
      ? this.items.find((i) => i.id === this.activeItemId)
      : undefined;
    this.popoverConfirmBtn.textContent = hasNote
      ? '确认 (Enter)'
      : activeItem?.move
        ? '确认移位 (Enter)'
        : '仅引用 (Enter)';
  }

  private renderPopoverRefChips(item: AnnotatedItemDraft): void {
    if (!this.popoverRefChipsEl) return;
    this.popoverRefChipsEl.replaceChildren();

    if (item.elements.length <= 1) {
      this.popoverRefChipsEl.hidden = true;
      return;
    }

    this.popoverRefChipsEl.hidden = false;
    item.elements.forEach((el, idx) => {
      const chip = document.createElement('span');
      chip.className = 'p2a-ref-chip';

      const idxBadge = document.createElement('span');
      idxBadge.className = 'p2a-ref-chip-idx';
      idxBadge.textContent = String(idx + 1);

      const ref = item.target.references?.[idx];
      const label = document.createElement('span');
      label.className = 'p2a-ref-chip-label';
      label.textContent = this.formatShortElementLabel(el, ref);
      label.title = ref?.selector || label.textContent;

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'p2a-ref-chip-remove';
      rmBtn.textContent = '×';
      rmBtn.title = '移除此组件引用';
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.removeRefElement(item.id, el);
      });

      chip.addEventListener('mouseenter', () => {
        this.focusedRefEl = el;
        this.renderMatchHighlights();
      });
      chip.addEventListener('mouseleave', () => {
        if (this.focusedRefEl === el) {
          this.focusedRefEl = null;
          this.renderMatchHighlights();
        }
      });

      chip.append(idxBadge, label, rmBtn);
      this.popoverRefChipsEl?.appendChild(chip);
    });
  }

  private openPopover(itemId: string): void {
    const item = this.items.find((i) => i.id === itemId);
    if (!item || !this.popoverEl || !this.popoverTextareaEl) return;

    this.focusedRefEl = null;
    this.previewParentEl = null;
    this.popoverManuallyMoved = false;
    this.popoverDrag = null;
    this.popoverHeaderEl?.classList.remove('is-dragging');
    this.activeItemId = itemId;
    const index = this.items.indexOf(item) + 1;

    if (this.popoverBadgeEl) {
      this.popoverBadgeEl.textContent = `#${index}`;
    }
    if (this.popoverChipEl) {
      if (item.elements.length > 1) {
        this.popoverChipEl.textContent = `框选 ${item.elements.length} 个组件引用`;
        this.popoverChipEl.title =
          item.target.references?.map((r) => r.selector).join('\n') || item.target.selector;
      } else if (item.move) {
        const moveDesc = describeDisplacement(item.move.from, item.move.to, 'px');
        this.popoverChipEl.textContent = `${item.target.selector} · ${moveDesc}`;
        this.popoverChipEl.title = `${item.target.selector} (${item.move.from.x},${item.move.from.y}) → (${item.move.to.x},${item.move.to.y})`;
      } else {
        this.popoverChipEl.textContent = item.target.selector;
        this.popoverChipEl.title = item.target.selector;
      }
    }
    if (this.popoverParentBtnEl) {
      this.popoverParentBtnEl.hidden =
        item.elements.length !== 1 || !this.canStepToParent(item.element);
    }
    this.renderPopoverRefChips(item);

    if (this.popoverSourceEl) {
      const loc = item.target.sourceLocation;
      if (loc && item.elements.length === 1) {
        const lineStr = loc.line ? `:${loc.line}` : '';
        this.popoverSourceEl.textContent = `${loc.file}${lineStr}${loc.componentName ? ` (${loc.componentName})` : ''}`;
        this.popoverSourceEl.style.display = 'block';
      } else {
        this.popoverSourceEl.style.display = 'none';
      }
    }

    this.popoverTextareaEl.value = item.note;
    this.syncConfirmButtonLabel();
    this.popoverEl.classList.add('open');
    this.positionPopover();

    window.requestAnimationFrame(() => {
      if (!this.popoverManuallyMoved) {
        this.positionPopover();
      }
      this.popoverTextareaEl?.focus();
    });
  }

  private confirmActivePopover(): void {
    if (!this.activeItemId || !this.popoverTextareaEl) return;
    const item = this.items.find((i) => i.id === this.activeItemId);
    if (!item) return;

    item.note = this.popoverTextareaEl.value.trim();
    item.confirmed = true;
    if (item.elements.some((el) => el.isConnected)) {
      item.target = this.captureDraftTarget(item.elements, item.selectionRect, item.move);
    }
    this.activeItemId = null;
    this.focusedRefEl = null;
    this.previewParentEl = null;
    this.popoverEl?.classList.remove('open');
    this.renderAll();
  }

  private cancelActivePopover(): void {
    if (!this.activeItemId) return;
    const item = this.items.find((i) => i.id === this.activeItemId);
    if (item && !item.confirmed) {
      this.items = this.items.filter((i) => i.id !== item.id);
    }
    this.activeItemId = null;
    this.focusedRefEl = null;
    this.previewParentEl = null;
    this.popoverEl?.classList.remove('open');
    this.renderAll();
  }

  private deleteItem(itemId: string): void {
    this.items = this.items.filter((i) => i.id !== itemId);
    if (this.hoveredItemId === itemId) {
      this.hoveredItemId = null;
    }
    if (this.activeItemId === itemId) {
      this.activeItemId = null;
      this.focusedRefEl = null;
      this.previewParentEl = null;
      this.popoverEl?.classList.remove('open');
    }
    this.renderAll();
  }

  private clearAllItems(notify = false): void {
    this.items = [];
    this.activeItemId = null;
    this.hoveredItemId = null;
    this.focusedRefEl = null;
    this.previewParentEl = null;
    this.popoverEl?.classList.remove('open');
    this.renderAll();
    if (notify) {
      this.showSnackbar('已清空批注，可重新框选', 2200);
    }
  }

  private getHudReserveHeight(): number {
    if (!this.hudEl || this.hudEl.style.display === 'none') return 16;
    if (this.hudManuallyMoved) {
      const rect = this.hudEl.getBoundingClientRect();
      if (rect.bottom < window.innerHeight - 100) {
        return 16;
      }
    }
    const h = this.hudEl.offsetHeight;
    return h > 0 ? h + 28 : 74;
  }

  private formatHoverLabel(el: Element, rect: DOMRect): string {
    const tag = el.tagName.toLowerCase();
    const idPart = el.id ? `#${el.id}` : '';
    const firstClass =
      !idPart && el.classList.length > 0 && el.classList[0] ? `.${el.classList[0]}` : '';
    const rawName = `${tag}${idPart}${firstClass}`;
    const name = rawName.length > 36 ? `${rawName.slice(0, 35)}…` : rawName;
    return `${name} · ${Math.round(rect.width)}×${Math.round(rect.height)}`;
  }

  private renderHover(): void {
    if (!this.hoverBoxEl || !this.hoverPillEl) return;
    if (
      this.dragState?.active ||
      this.activeItemId !== null ||
      !this.hoveredEl ||
      !this.hoveredEl.isConnected
    ) {
      this.hoverBoxEl.style.display = 'none';
      this.hoverPillEl.style.display = 'none';
      return;
    }

    const rect = this.hoveredEl.getBoundingClientRect();
    if (isRectOutsideViewport(rect, window.innerWidth, window.innerHeight)) {
      this.hoverBoxEl.style.display = 'none';
      this.hoverPillEl.style.display = 'none';
      return;
    }

    this.hoverBoxEl.style.display = 'block';
    this.hoverBoxEl.style.left = `${rect.left}px`;
    this.hoverBoxEl.style.top = `${rect.top}px`;
    this.hoverBoxEl.style.width = `${rect.width}px`;
    this.hoverBoxEl.style.height = `${rect.height}px`;

    this.hoverPillEl.textContent = this.formatHoverLabel(this.hoveredEl, rect);
    this.hoverPillEl.style.display = 'block';

    const pillW = this.hoverPillEl.offsetWidth || 120;
    const pillH = this.hoverPillEl.offsetHeight || 24;
    const pos = computeHoverPillPosition(
      rect,
      pillW,
      pillH,
      window.innerWidth,
      window.innerHeight,
      this.getHudReserveHeight(),
    );
    this.hoverPillEl.style.top = `${pos.top}px`;
    this.hoverPillEl.style.left = `${pos.left}px`;
  }

  private populateArrowSvg(
    svg: SVGSVGElement,
    fx: number,
    fy: number,
    tx: number,
    ty: number,
    dashed: boolean,
  ): void {
    svg.replaceChildren();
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

    const halo = document.createElementNS(WEB_SVG_NS, 'line');
    halo.setAttribute('x1', String(fx));
    halo.setAttribute('y1', String(fy));
    halo.setAttribute('x2', String(bx));
    halo.setAttribute('y2', String(by));
    halo.setAttribute('stroke', '#ffffff');
    halo.setAttribute('stroke-width', '5.5');
    halo.setAttribute('stroke-linecap', 'round');
    if (dashed) halo.setAttribute('stroke-dasharray', '6 4');
    svg.appendChild(halo);

    const shaft = document.createElementNS(WEB_SVG_NS, 'line');
    shaft.setAttribute('x1', String(fx));
    shaft.setAttribute('y1', String(fy));
    shaft.setAttribute('x2', String(bx));
    shaft.setAttribute('y2', String(by));
    shaft.setAttribute('stroke', 'var(--md-sys-color-primary)');
    shaft.setAttribute('stroke-width', '2.8');
    shaft.setAttribute('stroke-linecap', 'round');
    if (dashed) shaft.setAttribute('stroke-dasharray', '6 4');
    svg.appendChild(shaft);

    const origin = document.createElementNS(WEB_SVG_NS, 'circle');
    origin.setAttribute('cx', String(fx));
    origin.setAttribute('cy', String(fy));
    origin.setAttribute('r', '4.2');
    origin.setAttribute('fill', 'var(--md-sys-color-primary)');
    origin.setAttribute('stroke', '#ffffff');
    origin.setAttribute('stroke-width', '1.6');
    svg.appendChild(origin);

    const head = document.createElementNS(WEB_SVG_NS, 'polygon');
    head.setAttribute(
      'points',
      `${tx},${ty} ${bx + nx * headHalfW},${by + ny * headHalfW} ${bx - nx * headHalfW},${by - ny * headHalfW}`,
    );
    head.setAttribute('fill', 'var(--md-sys-color-primary)');
    head.setAttribute('stroke', '#ffffff');
    head.setAttribute('stroke-width', '1.5');
    head.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(head);
  }

  private renderDragSelection(): void {
    if (!this.dragBoxEl || !this.dragPillEl || !this.dragState?.active) return;

    if (this.dragState.mode === 'arrow') {
      this.dragBoxEl.style.display = 'none';
      const { startX, startY, curX, curY, sourceEl } = this.dragState;
      if (this.dragArrowSvgEl) {
        this.populateArrowSvg(this.dragArrowSvgEl, startX, startY, curX, curY, true);
        this.dragArrowSvgEl.style.display = 'block';
      }
      this.dragMatchedEls = sourceEl && sourceEl.isConnected ? [sourceEl] : [];
      this.renderMatchHighlights();

      const dir = describeDisplacement({ x: startX, y: startY }, { x: curX, y: curY }, 'px');
      this.dragPillEl.textContent = `箭头移位 · ${dir}`;
      this.dragPillEl.style.display = 'block';

      const pillW = this.dragPillEl.offsetWidth || 136;
      const pillH = this.dragPillEl.offsetHeight || 24;
      const pos = computeHoverPillPosition(
        { left: curX - 8, top: curY - 8, bottom: curY + 8 },
        pillW,
        pillH,
        window.innerWidth,
        window.innerHeight,
        this.getHudReserveHeight(),
      );
      this.dragPillEl.style.left = `${pos.left}px`;
      this.dragPillEl.style.top = `${pos.top}px`;
      return;
    }

    if (this.dragArrowSvgEl) {
      this.dragArrowSvgEl.style.display = 'none';
    }
    const r = normalizeDragRect(
      this.dragState.startX,
      this.dragState.startY,
      this.dragState.curX,
      this.dragState.curY,
    );

    this.dragBoxEl.style.display = 'block';
    this.dragBoxEl.style.left = `${r.x}px`;
    this.dragBoxEl.style.top = `${r.y}px`;
    this.dragBoxEl.style.width = `${r.w}px`;
    this.dragBoxEl.style.height = `${r.h}px`;

    this.dragMatchedEls = findElementsInRegion(document, r, this.hostEl);
    this.renderMatchHighlights();

    const hitText =
      this.dragMatchedEls.length > 0 ? ` · 命中 ${this.dragMatchedEls.length} 个组件` : '';
    this.dragPillEl.textContent = `${r.w}×${r.h}${hitText}`;
    this.dragPillEl.style.display = 'block';

    const pillW = this.dragPillEl.offsetWidth || 120;
    const pillH = this.dragPillEl.offsetHeight || 24;
    const pos = computeHoverPillPosition(
      { left: r.x, top: r.y, bottom: r.y + r.h },
      pillW,
      pillH,
      window.innerWidth,
      window.innerHeight,
      this.getHudReserveHeight(),
    );
    this.dragPillEl.style.left = `${pos.left}px`;
    this.dragPillEl.style.top = `${pos.top}px`;
  }

  private getItemSelectionViewportRect(item: AnnotatedItemDraft): RectPx | null {
    if (!item.selectionRect) return null;
    const dx = item.scrollAtCapture ? window.scrollX - item.scrollAtCapture.x : 0;
    const dy = item.scrollAtCapture ? window.scrollY - item.scrollAtCapture.y : 0;
    return {
      x: Math.round(item.selectionRect.x - dx),
      y: Math.round(item.selectionRect.y - dy),
      w: item.selectionRect.w,
      h: item.selectionRect.h,
    };
  }

  private renderMatchHighlights(): void {
    if (!this.previewMatchesEl) return;
    const frag = document.createDocumentFragment();
    let elementsToHighlight: Element[] = [];
    let highlightItem: AnnotatedItemDraft | undefined;

    if (this.dragState?.active) {
      elementsToHighlight = this.dragMatchedEls;
    } else {
      const targetId = this.hoveredItemId ?? this.activeItemId;
      highlightItem = targetId ? this.items.find((i) => i.id === targetId) : undefined;
      if (highlightItem && (highlightItem.elements.length > 1 || targetId === this.hoveredItemId)) {
        elementsToHighlight = highlightItem.elements;
      }
    }

    // Show the user's original dragged region footprint if it noticeably wraps the matched components
    if (highlightItem) {
      const scopeRect = this.getItemSelectionViewportRect(highlightItem);
      const itemRect = this.getItemViewportRect(highlightItem);
      if (scopeRect && itemRect) {
        const differs =
          Math.abs(scopeRect.x - itemRect.left) > 12 ||
          Math.abs(scopeRect.y - itemRect.top) > 12 ||
          Math.abs(scopeRect.w - itemRect.width) > 12 ||
          Math.abs(scopeRect.h - itemRect.height) > 12;
        if (differs) {
          const scopeNode = document.createElement('div');
          scopeNode.className = 'p2a-scope-box';
          scopeNode.style.transform = `translate3d(${scopeRect.x}px, ${scopeRect.y}px, 0)`;
          scopeNode.style.width = `${scopeRect.w}px`;
          scopeNode.style.height = `${scopeRect.h}px`;
          frag.appendChild(scopeNode);
        }
      }
    }

    const showNumberBadges = elementsToHighlight.length > 1;
    const hasSpotlight =
      this.focusedRefEl !== null && elementsToHighlight.includes(this.focusedRefEl);

    elementsToHighlight.forEach((el, idx) => {
      if (!el.isConnected) return;
      const rect = el.getBoundingClientRect();
      if (isRectOutsideViewport(rect, window.innerWidth, window.innerHeight)) return;

      const node = document.createElement('div');
      const spotlightClass = hasSpotlight
        ? el === this.focusedRefEl
          ? ' is-focused'
          : ' is-dimmed'
        : '';
      node.className = `p2a-preview-match${spotlightClass}`;
      node.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`;
      node.style.width = `${rect.width}px`;
      node.style.height = `${rect.height}px`;

      if (showNumberBadges) {
        const badge = document.createElement('span');
        badge.className = 'p2a-match-badge';
        badge.textContent = String(idx + 1);
        node.appendChild(badge);
      }

      frag.appendChild(node);
    });

    if (this.previewParentEl && this.previewParentEl.isConnected) {
      const parentRect = this.previewParentEl.getBoundingClientRect();
      if (!isRectOutsideViewport(parentRect, window.innerWidth, window.innerHeight)) {
        const parentNode = document.createElement('div');
        parentNode.className = 'p2a-parent-preview';
        parentNode.style.transform = `translate3d(${parentRect.left}px, ${parentRect.top}px, 0)`;
        parentNode.style.width = `${parentRect.width}px`;
        parentNode.style.height = `${parentRect.height}px`;
        frag.appendChild(parentNode);
      }
    }

    this.previewMatchesEl.replaceChildren(frag);
  }

  private getItemViewportRect(item: AnnotatedItemDraft): {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  } | null {
    const rects = item.elements
      .filter((el) => el.isConnected)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      });
    const union = computeUnionRect(rects) ?? item.selectionRect;
    if (!union) return null;
    return {
      left: union.x,
      top: union.y,
      right: union.x + union.w,
      bottom: union.y + union.h,
      width: union.w,
      height: union.h,
    };
  }

  private getOrCreateItemNodes(itemId: string): ItemDomNodes | null {
    if (!this.itemsLayerEl) return null;
    const existing = this.itemNodes.get(itemId);
    if (
      existing &&
      existing.box.isConnected &&
      existing.arrowSvg.isConnected &&
      existing.pin.isConnected
    ) {
      return existing;
    }

    const box = document.createElement('div');
    box.className = 'p2a-item-box';

    const arrowSvg = document.createElementNS(WEB_SVG_NS, 'svg');
    arrowSvg.setAttribute('class', 'p2a-item-arrow');

    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'p2a-pin';
    const pinNumEl = document.createElement('span');
    pinNumEl.className = 'p2a-pin-num';
    const pinTipEl = document.createElement('span');
    pinTipEl.className = 'p2a-pin-tip';
    pin.append(pinNumEl, pinTipEl);
    pin.addEventListener('click', (e) => {
      e.stopPropagation();
      this.focusItemForEdit(itemId);
    });
    pin.addEventListener('mouseenter', () => {
      this.hoveredItemId = itemId;
      this.renderItems();
      this.renderMatchHighlights();
    });
    pin.addEventListener('mouseleave', () => {
      if (this.hoveredItemId === itemId) {
        this.hoveredItemId = null;
        this.renderItems();
        this.renderMatchHighlights();
      }
    });

    this.itemsLayerEl.appendChild(box);
    this.itemsLayerEl.appendChild(arrowSvg);
    this.itemsLayerEl.appendChild(pin);

    const nodes: ItemDomNodes = {
      box,
      arrowSvg,
      pin,
      pinNumEl,
      pinTipEl,
      pinPos: { x: 0, y: 0 },
      visible: false,
    };
    this.itemNodes.set(itemId, nodes);
    return nodes;
  }

  private renderItems(): void {
    if (!this.itemsLayerEl) return;

    const activeIds = new Set(this.items.map((item) => item.id));
    for (const [id, nodes] of this.itemNodes.entries()) {
      if (!activeIds.has(id)) {
        nodes.box.remove();
        nodes.arrowSvg.remove();
        nodes.pin.remove();
        this.itemNodes.delete(id);
      }
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const placedPins: Point2D[] = [];

    this.items.forEach((item, idx) => {
      const nodes = this.getOrCreateItemNodes(item.id);
      if (!nodes) return;

      const rect = this.getItemViewportRect(item);
      if (!rect || isRectOutsideViewport(rect, vw, vh)) {
        nodes.visible = false;
        nodes.box.style.display = 'none';
        nodes.arrowSvg.style.display = 'none';
        nodes.pin.style.display = 'none';
        return;
      }

      const isActive = item.id === this.activeItemId;
      const isHovered = item.id === this.hoveredItemId;
      nodes.visible = true;

      nodes.box.className = isActive
        ? 'p2a-item-box active'
        : isHovered
          ? 'p2a-item-box hovered'
          : 'p2a-item-box';
      nodes.box.style.display = 'block';
      nodes.box.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`;
      nodes.box.style.width = `${rect.width}px`;
      nodes.box.style.height = `${rect.height}px`;

      if (item.move) {
        const dx = item.scrollAtCapture ? window.scrollX - item.scrollAtCapture.x : 0;
        const dy = item.scrollAtCapture ? window.scrollY - item.scrollAtCapture.y : 0;
        this.populateArrowSvg(
          nodes.arrowSvg,
          Math.round(item.move.from.x - dx),
          Math.round(item.move.from.y - dy),
          Math.round(item.move.to.x - dx),
          Math.round(item.move.to.y - dy),
          false,
        );
        nodes.arrowSvg.style.display = 'block';
      } else {
        nodes.arrowSvg.style.display = 'none';
      }

      const pinPos = resolvePinPosition(rect, vw, vh, placedPins);
      placedPins.push(pinPos);
      nodes.pinPos = pinPos;

      const label = String(idx + 1);
      if (nodes.pinNumEl.textContent !== label) {
        nodes.pinNumEl.textContent = label;
      }
      const trimmedNote = item.note.trim();
      const tipText =
        trimmedNote ||
        (item.confirmed
          ? item.move
            ? `移位 · ${describeDisplacement(item.move.from, item.move.to, 'px')}`
            : item.elements.length > 1
              ? `仅引用 · ${item.elements.length} 个组件`
              : `仅引用 · ${item.target.selector}`
          : '');
      if (nodes.pinTipEl.textContent !== tipText) {
        nodes.pinTipEl.textContent = tipText;
      }
      nodes.pin.title = tipText || item.target.selector;
      nodes.pin.className = isActive ? 'p2a-pin active' : 'p2a-pin';
      nodes.pin.style.display = 'inline-flex';
      nodes.pin.style.setProperty('--p2a-x', `${pinPos.x}px`);
      nodes.pin.style.setProperty('--p2a-y', `${pinPos.y}px`);
    });
  }

  private positionPopover(): void {
    if (!this.popoverEl || !this.activeItemId || this.popoverManuallyMoved) return;
    const item = this.items.find((i) => i.id === this.activeItemId);
    if (!item) return;

    const itemRect = this.getItemViewportRect(item);
    if (!itemRect) return;
    const scopeRect = this.getItemSelectionViewportRect(item);
    const avoidRect = scopeRect
      ? {
          left: Math.min(itemRect.left, scopeRect.x),
          top: Math.min(itemRect.top, scopeRect.y),
          right: Math.max(itemRect.right, scopeRect.x + scopeRect.w),
          bottom: Math.max(itemRect.bottom, scopeRect.y + scopeRect.h),
        }
      : itemRect;

    const nodes = this.itemNodes.get(item.id);
    const pinPos =
      nodes?.visible
        ? nodes.pinPos
        : resolvePinPosition(itemRect, window.innerWidth, window.innerHeight, []);

    const popW = this.popoverEl.offsetWidth || Math.min(348, window.innerWidth - 24);
    const popH = this.popoverEl.offsetHeight || 220;
    const pos = computePopoverPosition(
      avoidRect,
      pinPos,
      popW,
      popH,
      window.innerWidth,
      window.innerHeight,
      this.getHudReserveHeight(),
    );

    this.popoverEl.style.left = `${pos.left}px`;
    this.popoverEl.style.top = `${pos.top}px`;
  }

  private getEffectiveItems(): Array<{ item: AnnotatedItemDraft; note: string; index: number }> {
    const out: Array<{ item: AnnotatedItemDraft; note: string; index: number }> = [];
    this.items.forEach((item, idx) => {
      if (this.activeItemId === item.id) {
        const liveNote = this.popoverTextareaEl?.value.trim() ?? item.note.trim();
        if (liveNote || item.confirmed) {
          out.push({ item, note: liveNote, index: idx + 1 });
        }
        return;
      }
      if (item.confirmed) {
        out.push({ item, note: item.note.trim(), index: idx + 1 });
      }
    });
    return out;
  }

  private buildRequestPayload(
    entries: ReadonlyArray<{ item: AnnotatedItemDraft; note: string }>,
  ): SubmitWebBatchRequest {
    return {
      mode: 'web',
      context: {
        url: window.location.href,
        title: document.title || '',
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          dpr: window.devicePixelRatio || 1,
        },
        userAgent: navigator.userAgent,
      },
      items: entries.map(({ item, note }) => ({
        note,
        target: item.elements.some((el) => el.isConnected)
          ? this.captureDraftTarget(item.elements, item.selectionRect, item.move)
          : item.target,
      })),
    };
  }

  private positionHudDropdowns(): void {
    if (!this.hudEl) return;
    const rect = this.hudEl.getBoundingClientRect();
    const openBelow = rect.top < 260;

    if (this.listDropdownEl) {
      if (openBelow) {
        this.listDropdownEl.style.bottom = 'auto';
        this.listDropdownEl.style.top = `${Math.min(window.innerHeight - 160, Math.round(rect.bottom + 8))}px`;
      } else {
        this.listDropdownEl.style.top = 'auto';
        this.listDropdownEl.style.bottom = `${Math.max(12, Math.round(window.innerHeight - rect.top + 8))}px`;
      }
      if (this.hudManuallyMoved) {
        const dropW = this.listDropdownEl.offsetWidth || 360;
        const left = Math.max(12, Math.min(window.innerWidth - dropW - 12, Math.round(rect.left)));
        this.listDropdownEl.style.transform = 'none';
        this.listDropdownEl.style.left = `${left}px`;
      } else {
        this.listDropdownEl.style.left = '50%';
        this.listDropdownEl.style.transform = 'translateX(-50%)';
      }
    }

    if (this.moreMenuEl) {
      if (openBelow) {
        this.moreMenuEl.style.bottom = 'auto';
        this.moreMenuEl.style.top = `${Math.min(window.innerHeight - 160, Math.round(rect.bottom + 8))}px`;
      } else {
        this.moreMenuEl.style.top = 'auto';
        this.moreMenuEl.style.bottom = `${Math.max(12, Math.round(window.innerHeight - rect.top + 8))}px`;
      }
      const menuW = this.moreMenuEl.offsetWidth || 224;
      const rightAligned = Math.round(rect.right - menuW);
      const left = Math.max(12, Math.min(window.innerWidth - menuW - 12, rightAligned));
      this.moreMenuEl.style.transform = 'none';
      this.moreMenuEl.style.left = `${left}px`;
    }
  }

  private toggleMoreMenu(force?: boolean): void {
    const next = force ?? !this.moreOpen;
    this.moreOpen = next;
    if (next && this.listOpen) {
      this.toggleListDropdown(false);
    }
    if (this.moreMenuEl) {
      this.moreMenuEl.hidden = !next;
    }
    if (this.moreBtnEl) {
      this.moreBtnEl.classList.toggle('is-open', next);
      this.moreBtnEl.setAttribute('aria-expanded', String(next));
    }
    if (next) {
      this.positionHudDropdowns();
    }
  }

  private toggleListDropdown(force?: boolean): void {
    const next = force ?? !this.listOpen;
    this.listOpen = next;
    if (this.listDropdownEl) {
      this.listDropdownEl.hidden = !next;
    }
    if (this.listToggleBtnEl) {
      this.listToggleBtnEl.classList.toggle('is-open', next);
      this.listToggleBtnEl.setAttribute('aria-expanded', String(next));
    }
    if (next) {
      this.positionHudDropdowns();
      this.renderListDropdown();
    }
  }

  private renderListDropdown(): void {
    if (!this.listItemsEl) return;
    this.listItemsEl.replaceChildren();

    this.items.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = `p2a-list-row${item.id === this.activeItemId ? ' is-active' : ''}`;

      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'p2a-list-main';

      const badge = document.createElement('span');
      badge.className = 'p2a-badge';
      badge.textContent = `#${idx + 1}`;

      const copy = document.createElement('span');
      copy.className = 'p2a-list-copy';

      const noteEl = document.createElement('span');
      noteEl.className = 'p2a-list-note';
      noteEl.textContent =
        item.note.trim() ||
        (item.confirmed
          ? item.move
            ? `移位（${describeDisplacement(item.move.from, item.move.to, 'px')}）`
            : '（仅引用组件）'
          : '（待补充修改说明）');

      const metaEl = document.createElement('span');
      metaEl.className = 'p2a-list-meta';
      metaEl.textContent =
        item.elements.length > 1
          ? `已引用 ${item.elements.length} 个组件 · ${item.target.selector}`
          : item.target.selector;

      copy.append(noteEl, metaEl);
      main.append(badge, copy);
      main.addEventListener('click', () => {
        this.hoveredItemId = null;
        this.focusItemForEdit(item.id);
      });
      row.addEventListener('mouseenter', () => {
        this.hoveredItemId = item.id;
        this.renderItems();
        this.renderMatchHighlights();
      });
      row.addEventListener('mouseleave', () => {
        if (this.hoveredItemId === item.id) {
          this.hoveredItemId = null;
          this.renderItems();
          this.renderMatchHighlights();
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'p2a-list-del';
      delBtn.textContent = '✕';
      delBtn.title = '删除此条';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.deleteItem(item.id);
      });

      row.append(main, delBtn);
      this.listItemsEl?.appendChild(row);
    });
  }

  private focusItemForEdit(itemId: string): void {
    const targetItem = this.items.find((i) => i.id === itemId);
    if (!targetItem) return;

    this.toggleListDropdown(false);
    this.closePreviewModal();
    if (this.activeItemId && this.activeItemId !== itemId) {
      this.flushOpenPopoverBeforeSwitch();
    }

    if (targetItem.element.isConnected) {
      const rect = targetItem.element.getBoundingClientRect();
      if (isRectOutsideViewport(rect, window.innerWidth, window.innerHeight)) {
        targetItem.element.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
    }

    this.openPopover(itemId);
    this.renderAll();
  }

  private switchPreviewTab(tab: 'prompt' | 'summary'): void {
    this.previewTab = tab;
    const isPrompt = tab === 'prompt';
    this.previewTabPromptEl?.classList.toggle('is-active', isPrompt);
    this.previewTabSummaryEl?.classList.toggle('is-active', !isPrompt);
    if (this.previewCodeEl) this.previewCodeEl.hidden = !isPrompt;
    if (this.previewSummaryEl) this.previewSummaryEl.hidden = isPrompt;
  }

  private refreshPreviewContent(): void {
    const effective = this.getEffectiveItems();
    if (effective.length === 0) return;

    const payload = this.buildRequestPayload(effective);
    if (this.previewCodeEl) {
      this.previewCodeEl.textContent = renderWebBatchMarkdownPreview(payload, {
        attachScreenshot: this.attachScreenshot,
      });
    }

    if (this.previewSummaryEl) {
      this.previewSummaryEl.replaceChildren();
      effective.forEach(({ item, note, index }) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'p2a-preview-row';

        const badge = document.createElement('span');
        badge.className = 'p2a-badge';
        badge.textContent = `#${index}`;

        const body = document.createElement('span');
        body.className = 'p2a-preview-row-body';

        const noteEl = document.createElement('span');
        noteEl.className = 'p2a-preview-row-note';
        noteEl.textContent =
          note ||
          (item.move
            ? `移位（${describeDisplacement(item.move.from, item.move.to, 'px')}）`
            : '（仅引用组件）');

        const metaEl = document.createElement('span');
        metaEl.className = 'p2a-preview-row-meta';
        metaEl.textContent =
          item.elements.length > 1
            ? `引用 ${item.elements.length} 个组件 · ${item.target.selector} · ${item.target.rect.w}×${item.target.rect.h}`
            : `${item.target.selector} · ${item.target.rect.w}×${item.target.rect.h}`;

        body.append(noteEl, metaEl);
        row.append(badge, body);
        row.addEventListener('click', () => {
          this.focusItemForEdit(item.id);
        });
        this.previewSummaryEl?.appendChild(row);
      });
    }
  }

  private openPreviewModal(): void {
    this.toggleListDropdown(false);
    this.flushOpenPopoverBeforeSwitch();
    const effective = this.getEffectiveItems();
    if (effective.length === 0) {
      this.showSnackbar('请先完成至少一条批注再预览');
      return;
    }

    this.refreshPreviewContent();
    this.switchPreviewTab('prompt');
    this.previewOpen = true;
    if (this.previewBackdropEl) {
      this.previewBackdropEl.hidden = false;
    }
  }

  private closePreviewModal(): void {
    this.previewOpen = false;
    if (this.previewBackdropEl) {
      this.previewBackdropEl.hidden = true;
    }
  }

  private async copyLivePrompt(): Promise<void> {
    this.flushOpenPopoverBeforeSwitch();
    const effective = this.getEffectiveItems();
    if (effective.length === 0) {
      this.showSnackbar('请先完成至少一条批注再复制');
      return;
    }

    const md = renderWebBatchMarkdownPreview(this.buildRequestPayload(effective), {
      attachScreenshot: this.attachScreenshot,
    });
    const copied = await copyTextToClipboard(md);
    this.showSnackbar(
      copied ? '已复制完整提示词到剪贴板' : '浏览器限制剪贴板写入，请打开「预览提示词」手动复制',
    );
  }

  private renderHud(): void {
    const confirmedCount = this.items.filter((i) => i.confirmed).length;
    const totalCount = this.items.length;
    const effectiveCount = this.getEffectiveItems().length;

    if (this.hudProgressiveEl) {
      this.hudProgressiveEl.hidden = totalCount === 0;
    }

    if (this.listToggleBtnEl) {
      this.listToggleBtnEl.classList.toggle('has-items', totalCount > 0);
      this.listToggleBtnEl.textContent = `已标 ${totalCount} 条 ▾`;
      this.listToggleBtnEl.disabled = totalCount === 0;
    }

    if (totalCount === 0 && this.listOpen) {
      this.toggleListDropdown(false);
    } else if (this.listOpen) {
      this.renderListDropdown();
    }

    if (totalCount === 0 && this.moreOpen) {
      this.toggleMoreMenu(false);
    }

    if (this.previewBtnEl) {
      this.previewBtnEl.disabled = this.submitting || effectiveCount === 0;
    }
    if (this.copyBtnEl) {
      this.copyBtnEl.disabled = this.submitting || effectiveCount === 0;
    }
    if (this.submitBtnEl) {
      this.submitBtnEl.disabled = this.submitting || (confirmedCount === 0 && effectiveCount === 0);
      this.submitBtnEl.textContent = this.submitting
        ? '提交中…'
        : `提交 (${SUBMIT_SHORTCUT_LABEL})`;
    }
    if (this.clearBtnEl) {
      this.clearBtnEl.disabled = totalCount === 0 || this.submitting;
    }
    if (this.hudClearBtnEl) {
      this.hudClearBtnEl.hidden = totalCount === 0;
      this.hudClearBtnEl.disabled = totalCount === 0 || this.submitting;
    }
  }

  private renderAll(): void {
    this.renderHover();
    this.renderItems();
    this.renderMatchHighlights();
    this.positionPopover();
    this.renderHud();
  }

  private showSnackbar(message: string, durationMs = 3800, onDismiss?: () => void): void {
    if (!this.snackbarEl) return;
    if (this.snackbarTimer !== null) {
      window.clearTimeout(this.snackbarTimer);
      this.snackbarTimer = null;
    }
    this.snackbarEl.textContent = message;
    this.snackbarEl.classList.add('show');
    this.snackbarTimer = window.setTimeout(() => {
      this.snackbarTimer = null;
      this.snackbarEl?.classList.remove('show');
      onDismiss?.();
    }, durationMs);
  }

  private async captureCleanScreenshot(): Promise<CaptureScreenshotResponse> {
    if (!this.hostEl) {
      return { ok: false, error: 'Overlay host not mounted' };
    }
    const prevDisplay = this.hostEl.style.display;
    this.hostEl.style.display = 'none';
    try {
      await nextAnimationFrame();
      await nextAnimationFrame();
      const res = (await chrome.runtime.sendMessage<ExtensionMessage, CaptureScreenshotResponse>({
        type: 'CAPTURE_CLEAN_SCREENSHOT',
      })) as CaptureScreenshotResponse | undefined;
      if (!res) {
        return { ok: false, error: 'Background screenshot handler returned no response' };
      }
      return res;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'captureVisibleTab failed',
      };
    } finally {
      if (this.hostEl) {
        this.hostEl.style.display = prevDisplay;
      }
    }
  }

  public getAnnotationsSnapshot(): {
    itemCount: number;
    url: string;
    title: string;
    markdown: string;
    items: Array<{ index: number; note: string; target: WebTarget }>;
  } {
    const effective = this.getEffectiveItems();
    const payload = this.buildRequestPayload(effective);
    return {
      itemCount: effective.length,
      url: window.location.href,
      title: document.title || window.location.hostname || 'Untitled page',
      markdown:
        effective.length > 0
          ? renderWebBatchMarkdownPreview(payload, { attachScreenshot: false })
          : '',
      items: effective.map(({ item, note, index }) => ({
        index,
        note,
        target: item.target,
      })),
    };
  }

  private async submitAll(): Promise<void> {
    if (this.submitting) return;

    if (this.activeItemId) {
      this.confirmActivePopover();
    }

    const readyItems = this.items.filter((i) => i.confirmed);
    if (readyItems.length === 0) {
      this.showSnackbar('请先框选区域或点击页面元素');
      return;
    }

    this.submitting = true;
    this.renderHud();

    try {
      const payload = this.buildRequestPayload(
        readyItems.map((item) => ({ item, note: item.note })),
      );

      const healthRes = (await chrome.runtime
        .sendMessage<ExtensionMessage, HubHealthResponse>({
          type: 'CHECK_HUB_HEALTH',
        })
        .catch(() => undefined)) as HubHealthResponse | undefined;

      if (!healthRes || !healthRes.ok) {
        const fallbackMarkdown = renderWebBatchMarkdownFallback(payload);
        const copied = await copyTextToClipboard(fallbackMarkdown);
        if (healthRes && healthRes.offline === false) {
          const statusLabel = healthRes.status ? `HTTP ${healthRes.status}` : healthRes.error;
          this.showSnackbar(
            copied
              ? `本地服务异常（${statusLabel}），仅复制了纯文本批注`
              : `本地服务异常（${statusLabel}），且无法写入剪贴板`,
            4500,
          );
        } else if (copied) {
          this.showSnackbar('本地服务未启动，仅复制了纯文本批注（未保存无标注截图）', 4500);
        } else {
          this.showSnackbar('本地服务未启动，且无法写入剪贴板', 4500);
        }
        return;
      }

      let screenshotFailed = false;
      if (this.attachScreenshot) {
        const shot = await this.captureCleanScreenshot();
        if (shot.ok) {
          payload.cleanScreenshotBase64 = shot.dataUrl;
        } else {
          screenshotFailed = true;
        }
      }

      const response = (await chrome.runtime.sendMessage<
        ExtensionMessage,
        SubmitBatchMessageResponse
      >({
        type: 'SUBMIT_BATCH',
        payload,
      })) as SubmitBatchMessageResponse | undefined;

      if (response?.ok) {
        let copied = response.data.clipboardCopied;
        if (!copied) {
          copied = await copyTextToClipboard(response.data.markdown);
        }
        this.items = [];
        this.activeItemId = null;
        this.popoverEl?.classList.remove('open');
        this.renderAll();

        const msg = screenshotFailed
          ? '页面截图失败，已仅提交元素定位与纯文本批注'
          : copied
            ? `已提交 ${readyItems.length} 条批注并写入剪贴板`
            : `已提交 ${readyItems.length} 条批注到 Hub`;

        this.deactivate(true);
        this.showSnackbar(msg, 4000, () => {
          if (!this.active) this.destroyHost();
        });
        return;
      }

      const fallbackMarkdown = renderWebBatchMarkdownFallback(payload);
      const copied = await copyTextToClipboard(fallbackMarkdown);

      if (response && response.offline === false) {
        const statusText = response.status ? `HTTP ${response.status}` : '请求失败';
        this.showSnackbar(
          copied
            ? `提交失败（${statusText}：${response.error}），已复制纯文本批注到剪贴板`
            : `提交失败（${statusText}：${response.error}）`,
          4500,
        );
      } else if (copied) {
        this.showSnackbar('本地服务未启动，仅复制了纯文本批注（未保存无标注截图）', 4500);
      } else {
        this.showSnackbar(response?.error ?? '提交失败且无法写入剪贴板', 4500);
      }
    } finally {
      this.submitting = false;
      if (this.active) {
        this.renderHud();
      }
    }
  }
}

function buildReplyTargetFromElement(
  el: Element | null,
  fallbackSelector?: string,
  fallbackRect?: RectPx,
): WebTarget {
  if (el && el.isConnected) {
    ensurePageProbeScript();
    const r = el.getBoundingClientRect();
    const rect: RectPx = {
      x: Math.round(r.left),
      y: Math.round(r.top),
      w: Math.max(1, Math.round(r.width)),
      h: Math.max(1, Math.round(r.height)),
    };
    const sourceLocation = probeElementSourceLocation(el);
    return {
      kind: 'web',
      selector: buildCssSelector(el),
      breadcrumb: buildBreadcrumb(el),
      tagName: el.tagName.toLowerCase(),
      rect,
      textPreview: extractTextPreview(el),
      attributes: extractAttributes(el),
      computedStyles: extractComputedStyles(el),
      outerHtmlSnippet: sanitizeOuterHtml(el),
      ...(sourceLocation ? { sourceLocation } : {}),
    };
  }

  return {
    kind: 'web',
    selector: fallbackSelector || 'body',
    breadcrumb: [fallbackSelector || 'body'],
    tagName: 'body',
    rect: fallbackRect ?? { x: 0, y: 0, w: 1, h: 1 },
    outerHtmlSnippet: fallbackSelector ? `<!-- ${fallbackSelector} -->` : '<body></body>',
  };
}

async function submitAiOverlayReply(
  ctx: AiOverlayReplyContext,
): Promise<{ ok: boolean; message: string }> {
  const target = buildReplyTargetFromElement(
    ctx.element,
    ctx.annotation.selector,
    ctx.annotation.rect,
  );
  const note = `[回复 AI 标注 "${ctx.annotation.label}"] ${ctx.replyText}`;
  const payload: SubmitWebBatchRequest = {
    mode: 'web',
    context: {
      url: window.location.href,
      title: document.title || window.location.hostname || 'Untitled page',
      viewport: {
        width: Math.max(1, Math.round(window.innerWidth)),
        height: Math.max(1, Math.round(window.innerHeight)),
        dpr: Number(window.devicePixelRatio || 1),
      },
      userAgent: navigator.userAgent,
    },
    items: [{ note, target }],
  };

  try {
    const response = (await chrome.runtime.sendMessage<
      ExtensionMessage,
      SubmitBatchMessageResponse
    >({
      type: 'SUBMIT_BATCH',
      payload,
    })) as SubmitBatchMessageResponse | undefined;

    if (response?.ok) {
      if (!response.data.clipboardCopied) {
        await copyTextToClipboard(response.data.markdown);
      }
      return { ok: true, message: `✓ 已回传给 Agent (${response.data.batch.id})` };
    }
  } catch {
    // Fall through to clipboard fallback
  }

  const fallbackMarkdown = renderWebBatchMarkdownFallback(payload);
  const copied = await copyTextToClipboard(fallbackMarkdown);
  return copied
    ? { ok: true, message: '✓ Hub 未启动，已复制回复提示词到剪贴板' }
    : { ok: false, message: '回传失败且无法写入剪贴板' };
}

(function initContentScript() {
  const win = window as ContentWindow;
  if (win.__POINT2AI_CONTENT_INITIALIZED__) return;
  win.__POINT2AI_CONTENT_INITIALIZED__ = true;

  const overlay = new Point2AiOverlay();
  const aiOverlay = new AiOverlayController({
    onReply: submitAiOverlayReply,
    onClear: (overlayId) => {
      void chrome.runtime
        .sendMessage<ExtensionMessage, OverlayActionResponse>({
          type: 'CLEAR_HUB_OVERLAY',
          overlayId,
        })
        .catch(() => undefined);
    },
  });

  ensureWebMcpScript();

  // Bridge WebMCP (MAIN-world) tool calls to the isolated content script
  document.addEventListener(WEBMCP_REQUEST_EVENT, (event) => {
    const detail = (
      event as CustomEvent<{
        requestId?: string;
        action?: 'push_overlay' | 'clear_overlay' | 'get_annotations';
        payload?: Record<string, unknown>;
      }>
    ).detail;
    if (!detail?.requestId || !detail.action) return;

    const reply = (ok: boolean, result?: unknown, error?: string) => {
      document.dispatchEvent(
        new CustomEvent(WEBMCP_RESPONSE_EVENT, {
          detail: { requestId: detail.requestId, ok, result, error },
        }),
      );
    };

    try {
      if (detail.action === 'push_overlay') {
        const validated = validatePushOverlayRequest(detail.payload);
        if (!validated.ok) {
          reply(false, undefined, validated.error);
          return;
        }
        const payload: AgentOverlayPayload = {
          id: createOverlayId(),
          version: 1,
          createdAt: new Date().toISOString(),
          createdBy: validated.data.createdBy ?? 'webmcp',
          ...validated.data,
        };
        const rendered = aiOverlay.renderOverlay(payload);
        reply(true, {
          ok: true,
          overlayId: payload.id,
          matchedCount: rendered.matchedCount,
          unmatchedIds: rendered.unmatchedIds,
        });
        return;
      }

      if (detail.action === 'clear_overlay') {
        const overlayId =
          typeof detail.payload?.overlayId === 'string' ? detail.payload.overlayId : undefined;
        aiOverlay.clear(overlayId);
        reply(true, { ok: true, cleared: true });
        return;
      }

      if (detail.action === 'get_annotations') {
        reply(true, overlay.getAnnotationsSnapshot());
        return;
      }

      reply(false, undefined, `Unknown WebMCP action: ${String(detail.action)}`);
    } catch (err) {
      reply(false, undefined, err instanceof Error ? err.message : String(err));
    }
  });

  let lastContextTarget: Element | null = null;
  let lastContextAt = 0;

  document.addEventListener(
    'contextmenu',
    (event) => {
      const target = event.target;
      if (
        target instanceof Element &&
        !overlay.isInsideOverlay(target) &&
        !aiOverlay.isInside(target)
      ) {
        lastContextTarget = target;
        lastContextAt = Date.now();
      }
    },
    true,
  );

  // Pull any active AI overlay already waiting in Hub for this page URL
  void chrome.runtime
    .sendMessage<ExtensionMessage, OverlayActionResponse>({
      type: 'FETCH_MATCHING_OVERLAYS',
      url: window.location.href,
    })
    .then((res) => {
      if (res?.ok && res.overlays && res.overlays.length > 0) {
        aiOverlay.renderOverlay(res.overlays[0]!);
      }
    })
    .catch(() => undefined);

  chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const msg = rawMessage as ExtensionMessage | undefined;
    if (!msg || typeof msg.type !== 'string') {
      return false;
    }

    if (msg.type === 'POINT2AI_TOGGLE') {
      const active = overlay.toggle(msg.initialMode, msg.forceOpen);
      const res: ToggleResponse = { ok: true, active };
      sendResponse(res);
      return false;
    }

    if (msg.type === 'POINT2AI_ANNOTATE_CONTEXT_TARGET') {
      const active = overlay.annotateContextTarget(lastContextTarget, lastContextAt);
      const res: ToggleResponse = { ok: true, active };
      sendResponse(res);
      return false;
    }

    if (msg.type === 'POINT2AI_RENDER_AI_OVERLAY') {
      const rendered = aiOverlay.renderOverlay(msg.overlay);
      const res: OverlayActionResponse = {
        ok: true,
        matchedCount: rendered.matchedCount,
        unmatchedIds: rendered.unmatchedIds,
      };
      sendResponse(res);
      return false;
    }

    if (msg.type === 'POINT2AI_CLEAR_AI_OVERLAY') {
      aiOverlay.clear(msg.overlayId);
      const res: OverlayActionResponse = { ok: true };
      sendResponse(res);
      return false;
    }

    return false;
  });
})();
