import {
  createOverlayId,
  describeDisplacement,
  matchesOverlayUrlPattern,
  redactUrl,
  validatePushOverlayRequest,
  type AgentOverlayPayload,
  type RectPx,
  type SubmitWebBatchRequest,
  type WebContainerInfo,
  type WebElementReference,
  type WebMoveIntent,
  type WebTarget,
} from '@point2ai/protocol';
import {
  AiOverlayController,
  type AiOverlayRenderResult,
  type AiOverlayReplyContext,
} from './ai-overlay.js';
import { getContextTarget, trackContextTarget } from './context-target.js';
import { loadLocale, locale, t } from './i18n.js';
import {
  findCommonContainer,
  findScrollable,
  getComposedParent,
  getFrameDocument,
  getHostFrame,
  getViewportRect,
  isFrameElement,
  pickElementAt,
} from './dom-tree.js';
import {
  STORAGE_KEYS,
  type CaptureScreenshotResponse,
  type ExtensionMessage,
  type HubHealthResponse,
  type OverlayActionResponse,
  type SubmitBatchMessageResponse,
  type ToggleResponse,
} from './messages.js';
import {
  createEmptyOverlayRefs,
  createOverlayHost,
} from './overlay-dom.js';
import {
  copyTextToClipboard,
  mountCursorStyle,
  nextAnimationFrame,
  probeElementSource,
  unmountCursorStyle,
  withFramesHittable,
} from './page-bridge.js';
import { SourceResolver } from './source-resolver.js';
import {
  WEBMCP_REQUEST_EVENT,
  WEBMCP_RESPONSE_EVENT,
  type WebMcpRequestDetail,
} from './webmcp-events.js';
import {
  computeUnionRect,
  findElementsInRegion,
  normalizeDragRect,
} from './region.js';
import {
  buildBreadcrumb,
  buildCssSelector,
  buildScope,
  extractAttributes,
  extractComputedStyles,
  extractLayoutStyles,
  extractTextPreview,
  renderWebBatchText,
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

/** Where an element was when the user drew on it, so drawings can follow it afterwards. */
interface CaptureAnchor {
  element: Element;
  x: number;
  y: number;
  scrollX: number;
  scrollY: number;
}

interface AnnotatedItemDraft {
  id: string;
  element: Element;
  elements: Element[];
  /** `selectionRect` and `move` are in viewport coordinates as of `anchor`. */
  selectionRect?: RectPx;
  move?: WebMoveIntent;
  anchor: CaptureAnchor;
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
/** Upper bound on waiting for source maps; without them only line numbers are missing. */
const SOURCE_WAIT_MS = 1500;

function captureAnchor(element: Element): CaptureAnchor {
  const rect = getViewportRect(element);
  return { element, x: rect.left, y: rect.top, scrollX: window.scrollX, scrollY: window.scrollY };
}

function toRectPx(rect: { left: number; top: number; width: number; height: number }): RectPx {
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    w: Math.max(0, Math.round(rect.width)),
    h: Math.max(0, Math.round(rect.height)),
  };
}

class Point2AiOverlay {
  private active = false;
  private toolMode: PickerToolMode = 'box';
  private submitting = false;
  private attachScreenshot = true;
  private items: AnnotatedItemDraft[] = [];
  /** What the last copy, submit or clear took away, kept until the next one. */
  private lastBatch: AnnotatedItemDraft[] = [];
  private hubOnline = false;
  private readonly sources = new SourceResolver(() => this.handleSourceResolved());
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
  private restoreBtnEl: HTMLButtonElement | null = null;
  private previewSubEl: HTMLDivElement | null = null;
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

  annotateContextTarget(target: Element | null): boolean {
    this.toolMode = 'element';
    if (!this.active) {
      this.activate();
    } else {
      this.renderAll();
    }

    if (target && target.tagName !== 'HTML' && !this.hostEl?.contains(target)) {
      this.selectElement(target);
      return true;
    }

    this.showSnackbar(t.pickContextTarget, 5000);
    return true;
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
        this.previewParentEl = getComposedParent(item.element);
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

    this.restoreBtnEl?.addEventListener('click', () => {
      this.restoreLastBatch();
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

    // The host is rebuilt after every session, so this must not live on window.
    this.rootEl?.addEventListener('pointerenter', () => void this.refreshHubState());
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
    mountCursorStyle();
    void this.refreshHubState();
    // Keys pressed inside a frame go to the framed page, so Esc and shortcuts would be dead.
    const focused = document.activeElement;
    if (focused && isFrameElement(focused)) focused.blur();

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
    window.addEventListener('focus', this.handleWindowFocus);
    document.addEventListener('wheel', this.handleWheel, { capture: true, passive: false });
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
      this.showSnackbar(t.parked(confirmedCount), 3800, () => {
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
    window.removeEventListener('focus', this.handleWindowFocus);
    document.removeEventListener('wheel', this.handleWheel, true);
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
    return withFramesHittable(() => pickElementAt(document, clientX, clientY));
  }

  /** Frames ignore the pointer while picking, so scrolling them has to be done for them. */
  private handleWheel = (event: WheelEvent): void => {
    if (!this.active || this.isInsideHost(event) || event.ctrlKey) return;
    const target = this.pickTargetAt(event.clientX, event.clientY);
    if (!target || !getHostFrame(target)) return;
    const scroller = findScrollable(target, event.deltaX, event.deltaY);
    if (!scroller) return;

    event.preventDefault();
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? scroller.clientHeight
          : 1;
    scroller.scrollBy({ left: event.deltaX * unit, top: event.deltaY * unit, behavior: 'instant' });
    this.handleViewportChange();
  };

  private async refreshHubState(): Promise<HubHealthResponse | undefined> {
    const res = await chrome.runtime
      .sendMessage<ExtensionMessage, HubHealthResponse>({ type: 'CHECK_HUB_HEALTH' })
      .catch(() => undefined);
    this.hubOnline = Boolean(res?.ok);
    if (this.active) this.renderHud();
    return res;
  }

  private handleSourceResolved(): void {
    for (const item of this.items) this.refreshItemTarget(item);
    if (this.active) this.renderPopoverSource();
    if (this.previewOpen) this.refreshPreviewContent();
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
        this.showSnackbar(t.arrowTooShort);
        return;
      }
      const sourceEl = finished.sourceEl ?? this.pickTargetAt(finished.startX, finished.startY);
      if (!sourceEl) {
        this.showSnackbar(t.arrowNoSource);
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
      const matched = withFramesHittable(() => findElementsInRegion(document, dragRect));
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

    // A HUD button reached with Tab keeps its own Space and Enter.
    const focused = path[0];
    const onFocusedControl =
      this.isInsideHost(event) && focused instanceof Element && focused.matches(':focus-visible');

    if (
      event.code === 'Space' &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !onFocusedControl
    ) {
      event.preventDefault();
      event.stopPropagation();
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
      const mode = ({ b: 'box', a: 'arrow', p: 'element' } as const)[lower];
      if (mode) {
        event.preventDefault();
        event.stopPropagation();
        this.setToolMode(mode);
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

  private handleWindowFocus = (): void => {
    void this.refreshHubState();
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
    const scope = buildScope(el);
    return {
      selector: buildCssSelector(el),
      ...(scope ? { scope } : {}),
      breadcrumb: buildBreadcrumb(el),
      tagName: el.tagName.toLowerCase(),
      rect: toRectPx(getViewportRect(el)),
      textPreview: extractTextPreview(el),
      attributes: extractAttributes(el),
      computedStyles: extractComputedStyles(el),
      outerHtmlSnippet: sanitizeOuterHtml(el, 1200),
      sourceLocation: this.sources.locate(probeElementSource(el)),
    };
  }

  private captureContainer(elements: Element[]): WebContainerInfo | undefined {
    const container = findCommonContainer(elements);
    if (!container || (elements.length === 1 && container.tagName === 'BODY')) return undefined;
    // A shadow host sits outside the scope the other selectors are resolved in.
    if (container.getRootNode() !== elements[0]!.getRootNode()) return undefined;
    const sourceLocation = this.sources.locate(probeElementSource(container));
    return {
      selector: buildCssSelector(container),
      tagName: container.tagName.toLowerCase(),
      computedStyles: extractLayoutStyles(container),
      ...(sourceLocation ? { sourceLocation } : {}),
    };
  }

  /** How far the drawn-on element has travelled since capture (scrolling, reflow). */
  private getAnchorShift({ anchor }: AnnotatedItemDraft): Point2D {
    if (anchor.element.isConnected) {
      const rect = getViewportRect(anchor.element);
      if (rect.width > 0 || rect.height > 0) {
        return { x: Math.round(rect.left - anchor.x), y: Math.round(rect.top - anchor.y) };
      }
    }
    return {
      x: Math.round(anchor.scrollX - window.scrollX),
      y: Math.round(anchor.scrollY - window.scrollY),
    };
  }

  private getItemMove(item: AnnotatedItemDraft): WebMoveIntent | undefined {
    if (!item.move) return undefined;
    const { x, y } = this.getAnchorShift(item);
    return {
      ...item.move,
      from: { x: item.move.from.x + x, y: item.move.from.y + y },
      to: { x: item.move.to.x + x, y: item.move.to.y + y },
    };
  }

  /** Re-reads the elements and moves drawings along, so one target uses one coordinate frame. */
  private refreshItemTarget(item: AnnotatedItemDraft): void {
    if (!item.elements.some((el) => el.isConnected)) return;
    item.target = this.captureDraftTarget(
      item.elements,
      this.getItemSelectionViewportRect(item) ?? undefined,
      this.getItemMove(item),
    );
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
    const container = this.captureContainer(activeEls);
    const unionRect =
      computeUnionRect(refs.map((r) => r.rect)) ?? selectionRect ?? primary.rect;

    return {
      kind: 'web',
      ...primary,
      rect: unionRect,
      ...(container ? { container } : {}),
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
      anchor: captureAnchor(el),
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

    const draft: AnnotatedItemDraft = {
      id: `item_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      element: el,
      elements: [el],
      move,
      anchor: captureAnchor(el),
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
      this.showSnackbar(t.regionEmpty);
      return;
    }

    if (this.listOpen) {
      this.toggleListDropdown(false);
    }
    this.flushOpenPopoverBeforeSwitch();

    if (matched.length === 1) {
      const singleEl = matched[0]!;
      const existing = this.items.find((i) => i.elements.length === 1 && i.element === singleEl);
      if (existing) {
        existing.selectionRect = selectionRect;
        existing.anchor = captureAnchor(singleEl);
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
      anchor: captureAnchor(matched[0]!),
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
    const parent = getComposedParent(el);
    if (!parent) return false;
    const tag = parent.tagName.toUpperCase();
    return tag !== 'BODY' && tag !== 'HTML';
  }

  private stepActiveItemToParent(): void {
    if (!this.activeItemId) return;
    const item = this.items.find((i) => i.id === this.activeItemId);
    if (!item || item.elements.length !== 1 || !this.canStepToParent(item.element)) return;

    const parent = getComposedParent(item.element)!;
    this.previewParentEl = null;
    this.focusedRefEl = null;
    item.element = parent;
    item.elements = [parent];
    item.selectionRect = undefined;
    item.note = this.popoverTextareaEl?.value ?? item.note;
    this.refreshItemTarget(item);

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
    this.refreshItemTarget(item);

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
      ? t.confirm
      : activeItem?.move
        ? t.confirmMove
        : t.confirmReference;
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
      rmBtn.title = t.removeReference;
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
        this.popoverChipEl.textContent = t.referencedCount(item.elements.length);
        this.popoverChipEl.title =
          item.target.references?.map((r) => r.selector).join('\n') || item.target.selector;
      } else if (item.move) {
        const moveDesc = describeDisplacement(item.move.from, item.move.to, 'px', locale);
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

    this.renderPopoverSource();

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

  private renderPopoverSource(): void {
    const item = this.items.find((i) => i.id === this.activeItemId);
    if (!item || !this.popoverSourceEl) return;

    const loc = item.elements.length === 1 ? item.target.sourceLocation : undefined;
    let text = '';
    if (loc?.file) {
      text = `${loc.file}${loc.line ? `:${loc.line}` : ''}${loc.componentName ? ` (${loc.componentName})` : ''}`;
    } else if (loc?.componentName) {
      text = t.component(loc.componentName);
    } else if (isFrameElement(item.element) && !getFrameDocument(item.element)) {
      text = t.crossOriginFrame;
    }
    this.popoverSourceEl.textContent = text;
    this.popoverSourceEl.style.display = text ? 'block' : 'none';
  }

  private confirmActivePopover(): void {
    if (!this.activeItemId || !this.popoverTextareaEl) return;
    const item = this.items.find((i) => i.id === this.activeItemId);
    if (!item) return;

    item.note = this.popoverTextareaEl.value.trim();
    item.confirmed = true;
    this.refreshItemTarget(item);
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

  private setAsideItems(): void {
    this.lastBatch = this.items.filter((item) => item.confirmed);
    this.items = [];
    this.activeItemId = null;
  }

  private restoreLastBatch(): void {
    if (this.lastBatch.length === 0) return;
    this.items = [...this.lastBatch, ...this.items];
    this.lastBatch = [];
    if (this.active) {
      this.snackbarEl?.classList.remove('show');
      this.renderAll();
    } else {
      this.activate();
    }
  }

  private clearAllItems(notify = false): void {
    this.setAsideItems();
    this.hoveredItemId = null;
    this.focusedRefEl = null;
    this.previewParentEl = null;
    this.popoverEl?.classList.remove('open');
    this.renderAll();
    if (notify) {
      this.showSnackbar(t.cleared, 5000, undefined, this.getRestoreAction(t.undo));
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

  private formatHoverLabel(el: Element, rect: { width: number; height: number }): string {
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

    const rect = getViewportRect(this.hoveredEl);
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

      const dir = describeDisplacement({ x: startX, y: startY }, { x: curX, y: curY }, 'px', locale);
      this.dragPillEl.textContent = t.dragArrow(dir);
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

    this.dragMatchedEls = withFramesHittable(() => findElementsInRegion(document, r));
    this.renderMatchHighlights();

    const hitText =
      this.dragMatchedEls.length > 0 ? ` · ${t.dragHits(this.dragMatchedEls.length)}` : '';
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
    const shift = this.getAnchorShift(item);
    return {
      x: Math.round(item.selectionRect.x + shift.x),
      y: Math.round(item.selectionRect.y + shift.y),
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
      const rect = getViewportRect(el);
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
      const parentRect = getViewportRect(this.previewParentEl);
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
        const r = getViewportRect(el);
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      });
    const union = computeUnionRect(rects) ?? this.getItemSelectionViewportRect(item);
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

      const move = this.getItemMove(item);
      if (move) {
        this.populateArrowSvg(
          nodes.arrowSvg,
          move.from.x,
          move.from.y,
          move.to.x,
          move.to.y,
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
            ? t.pinMove(describeDisplacement(item.move.from, item.move.to, 'px', locale))
            : item.elements.length > 1
              ? t.pinReference(t.componentCount(item.elements.length))
              : t.pinReference(item.target.selector)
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
    entries.forEach(({ item }) => this.refreshItemTarget(item));
    return {
      mode: 'web',
      locale,
      context: {
        url: redactUrl(window.location.href),
        title: document.title || '',
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          dpr: window.devicePixelRatio || 1,
        },
        userAgent: navigator.userAgent,
      },
      items: entries.map(({ item, note }) => ({ note, target: item.target })),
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
            ? t.movedBy(describeDisplacement(item.move.from, item.move.to, 'px', locale))
            : t.referenceOnly
          : t.noteMissing);

      const metaEl = document.createElement('span');
      metaEl.className = 'p2a-list-meta';
      metaEl.textContent =
        item.elements.length > 1
          ? t.listReferences(item.elements.length, item.target.selector)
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
      delBtn.title = t.deleteItem;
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
      const rect = getViewportRect(targetItem.element);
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
      this.previewCodeEl.textContent = renderWebBatchText(payload);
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
            ? t.movedBy(describeDisplacement(item.move.from, item.move.to, 'px', locale))
            : t.referenceOnly);

        const metaEl = document.createElement('span');
        metaEl.className = 'p2a-preview-row-meta';
        metaEl.textContent =
          item.elements.length > 1
            ? t.previewReferences(
                item.elements.length,
                item.target.selector,
                `${item.target.rect.w}×${item.target.rect.h}`,
              )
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
      this.showSnackbar(t.needItemToPreview);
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
      this.showSnackbar(t.needItemToCopy);
      return;
    }

    await this.sources.whenSettled(SOURCE_WAIT_MS);
    const copied = await copyTextToClipboard(
      renderWebBatchText(this.buildRequestPayload(effective)),
    );
    if (copied) {
      this.showSnackbar(t.copiedItems(effective.length));
    } else {
      this.offerManualCopy();
    }
  }

  private offerManualCopy(): void {
    this.openPreviewModal();
    if (this.previewCodeEl) {
      window.getSelection()?.selectAllChildren(this.previewCodeEl);
    }
    this.showSnackbar(t.copyBlocked, 5000);
  }

  private getRestoreAction(label: string): { label: string; run: () => void } | undefined {
    if (this.lastBatch.length === 0) return undefined;
    return { label, run: () => this.restoreLastBatch() };
  }

  /** Closes the picker after a hand-off. The drafts stay one click away in case it went wrong. */
  private finishBatch(message: string): void {
    this.setAsideItems();
    this.popoverEl?.classList.remove('open');
    this.renderAll();
    this.deactivate(true);
    this.showSnackbar(
      message,
      6000,
      () => {
        if (!this.active) this.destroyHost();
      },
      this.getRestoreAction(t.continueEditing),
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
      this.listToggleBtnEl.textContent = t.itemCount(totalCount);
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
        ? t.working
        : `${this.hubOnline ? t.submit : t.copy} (${SUBMIT_SHORTCUT_LABEL})`;
      this.submitBtnEl.title = this.hubOnline
        ? t.submitTitle
        : t.copyTitle;
    }
    if (this.restoreBtnEl) {
      this.restoreBtnEl.hidden = totalCount > 0 || this.lastBatch.length === 0;
      this.restoreBtnEl.textContent = t.restore(this.lastBatch.length);
    }
    if (this.screenshotCheckboxEl) {
      this.screenshotCheckboxEl.disabled = !this.hubOnline;
    }
    if (this.previewSubmitBtnEl) {
      this.previewSubmitBtnEl.hidden = !this.hubOnline;
    }
    if (this.previewCopyBtnEl) {
      this.previewCopyBtnEl.classList.toggle('p2a-btn-primary', !this.hubOnline);
      this.previewCopyBtnEl.classList.toggle('p2a-btn-tonal', this.hubOnline);
    }
    if (this.previewSubEl) {
      this.previewSubEl.textContent = this.hubOnline
        ? t.previewSubOnline
        : t.previewSubOffline;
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

  private showSnackbar(
    message: string,
    durationMs = 3800,
    onDismiss?: () => void,
    action?: { label: string; run: () => void },
  ): void {
    if (!this.snackbarEl) return;
    if (this.snackbarTimer !== null) {
      window.clearTimeout(this.snackbarTimer);
      this.snackbarTimer = null;
    }
    this.snackbarEl.textContent = message;
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'p2a-snackbar-action';
      button.textContent = action.label;
      button.addEventListener('click', action.run);
      this.snackbarEl.appendChild(button);
    }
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
      url: redactUrl(window.location.href),
      title: document.title || window.location.hostname || 'Untitled page',
      markdown:
        effective.length > 0
          ? renderWebBatchText(payload)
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
      this.showSnackbar(t.needItemToSubmit);
      return;
    }

    const expectedHub = this.hubOnline;
    this.submitting = true;
    this.renderHud();

    try {
      const [health] = await Promise.all([
        this.refreshHubState(),
        this.sources.whenSettled(SOURCE_WAIT_MS),
      ]);
      const payload = this.buildRequestPayload(
        readyItems.map((item) => ({ item, note: item.note })),
      );

      if (!health?.ok) {
        const problem =
          health && !health.offline ? t.hubBroken(health.error) : t.hubGone;
        await this.copyInsteadOfSubmit(payload, expectedHub ? problem : undefined);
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

      const response = await chrome.runtime
        .sendMessage<ExtensionMessage, SubmitBatchMessageResponse>({
          type: 'SUBMIT_BATCH',
          payload,
        })
        .catch(() => undefined);

      if (!response?.ok) {
        await this.copyInsteadOfSubmit(
          payload,
          response && !response.offline ? t.submitFailed(response.error) : t.hubGone,
        );
        return;
      }

      const copied =
        response.data.clipboardCopied || (await copyTextToClipboard(response.data.markdown));
      const outcome = t.submitted(readyItems.length, copied);
      this.finishBatch(screenshotFailed ? `${outcome}${t.screenshotFailed}` : outcome);
    } finally {
      this.submitting = false;
      if (this.active) {
        this.renderHud();
      }
    }
  }

  /** `problem` is set only when the user expected the Hub to take the batch. */
  private async copyInsteadOfSubmit(
    payload: SubmitWebBatchRequest,
    problem?: string,
  ): Promise<void> {
    if (!(await copyTextToClipboard(renderWebBatchText(payload)))) {
      this.offerManualCopy();
      return;
    }
    const outcome = t.copiedItems(payload.items.length);
    this.finishBatch(problem ? t.afterProblem(problem, outcome) : outcome);
  }
}

const replySources = new SourceResolver();

function buildReplyTargetFromElement(
  el: Element | null,
  fallbackSelector?: string,
  fallbackRect?: RectPx,
): WebTarget {
  if (el && el.isConnected) {
    const rect = toRectPx(getViewportRect(el));
    const scope = buildScope(el);
    const sourceLocation = replySources.locate(probeElementSource(el));
    return {
      kind: 'web',
      selector: buildCssSelector(el),
      ...(scope ? { scope } : {}),
      breadcrumb: buildBreadcrumb(el),
      tagName: el.tagName.toLowerCase(),
      rect: { ...rect, w: Math.max(1, rect.w), h: Math.max(1, rect.h) },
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
  const buildTarget = () =>
    buildReplyTargetFromElement(ctx.element, ctx.annotation.selector, ctx.annotation.rect);
  buildTarget();
  await replySources.whenSettled(SOURCE_WAIT_MS);
  const target = buildTarget();
  const note = t.replyNote(ctx.annotation.label, ctx.replyText);
  const payload: SubmitWebBatchRequest = {
    mode: 'web',
    locale,
    context: {
      url: redactUrl(window.location.href),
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
      return { ok: true, message: t.replyDelivered(response.data.batch.id) };
    }
  } catch {
    // Fall through to clipboard fallback
  }

  const copied = await copyTextToClipboard(renderWebBatchText(payload));
  return copied
    ? { ok: true, message: t.replyCopied }
    : { ok: false, message: t.replyFailed };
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

  const handleWebMcpRequest = (event: Event): void => {
    const detail = (event as CustomEvent<WebMcpRequestDetail>).detail;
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
  };

  void chrome.storage.local
    .get(STORAGE_KEYS.webMcpBridge)
    .then((stored) => {
      if (stored[STORAGE_KEYS.webMcpBridge] === true) {
        document.addEventListener(WEBMCP_REQUEST_EVENT, handleWebMcpRequest);
      }
    })
    .catch(() => undefined);

  trackContextTarget();
  void loadLocale();

  /** The Hub replays active overlays on every reconnect, and not every tab exposes its URL to
   *  the background worker, so what applies here is decided here. */
  const renderHubOverlay = (payload: AgentOverlayPayload): AiOverlayRenderResult => {
    const active = aiOverlay.getActiveOverlay();
    if (
      !matchesOverlayUrlPattern(window.location.href, payload.urlPattern) ||
      (active && active.createdAt >= payload.createdAt)
    ) {
      return { matchedCount: 0, unmatchedIds: [] };
    }
    return aiOverlay.renderOverlay(payload);
  };

  // Pull any active AI overlay already waiting in Hub for this page URL
  void chrome.runtime
    .sendMessage<ExtensionMessage, OverlayActionResponse>({
      type: 'FETCH_MATCHING_OVERLAYS',
      url: window.location.href,
    })
    .then((res) => {
      if (res?.ok && res.overlays && res.overlays.length > 0) {
        renderHubOverlay(res.overlays[0]!);
      }
    })
    .catch(() => undefined);

  chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const msg = rawMessage as ExtensionMessage | undefined;
    if (!msg || typeof msg.type !== 'string') {
      return false;
    }

    if (msg.type === 'POINT2AI_TOGGLE') {
      void loadLocale().then(() => {
        const active = overlay.toggle(msg.initialMode, msg.forceOpen);
        sendResponse({ ok: true, active } satisfies ToggleResponse);
      });
      return true;
    }

    if (msg.type === 'POINT2AI_ANNOTATE_CONTEXT_TARGET') {
      const target = getContextTarget();
      void loadLocale().then(() => {
        const active = overlay.annotateContextTarget(target);
        sendResponse({ ok: true, active } satisfies ToggleResponse);
      });
      return true;
    }

    if (msg.type === 'POINT2AI_RENDER_AI_OVERLAY') {
      const rendered = renderHubOverlay(msg.overlay);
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
