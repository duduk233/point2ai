import type {
  SourceLocation,
  SubmitWebBatchRequest,
  WebTarget,
} from '@point2ai/protocol';
import type {
  CaptureScreenshotResponse,
  ExtensionMessage,
  HubHealthResponse,
  SubmitBatchMessageResponse,
  ToggleResponse,
} from './messages.js';
import {
  buildBreadcrumb,
  buildCssSelector,
  extractAttributes,
  extractComputedStyles,
  extractTextPreview,
  renderWebBatchMarkdownFallback,
  sanitizeOuterHtml,
} from './selector.js';
import { CONTENT_STYLES } from './styles.js';
import {
  type Point2D,
  computeHoverPillPosition,
  computePopoverPosition,
  getSubmitShortcutLabel,
  isMacOs,
  isRectOutsideViewport,
  resolvePinPosition,
} from './utils.js';

interface AnnotatedItemDraft {
  id: string;
  element: Element;
  note: string;
  confirmed: boolean;
  target: WebTarget;
}

interface ItemDomNodes {
  box: HTMLDivElement;
  pin: HTMLButtonElement;
  pinPos: Point2D;
  visible: boolean;
}

interface ContentWindow extends Window {
  __POINT2AI_CONTENT_INITIALIZED__?: boolean;
}

const HOST_ID = 'point2ai-shadow-host';
const CURSOR_STYLE_ID = 'point2ai-cursor-style';
const PICKING_ATTR = 'data-point2ai-picking';
const IS_MAC = isMacOs();
const SUBMIT_SHORTCUT_LABEL = getSubmitShortcutLabel(IS_MAC);

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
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

class Point2AiOverlay {
  private active = false;
  private submitting = false;
  private attachScreenshot = true;
  private items: AnnotatedItemDraft[] = [];
  private itemNodes = new Map<string, ItemDomNodes>();
  private activeItemId: string | null = null;
  private hoveredEl: Element | null = null;
  private lastMouseX: number | null = null;
  private lastMouseY: number | null = null;
  private hoverRafPending = false;
  private viewportRafPending = false;
  private probeInjected = false;
  private snackbarTimer: number | null = null;

  private hostEl: HTMLDivElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private rootEl: HTMLDivElement | null = null;
  private hoverBoxEl: HTMLDivElement | null = null;
  private hoverPillEl: HTMLDivElement | null = null;
  private itemsLayerEl: HTMLDivElement | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private popoverBadgeEl: HTMLSpanElement | null = null;
  private popoverChipEl: HTMLSpanElement | null = null;
  private popoverSourceEl: HTMLDivElement | null = null;
  private popoverTextareaEl: HTMLTextAreaElement | null = null;
  private popoverErrorEl: HTMLDivElement | null = null;
  private popoverCancelBtn: HTMLButtonElement | null = null;
  private popoverConfirmBtn: HTMLButtonElement | null = null;
  private popoverDeleteBtn: HTMLButtonElement | null = null;
  private hudEl: HTMLDivElement | null = null;
  private hudCountEl: HTMLSpanElement | null = null;
  private screenshotCheckboxEl: HTMLInputElement | null = null;
  private clearBtnEl: HTMLButtonElement | null = null;
  private submitBtnEl: HTMLButtonElement | null = null;
  private exitBtnEl: HTMLButtonElement | null = null;
  private snackbarEl: HTMLDivElement | null = null;

  toggle(): boolean {
    if (this.active) {
      this.exitPicker();
    } else {
      this.activate();
    }
    return this.active;
  }

  private ensureHost(): void {
    if (this.hostEl && this.shadowRoot && this.hostEl.isConnected) {
      return;
    }

    const existing = document.getElementById(HOST_ID);
    if (existing) {
      existing.remove();
    }

    const host = document.createElement('div');
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = CONTENT_STYLES;
    shadow.appendChild(style);

    const root = document.createElement('div');
    root.className = 'p2a-root';
    root.innerHTML = `
      <div class="p2a-hover-box"></div>
      <div class="p2a-hover-pill"></div>
      <div class="p2a-items-layer"></div>
      <div class="p2a-popover" role="dialog" aria-label="point2ai 批注">
        <div class="p2a-popover-header">
          <span class="p2a-badge"></span>
          <span class="p2a-chip"></span>
        </div>
        <div class="p2a-source-line" style="display:none"></div>
        <textarea class="p2a-textarea" placeholder="描述你想修改的样式、交互或文案问题（Enter 确认，Shift+Enter 换行）…"></textarea>
        <div class="p2a-error-text" role="alert"></div>
        <div class="p2a-popover-actions">
          <button type="button" class="p2a-btn p2a-btn-danger" data-action="delete">删除</button>
          <div class="p2a-popover-actions-right">
            <button type="button" class="p2a-btn p2a-btn-text" data-action="cancel">取消</button>
            <button type="button" class="p2a-btn p2a-btn-primary" data-action="confirm">确认 (Enter)</button>
          </div>
        </div>
      </div>
      <div class="p2a-hud" role="toolbar" aria-label="point2ai 工具栏">
        <span class="p2a-hud-brand">
          <span class="p2a-hud-dot"></span>
          <span class="p2a-hud-count">point2ai · 点击页面任意元素开始批注</span>
        </span>
        <span class="p2a-divider"></span>
        <label class="p2a-check">
          <input type="checkbox" checked data-action="toggle-screenshot" />
          <span>附带无标注页面原图</span>
        </label>
        <span class="p2a-divider"></span>
        <div class="p2a-hud-actions">
          <button type="button" class="p2a-btn p2a-btn-text" data-action="clear">清空</button>
          <button type="button" class="p2a-btn p2a-btn-primary" data-action="submit">提交 (${SUBMIT_SHORTCUT_LABEL})</button>
          <button type="button" class="p2a-btn p2a-btn-tonal" data-action="exit">退出 (Esc)</button>
        </div>
      </div>
      <div class="p2a-snackbar" role="status" aria-live="polite"></div>
    `;

    shadow.appendChild(root);
    document.documentElement.appendChild(host);

    this.hostEl = host;
    this.shadowRoot = shadow;
    this.rootEl = root;
    this.hoverBoxEl = root.querySelector('.p2a-hover-box');
    this.hoverPillEl = root.querySelector('.p2a-hover-pill');
    this.itemsLayerEl = root.querySelector('.p2a-items-layer');
    this.popoverEl = root.querySelector('.p2a-popover');
    this.popoverBadgeEl = root.querySelector('.p2a-badge');
    this.popoverChipEl = root.querySelector('.p2a-chip');
    this.popoverSourceEl = root.querySelector('.p2a-source-line');
    this.popoverTextareaEl = root.querySelector('.p2a-textarea');
    this.popoverErrorEl = root.querySelector('.p2a-error-text');
    this.popoverCancelBtn = root.querySelector('[data-action="cancel"]');
    this.popoverConfirmBtn = root.querySelector('[data-action="confirm"]');
    this.popoverDeleteBtn = root.querySelector('[data-action="delete"]');
    this.hudEl = root.querySelector('.p2a-hud');
    this.hudCountEl = root.querySelector('.p2a-hud-count');
    this.screenshotCheckboxEl = root.querySelector('[data-action="toggle-screenshot"]');
    this.clearBtnEl = root.querySelector('[data-action="clear"]');
    this.submitBtnEl = root.querySelector('[data-action="submit"]');
    this.exitBtnEl = root.querySelector('[data-action="exit"]');
    this.snackbarEl = root.querySelector('.p2a-snackbar');

    this.bindUiEvents();
  }

  private bindUiEvents(): void {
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
      this.clearPopoverValidationError();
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
    });

    this.clearBtnEl?.addEventListener('click', () => {
      this.clearAllItems();
    });

    this.submitBtnEl?.addEventListener('click', () => {
      void this.submitAll();
    });

    this.exitBtnEl?.addEventListener('click', () => {
      this.exitPicker();
    });
  }

  private isSubmitShortcut(event: KeyboardEvent): boolean {
    if (event.key !== 'Enter' || event.altKey || event.shiftKey) return false;
    return IS_MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  }

  private mountCursorStyle(): void {
    document.documentElement.setAttribute(PICKING_ATTR, '1');
    if (document.getElementById(CURSOR_STYLE_ID)) return;
    const styleEl = document.createElement('style');
    styleEl.id = CURSOR_STYLE_ID;
    styleEl.textContent = `html[${PICKING_ATTR}="1"], html[${PICKING_ATTR}="1"] * { cursor: crosshair !important; }`;
    (document.head || document.documentElement).appendChild(styleEl);
  }

  private unmountCursorStyle(): void {
    document.documentElement.removeAttribute(PICKING_ATTR);
    document.getElementById(CURSOR_STYLE_ID)?.remove();
  }

  private ensurePageProbe(): void {
    if (this.probeInjected) return;
    if (document.querySelector('script[data-point2ai-probe-script="1"]')) {
      this.probeInjected = true;
      return;
    }

    try {
      const script = document.createElement('script');
      script.src = chrome.runtime.getURL('page-probe.js');
      script.dataset.point2aiProbeScript = '1';
      script.async = false;
      (document.head || document.documentElement).appendChild(script);
      this.probeInjected = true;
    } catch {
      // Non-fatal if CSP blocks external extension script
    }
  }

  private probeSourceLocation(el: Element): SourceLocation | undefined {
    const reqId = `p2a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    let result: SourceLocation | undefined;

    const onResponse = (event: Event) => {
      const detail = (event as CustomEvent<{ requestId?: string; sourceLocation?: SourceLocation }>)
        .detail;
      if (detail?.requestId === reqId) {
        result = detail.sourceLocation;
      }
    };

    document.addEventListener('point2ai:probe-response', onResponse);
    el.setAttribute('data-point2ai-probe', reqId);

    try {
      document.dispatchEvent(
        new CustomEvent('point2ai:probe-request', {
          detail: { requestId: reqId },
        }),
      );
    } finally {
      el.removeAttribute('data-point2ai-probe');
      document.removeEventListener('point2ai:probe-response', onResponse);
    }

    return result;
  }

  private activate(): void {
    if (this.active) return;
    this.active = true;
    this.ensureHost();
    this.ensurePageProbe();
    this.mountCursorStyle();

    if (this.snackbarTimer !== null) {
      window.clearTimeout(this.snackbarTimer);
      this.snackbarTimer = null;
    }
    this.snackbarEl?.classList.remove('show');

    if (this.hudEl) this.hudEl.style.display = 'flex';
    if (this.itemsLayerEl) this.itemsLayerEl.style.display = 'block';
    if (this.screenshotCheckboxEl) {
      this.screenshotCheckboxEl.checked = this.attachScreenshot;
    }

    document.addEventListener('pointerdown', this.handlePointerBlock, true);
    document.addEventListener('mousedown', this.handlePointerBlock, true);
    document.addEventListener('mouseup', this.handlePointerBlock, true);
    document.addEventListener('touchstart', this.handlePointerBlock, {
      capture: true,
      passive: false,
    });
    document.addEventListener('mousemove', this.handleMouseMove, true);
    document.addEventListener('click', this.handleDocumentClick, true);
    document.addEventListener('keydown', this.handleKeyDown, true);
    window.addEventListener('scroll', this.handleViewportChange, true);
    window.addEventListener('resize', this.handleViewportChange, true);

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
    this.activeItemId = null;
    this.lastMouseX = null;
    this.lastMouseY = null;
    this.hoverRafPending = false;
    this.viewportRafPending = false;

    this.unmountCursorStyle();

    document.removeEventListener('pointerdown', this.handlePointerBlock, true);
    document.removeEventListener('mousedown', this.handlePointerBlock, true);
    document.removeEventListener('mouseup', this.handlePointerBlock, true);
    document.removeEventListener('touchstart', this.handlePointerBlock, true);
    document.removeEventListener('mousemove', this.handleMouseMove, true);
    document.removeEventListener('click', this.handleDocumentClick, true);
    document.removeEventListener('keydown', this.handleKeyDown, true);
    window.removeEventListener('scroll', this.handleViewportChange, true);
    window.removeEventListener('resize', this.handleViewportChange, true);

    if (this.hoverBoxEl) this.hoverBoxEl.style.display = 'none';
    if (this.hoverPillEl) this.hoverPillEl.style.display = 'none';
    if (this.popoverEl) this.popoverEl.classList.remove('open');

    if (keepSnackbar) {
      if (this.hudEl) this.hudEl.style.display = 'none';
      if (this.itemsLayerEl) this.itemsLayerEl.style.display = 'none';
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
    this.hostEl = null;
    this.shadowRoot = null;
    this.rootEl = null;
    this.hoverBoxEl = null;
    this.hoverPillEl = null;
    this.itemsLayerEl = null;
    this.popoverEl = null;
    this.popoverBadgeEl = null;
    this.popoverChipEl = null;
    this.popoverSourceEl = null;
    this.popoverTextareaEl = null;
    this.popoverErrorEl = null;
    this.popoverCancelBtn = null;
    this.popoverConfirmBtn = null;
    this.popoverDeleteBtn = null;
    this.hudEl = null;
    this.hudCountEl = null;
    this.screenshotCheckboxEl = null;
    this.clearBtnEl = null;
    this.submitBtnEl = null;
    this.exitBtnEl = null;
    this.snackbarEl = null;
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

  private handleMouseMove = (event: MouseEvent): void => {
    if (!this.active) return;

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
        if (this.active) {
          this.renderHover();
        }
      });
    }
  };

  private handleDocumentClick = (event: MouseEvent): void => {
    if (!this.active) return;
    if (this.isInsideHost(event)) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    if (event.button !== 0) return;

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
      if (this.activeItemId) {
        this.cancelActivePopover();
      } else {
        this.exitPicker();
      }
      return;
    }

    if (this.isSubmitShortcut(event)) {
      event.preventDefault();
      event.stopPropagation();
      void this.submitAll();
    }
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
      this.positionPopover();
    });
  };

  private captureTarget(el: Element): WebTarget {
    const rect = el.getBoundingClientRect();
    const selector = buildCssSelector(el);
    const breadcrumb = buildBreadcrumb(el);
    const computedStyles = extractComputedStyles(el);
    const attributes = extractAttributes(el);
    const textPreview = extractTextPreview(el);
    const outerHtmlSnippet = sanitizeOuterHtml(el, 1200);
    const sourceLocation = this.probeSourceLocation(el);

    return {
      kind: 'web',
      selector,
      breadcrumb,
      tagName: el.tagName.toLowerCase(),
      rect: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        w: Math.max(0, Math.round(rect.width)),
        h: Math.max(0, Math.round(rect.height)),
      },
      textPreview,
      attributes,
      computedStyles,
      outerHtmlSnippet,
      sourceLocation,
    };
  }

  private selectElement(el: Element): void {
    if (this.activeItemId) {
      const current = this.items.find((i) => i.id === this.activeItemId);
      const trimmed = this.popoverTextareaEl?.value.trim() ?? '';
      if (trimmed) {
        this.confirmActivePopover();
      } else if (current && !current.confirmed) {
        this.items = this.items.filter((i) => i.id !== current.id);
        this.activeItemId = null;
        this.popoverEl?.classList.remove('open');
      } else {
        this.cancelActivePopover();
      }
    }

    const existing = this.items.find((i) => i.element === el);
    if (existing) {
      this.openPopover(existing.id);
      this.renderAll();
      return;
    }

    const draft: AnnotatedItemDraft = {
      id: `item_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      element: el,
      note: '',
      confirmed: false,
      target: this.captureTarget(el),
    };

    this.items.push(draft);
    this.renderItems();
    this.openPopover(draft.id);
    this.renderAll();
  }

  private clearPopoverValidationError(): void {
    this.popoverTextareaEl?.classList.remove('invalid');
    if (this.popoverErrorEl) {
      this.popoverErrorEl.textContent = '';
      this.popoverErrorEl.classList.remove('show');
    }
  }

  private openPopover(itemId: string): void {
    const item = this.items.find((i) => i.id === itemId);
    if (!item || !this.popoverEl || !this.popoverTextareaEl) return;

    this.activeItemId = itemId;
    const index = this.items.indexOf(item) + 1;

    if (this.popoverBadgeEl) {
      this.popoverBadgeEl.textContent = `#${index}`;
    }
    if (this.popoverChipEl) {
      this.popoverChipEl.textContent = item.target.selector;
      this.popoverChipEl.title = item.target.selector;
    }
    if (this.popoverSourceEl) {
      const loc = item.target.sourceLocation;
      if (loc) {
        const lineStr = loc.line ? `:${loc.line}` : '';
        this.popoverSourceEl.textContent = `${loc.file}${lineStr}${loc.componentName ? ` (${loc.componentName})` : ''}`;
        this.popoverSourceEl.style.display = 'block';
      } else {
        this.popoverSourceEl.style.display = 'none';
      }
    }

    this.popoverTextareaEl.value = item.note;
    this.clearPopoverValidationError();
    this.popoverEl.classList.add('open');
    this.positionPopover();

    window.requestAnimationFrame(() => {
      this.popoverTextareaEl?.focus();
    });
  }

  private confirmActivePopover(): void {
    if (!this.activeItemId || !this.popoverTextareaEl) return;
    const item = this.items.find((i) => i.id === this.activeItemId);
    if (!item) return;

    const note = this.popoverTextareaEl.value.trim();
    if (!note) {
      this.popoverTextareaEl.classList.add('invalid');
      if (this.popoverErrorEl) {
        this.popoverErrorEl.textContent = '请输入批注内容';
        this.popoverErrorEl.classList.add('show');
      }
      this.positionPopover();
      this.popoverTextareaEl.focus();
      return;
    }

    item.note = note;
    item.confirmed = true;
    if (item.element.isConnected) {
      item.target = this.captureTarget(item.element);
    }
    this.activeItemId = null;
    this.clearPopoverValidationError();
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
    this.clearPopoverValidationError();
    this.popoverEl?.classList.remove('open');
    this.renderAll();
  }

  private deleteItem(itemId: string): void {
    this.items = this.items.filter((i) => i.id !== itemId);
    if (this.activeItemId === itemId) {
      this.activeItemId = null;
      this.clearPopoverValidationError();
      this.popoverEl?.classList.remove('open');
    }
    this.renderAll();
  }

  private clearAllItems(): void {
    this.items = [];
    this.activeItemId = null;
    this.clearPopoverValidationError();
    this.popoverEl?.classList.remove('open');
    this.renderAll();
  }

  private getHudReserveHeight(): number {
    if (!this.hudEl || this.hudEl.style.display === 'none') return 86;
    const h = this.hudEl.offsetHeight;
    return h > 0 ? h + 32 : 86;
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
    if (!this.hoveredEl || !this.hoveredEl.isConnected) {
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

  private getOrCreateItemNodes(itemId: string): ItemDomNodes | null {
    if (!this.itemsLayerEl) return null;
    const existing = this.itemNodes.get(itemId);
    if (existing && existing.box.isConnected && existing.pin.isConnected) {
      return existing;
    }

    const box = document.createElement('div');
    box.className = 'p2a-item-box';

    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'p2a-pin';
    pin.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openPopover(itemId);
      this.renderItems();
    });

    this.itemsLayerEl.appendChild(box);
    this.itemsLayerEl.appendChild(pin);

    const nodes: ItemDomNodes = {
      box,
      pin,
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

      if (!item.element.isConnected) {
        nodes.visible = false;
        nodes.box.style.display = 'none';
        nodes.pin.style.display = 'none';
        return;
      }

      const rect = item.element.getBoundingClientRect();
      if (isRectOutsideViewport(rect, vw, vh)) {
        nodes.visible = false;
        nodes.box.style.display = 'none';
        nodes.pin.style.display = 'none';
        return;
      }

      const isActive = item.id === this.activeItemId;
      nodes.visible = true;

      nodes.box.className = isActive ? 'p2a-item-box active' : 'p2a-item-box';
      nodes.box.style.display = 'block';
      nodes.box.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`;
      nodes.box.style.width = `${rect.width}px`;
      nodes.box.style.height = `${rect.height}px`;

      const pinPos = resolvePinPosition(rect, vw, vh, placedPins);
      placedPins.push(pinPos);
      nodes.pinPos = pinPos;

      const label = String(idx + 1);
      if (nodes.pin.textContent !== label) {
        nodes.pin.textContent = label;
      }
      nodes.pin.title = item.note || item.target.selector;
      nodes.pin.className = isActive ? 'p2a-pin active' : 'p2a-pin';
      nodes.pin.style.display = 'inline-flex';
      nodes.pin.style.setProperty('--p2a-x', `${pinPos.x}px`);
      nodes.pin.style.setProperty('--p2a-y', `${pinPos.y}px`);
    });
  }

  private positionPopover(): void {
    if (!this.popoverEl || !this.activeItemId) return;
    const item = this.items.find((i) => i.id === this.activeItemId);
    if (!item || !item.element.isConnected) return;

    const rect = item.element.getBoundingClientRect();
    const nodes = this.itemNodes.get(item.id);
    const pinPos =
      nodes?.visible
        ? nodes.pinPos
        : resolvePinPosition(rect, window.innerWidth, window.innerHeight, []);

    const popW = this.popoverEl.offsetWidth || Math.min(320, window.innerWidth - 24);
    const popH = this.popoverEl.offsetHeight || 220;
    const pos = computePopoverPosition(
      rect,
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

  private renderHud(): void {
    const confirmedCount = this.items.filter((i) => i.confirmed).length;
    if (this.hudCountEl) {
      this.hudCountEl.textContent =
        confirmedCount > 0
          ? `point2ai · 已标 ${confirmedCount} 项`
          : 'point2ai · 点击页面任意元素开始批注';
    }
    if (this.submitBtnEl) {
      this.submitBtnEl.disabled = this.submitting || confirmedCount === 0;
      this.submitBtnEl.textContent = this.submitting
        ? '提交中…'
        : `提交 (${SUBMIT_SHORTCUT_LABEL})`;
    }
    if (this.clearBtnEl) {
      this.clearBtnEl.disabled = this.items.length === 0 || this.submitting;
    }
  }

  private renderAll(): void {
    this.renderHover();
    this.renderItems();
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

  private async submitAll(): Promise<void> {
    if (this.submitting) return;

    if (this.activeItemId && this.popoverTextareaEl?.value.trim()) {
      this.confirmActivePopover();
    }

    const readyItems = this.items.filter((i) => i.confirmed && i.note.trim().length > 0);
    if (readyItems.length === 0) {
      this.showSnackbar('请先点击页面元素并填写至少一条批注');
      return;
    }

    this.submitting = true;
    this.renderHud();

    try {
      const payload: SubmitWebBatchRequest = {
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
        items: readyItems.map((item) => ({
          note: item.note,
          target: item.element.isConnected ? this.captureTarget(item.element) : item.target,
        })),
      };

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

(function initContentScript() {
  const win = window as ContentWindow;
  if (win.__POINT2AI_CONTENT_INITIALIZED__) return;
  win.__POINT2AI_CONTENT_INITIALIZED__ = true;

  const overlay = new Point2AiOverlay();

  chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const msg = rawMessage as ExtensionMessage | undefined;
    if (!msg || typeof msg.type !== 'string') {
      return false;
    }

    if (msg.type === 'POINT2AI_TOGGLE') {
      const active = overlay.toggle();
      const res: ToggleResponse = { ok: true, active };
      sendResponse(res);
      return false;
    }

    return false;
  });
})();
