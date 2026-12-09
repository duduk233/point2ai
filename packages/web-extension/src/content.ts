import type {
  SourceLocation,
  SubmitWebBatchRequest,
  WebTarget,
} from '@point2ai/protocol';
import type {
  CaptureScreenshotResponse,
  ExtensionMessage,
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

interface AnnotatedItemDraft {
  id: string;
  element: Element;
  note: string;
  confirmed: boolean;
  target: WebTarget;
}

interface ContentWindow extends Window {
  __POINT2AI_CONTENT_INITIALIZED__?: boolean;
}

const HOST_ID = 'point2ai-shadow-host';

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
  private activeItemId: string | null = null;
  private hoveredEl: Element | null = null;
  private hoverRafPending = false;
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
      this.deactivate();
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
        <textarea class="p2a-textarea" placeholder="描述你想修改的样式、交互或文案问题…"></textarea>
        <div class="p2a-popover-actions">
          <button type="button" class="p2a-btn p2a-btn-danger" data-action="delete">删除</button>
          <button type="button" class="p2a-btn p2a-btn-primary" data-action="confirm">确认 (⌘↵)</button>
        </div>
      </div>
      <div class="p2a-hud" role="toolbar" aria-label="point2ai 工具栏">
        <span class="p2a-hud-brand">
          <span class="p2a-hud-dot"></span>
          <span class="p2a-hud-count">point2ai · 已标 0 项</span>
        </span>
        <span class="p2a-divider"></span>
        <label class="p2a-check">
          <input type="checkbox" checked data-action="toggle-screenshot" />
          <span>附带干净截图</span>
        </label>
        <span class="p2a-divider"></span>
        <div class="p2a-hud-actions">
          <button type="button" class="p2a-btn p2a-btn-text" data-action="clear">清空</button>
          <button type="button" class="p2a-btn p2a-btn-primary" data-action="submit">提交 (⌘↵)</button>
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

    this.popoverDeleteBtn?.addEventListener('click', () => {
      if (this.activeItemId) {
        this.deleteItem(this.activeItemId);
      }
    });

    this.popoverTextareaEl?.addEventListener('input', () => {
      this.popoverTextareaEl?.classList.remove('invalid');
    });

    this.popoverTextareaEl?.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.confirmActivePopover();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.cancelActivePopover();
      }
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
      this.deactivate();
    });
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

    if (this.hudEl) this.hudEl.style.display = 'flex';
    if (this.itemsLayerEl) this.itemsLayerEl.style.display = 'block';
    if (this.screenshotCheckboxEl) {
      this.screenshotCheckboxEl.checked = this.attachScreenshot;
    }

    document.addEventListener('mousemove', this.handleMouseMove, true);
    document.addEventListener('click', this.handleDocumentClick, true);
    document.addEventListener('keydown', this.handleKeyDown, true);
    window.addEventListener('scroll', this.handleViewportChange, true);
    window.addEventListener('resize', this.handleViewportChange, true);

    this.renderAll();
  }

  private deactivate(keepSnackbar = false): void {
    this.active = false;
    this.hoveredEl = null;
    this.activeItemId = null;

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
    this.hostEl?.remove();
    this.hostEl = null;
    this.shadowRoot = null;
    this.rootEl = null;
    this.hoverBoxEl = null;
    this.hoverPillEl = null;
    this.itemsLayerEl = null;
    this.popoverEl = null;
    this.hudEl = null;
    this.snackbarEl = null;
  }

  private isInsideHost(event: Event): boolean {
    if (!this.hostEl) return false;
    if (typeof event.composedPath === 'function' && event.composedPath().includes(this.hostEl)) {
      return true;
    }
    return event.target instanceof Node && this.hostEl.contains(event.target);
  }

  private handleMouseMove = (event: MouseEvent): void => {
    if (!this.active) return;

    if (this.isInsideHost(event)) {
      this.hoveredEl = null;
      this.renderHover();
      return;
    }

    const candidates = document.elementsFromPoint(event.clientX, event.clientY);
    const target = candidates.find(
      (el) => el !== this.hostEl && el.tagName !== 'HTML' && !this.hostEl?.contains(el),
    );
    this.hoveredEl = target ?? null;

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
    if (event.button !== 0) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const candidates = document.elementsFromPoint(event.clientX, event.clientY);
    const target = candidates.find(
      (el) => el !== this.hostEl && el.tagName !== 'HTML' && !this.hostEl?.contains(el),
    );
    if (!target) return;

    this.selectElement(target);
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (this.activeItemId) {
        this.cancelActivePopover();
      } else {
        this.deactivate();
      }
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (this.activeItemId) {
        this.confirmActivePopover();
      } else {
        void this.submitAll();
      }
    }
  };

  private handleViewportChange = (): void => {
    if (!this.active) return;
    this.renderHover();
    this.renderItems();
    this.positionPopover();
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
    // Discard an empty unconfirmed draft before creating a new one
    if (this.activeItemId) {
      const current = this.items.find((i) => i.id === this.activeItemId);
      if (current && !current.confirmed && !this.popoverTextareaEl?.value.trim()) {
        this.items = this.items.filter((i) => i.id !== current.id);
      } else if (current && this.popoverTextareaEl?.value.trim()) {
        current.note = this.popoverTextareaEl.value.trim();
        current.confirmed = true;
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
    this.openPopover(draft.id);
    this.renderAll();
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
    this.popoverTextareaEl.classList.remove('invalid');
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
      this.popoverTextareaEl.focus();
      return;
    }

    item.note = note;
    item.confirmed = true;
    item.target = this.captureTarget(item.element);
    this.activeItemId = null;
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
    this.popoverEl?.classList.remove('open');
    this.renderAll();
  }

  private deleteItem(itemId: string): void {
    this.items = this.items.filter((i) => i.id !== itemId);
    if (this.activeItemId === itemId) {
      this.activeItemId = null;
      this.popoverEl?.classList.remove('open');
    }
    this.renderAll();
  }

  private clearAllItems(): void {
    this.items = [];
    this.activeItemId = null;
    this.popoverEl?.classList.remove('open');
    this.renderAll();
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
    if (rect.width <= 0 && rect.height <= 0) {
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
    const pillTop = rect.top >= 32 ? rect.top - 26 : Math.min(window.innerHeight - 28, rect.bottom + 6);
    const pillLeft = Math.max(8, Math.min(window.innerWidth - 220, rect.left));
    this.hoverPillEl.style.top = `${pillTop}px`;
    this.hoverPillEl.style.left = `${pillLeft}px`;
  }

  private renderItems(): void {
    if (!this.itemsLayerEl) return;
    this.itemsLayerEl.innerHTML = '';

    this.items.forEach((item, idx) => {
      if (!item.element.isConnected) return;
      const rect = item.element.getBoundingClientRect();
      const isActive = item.id === this.activeItemId;

      const box = document.createElement('div');
      box.className = isActive ? 'p2a-item-box active' : 'p2a-item-box';
      box.style.left = `${rect.left}px`;
      box.style.top = `${rect.top}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
      this.itemsLayerEl?.appendChild(box);

      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = isActive ? 'p2a-pin active' : 'p2a-pin';
      pin.textContent = String(idx + 1);
      pin.title = item.note || item.target.selector;
      const pinX = Math.max(16, Math.min(window.innerWidth - 16, rect.left));
      const pinY = Math.max(16, Math.min(window.innerHeight - 16, rect.top));
      pin.style.left = `${pinX}px`;
      pin.style.top = `${pinY}px`;
      pin.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openPopover(item.id);
        this.renderItems();
      });
      this.itemsLayerEl?.appendChild(pin);
    });
  }

  private positionPopover(): void {
    if (!this.popoverEl || !this.activeItemId) return;
    const item = this.items.find((i) => i.id === this.activeItemId);
    if (!item || !item.element.isConnected) return;

    const rect = item.element.getBoundingClientRect();
    const popW = 320;
    const popH = this.popoverEl.offsetHeight || 200;
    const margin = 12;

    let left = rect.right + margin;
    if (left + popW > window.innerWidth - margin) {
      left = rect.left - popW - margin;
    }
    if (left < margin) {
      left = Math.max(margin, Math.min(window.innerWidth - popW - margin, rect.left));
    }

    let top = rect.top;
    if (top + popH > window.innerHeight - 86) {
      top = Math.max(margin, window.innerHeight - 86 - popH);
    }
    if (top < margin) {
      top = margin;
    }

    this.popoverEl.style.left = `${left}px`;
    this.popoverEl.style.top = `${top}px`;
  }

  private renderHud(): void {
    const confirmedCount = this.items.filter((i) => i.confirmed).length;
    if (this.hudCountEl) {
      this.hudCountEl.textContent = `point2ai · 已标 ${confirmedCount} 项`;
    }
    if (this.submitBtnEl) {
      this.submitBtnEl.disabled = this.submitting;
      this.submitBtnEl.textContent = this.submitting ? '提交中…' : '提交 (⌘↵)';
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

  private async captureCleanScreenshot(): Promise<string | undefined> {
    if (!this.hostEl) return undefined;
    const prevDisplay = this.hostEl.style.display;
    this.hostEl.style.display = 'none';
    try {
      await nextAnimationFrame();
      await nextAnimationFrame();
      const res = (await chrome.runtime.sendMessage<ExtensionMessage, CaptureScreenshotResponse>({
        type: 'CAPTURE_CLEAN_SCREENSHOT',
      })) as CaptureScreenshotResponse | undefined;
      return res?.ok ? res.dataUrl : undefined;
    } catch {
      return undefined;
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
      let cleanScreenshotBase64: string | undefined;
      if (this.attachScreenshot) {
        cleanScreenshotBase64 = await this.captureCleanScreenshot();
      }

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
        cleanScreenshotBase64,
      };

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

        const msg = copied
          ? `已提交 ${readyItems.length} 条批注并写入剪贴板`
          : `已提交 ${readyItems.length} 条批注到 Hub`;

        this.deactivate(true);
        this.showSnackbar(msg, 3500, () => {
          if (!this.active) this.destroyHost();
        });
        return;
      }

      // Offline fallback: copy protocol-formatted Markdown directly to clipboard
      const fallbackMarkdown = renderWebBatchMarkdownFallback(payload);
      const copied = await copyTextToClipboard(fallbackMarkdown);
      if (copied) {
        this.showSnackbar('Hub 未启动，已复制纯文本批注到剪贴板', 4200);
      } else {
        this.showSnackbar(response?.error ?? '提交失败且无法写入剪贴板', 4200);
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
    if (!msg || msg.type !== 'POINT2AI_TOGGLE') {
      return false;
    }

    const active = overlay.toggle();
    const res: ToggleResponse = { ok: true, active };
    sendResponse(res);
    return false;
  });
})();
