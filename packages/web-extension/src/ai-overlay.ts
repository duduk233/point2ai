import type {
  AgentOverlayAnnotation,
  AgentOverlayKind,
  AgentOverlayPayload,
  RectPx,
} from '@point2ai/protocol';

export const AI_OVERLAY_HOST_ID = 'point2ai-ai-overlay-host';

export interface AiOverlayRenderResult {
  matchedCount: number;
  unmatchedIds: string[];
}

export interface AiOverlayReplyContext {
  overlay: AgentOverlayPayload;
  annotation: AgentOverlayAnnotation;
  element: Element | null;
  replyText: string;
}

export interface AiOverlayCallbacks {
  onReply: (ctx: AiOverlayReplyContext) => Promise<{ ok: boolean; message: string }>;
  onClear: (overlayId?: string) => void;
}

interface ResolvedAnnotation {
  annotation: AgentOverlayAnnotation;
  element: Element | null;
  fallbackRect?: RectPx;
}

const AI_OVERLAY_STYLES = `
:host {
  all: initial;
  --ai-surface: #FFFFFF;
  --ai-surface-subtle: #F8FAFD;
  --ai-text: #1F1F1F;
  --ai-text-muted: #5F6368;
  --ai-border: rgba(15, 23, 42, 0.14);
  --ai-shadow: 0 8px 24px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08);
  --ai-changed: #10B981;
  --ai-question: #F59E0B;
  --ai-warning: #EF4444;
  --ai-info: #0EA5E9;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Noto Sans SC", sans-serif;
  font-size: 13px;
  line-height: 1.45;
  color: var(--ai-text);
}

@media (prefers-color-scheme: dark) {
  :host {
    --ai-surface: #1E1F20;
    --ai-surface-subtle: #131314;
    --ai-text: #E8EAED;
    --ai-text-muted: #9AA0A6;
    --ai-border: rgba(255, 255, 255, 0.14);
    --ai-shadow: 0 10px 28px rgba(0, 0, 0, 0.45), 0 2px 8px rgba(0, 0, 0, 0.35);
  }
}

*, *::before, *::after {
  box-sizing: border-box;
}

[hidden] {
  display: none !important;
}

.p2a-ai-root {
  position: fixed;
  inset: 0;
  z-index: 2147483645;
  pointer-events: none;
  transition: opacity 140ms ease;
}

.p2a-ai-root.is-peeking {
  opacity: 0.05;
}

@keyframes p2aAiBorderGlow {
  0%, 100% {
    box-shadow: inset 0 0 0 2px rgba(16, 185, 129, 0.55), inset 0 0 18px rgba(14, 165, 233, 0.16);
  }
  50% {
    box-shadow: inset 0 0 0 2px rgba(14, 165, 233, 0.78), inset 0 0 24px rgba(16, 185, 129, 0.24);
  }
}

.p2a-ai-frame {
  position: fixed;
  inset: 0;
  pointer-events: none;
  animation: p2aAiBorderGlow 2.8s ease-in-out infinite;
  transition: opacity 140ms ease;
}

.p2a-ai-root.is-picker-active .p2a-ai-frame {
  opacity: 0;
}

.p2a-ai-pill {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: min(560px, calc(100vw - 24px));
  padding: 6px 12px;
  border-radius: 9999px;
  background: var(--ai-surface);
  border: 1px solid rgba(16, 185, 129, 0.45);
  box-shadow: var(--ai-shadow);
  z-index: 30;
}

.p2a-ai-pill-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ai-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.p2a-ai-pill-spark {
  color: var(--ai-changed);
  font-weight: 700;
}

.p2a-ai-pill-meta {
  font-size: 11.5px;
  color: var(--ai-text-muted);
  white-space: nowrap;
}

.p2a-ai-pill-btn {
  border: none;
  background: transparent;
  color: var(--ai-text-muted);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 9999px;
  cursor: pointer;
  white-space: nowrap;
}

.p2a-ai-pill-btn:hover {
  background: var(--ai-surface-subtle);
  color: var(--ai-text);
}

.p2a-ai-pill-btn.is-accent {
  background: rgba(16, 185, 129, 0.14);
  color: var(--ai-changed);
}

.p2a-ai-box {
  position: fixed;
  pointer-events: none;
  border-radius: 8px;
  border: 2px solid var(--ai-item-color, var(--ai-info));
  background: color-mix(in srgb, var(--ai-item-color, var(--ai-info)) 8%, transparent);
  transition: box-shadow 120ms ease;
}

.p2a-ai-box.is-focused {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ai-item-color, var(--ai-info)) 28%, transparent);
}

@keyframes p2aAiPulseRing {
  0% { transform: scale(1); opacity: 0.85; }
  70% { transform: scale(1.75); opacity: 0; }
  100% { transform: scale(1.75); opacity: 0; }
}

.p2a-ai-badge {
  position: fixed;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: min(260px, calc(100vw - 24px));
  padding: 3px 9px 3px 6px;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  background: var(--ai-item-color, var(--ai-info));
  color: #FFFFFF;
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: var(--ai-shadow);
  z-index: 20;
}

.p2a-ai-badge-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.p2a-ai-badge.is-question::after {
  content: "";
  position: absolute;
  inset: -3px;
  border-radius: 9999px;
  border: 2px solid var(--ai-question);
  animation: p2aAiPulseRing 1.9s cubic-bezier(0.2, 0.6, 0.3, 1) infinite;
  pointer-events: none;
}

.p2a-ai-card {
  position: fixed;
  pointer-events: auto;
  width: min(330px, calc(100vw - 24px));
  padding: 12px;
  border-radius: 14px;
  background: var(--ai-surface);
  border: 1px solid var(--ai-border);
  box-shadow: var(--ai-shadow);
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.p2a-ai-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.p2a-ai-kind-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 700;
  color: #FFFFFF;
  background: var(--ai-item-color, var(--ai-info));
}

.p2a-ai-close {
  border: none;
  background: transparent;
  color: var(--ai-text-muted);
  cursor: pointer;
  font-size: 14px;
  line-height: 1;
  padding: 2px 6px;
  border-radius: 6px;
}

.p2a-ai-close:hover {
  background: var(--ai-surface-subtle);
  color: var(--ai-text);
}

.p2a-ai-card-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--ai-text);
  word-break: break-word;
}

.p2a-ai-card-detail {
  font-size: 12px;
  color: var(--ai-text-muted);
  white-space: pre-wrap;
  word-break: break-word;
}

.p2a-ai-card-source {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  color: var(--ai-text-muted);
  background: var(--ai-surface-subtle);
  padding: 3px 7px;
  border-radius: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.p2a-ai-reply-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--ai-border);
}

.p2a-ai-reply-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 9px;
  border-radius: 8px;
  border: 1px solid var(--ai-border);
  background: var(--ai-surface-subtle);
  color: var(--ai-text);
  font: inherit;
  font-size: 12px;
}

.p2a-ai-reply-input:focus {
  outline: none;
  border-color: var(--ai-item-color, var(--ai-info));
}

.p2a-ai-reply-send {
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: 8px;
  background: var(--ai-item-color, var(--ai-info));
  color: #FFFFFF;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.p2a-ai-reply-send:disabled {
  opacity: 0.6;
  cursor: default;
}

.p2a-ai-reply-status {
  font-size: 11.5px;
  color: var(--ai-changed);
  font-weight: 500;
}
`;

function kindColor(kind: AgentOverlayKind): string {
  switch (kind) {
    case 'changed':
      return '#10B981';
    case 'question':
      return '#F59E0B';
    case 'warning':
      return '#EF4444';
    case 'highlight':
    case 'info':
    default:
      return '#0EA5E9';
  }
}

function kindBadgeIcon(kind: AgentOverlayKind): string {
  switch (kind) {
    case 'changed':
      return '✓';
    case 'question':
      return '?';
    case 'warning':
      return '!';
    case 'highlight':
      return '✦';
    case 'info':
    default:
      return 'i';
  }
}

function kindTitle(kind: AgentOverlayKind): string {
  switch (kind) {
    case 'changed':
      return 'AI 已修改';
    case 'question':
      return 'AI 待确认';
    case 'warning':
      return 'AI 提醒';
    case 'highlight':
      return 'AI 高亮';
    case 'info':
    default:
      return 'AI 说明';
  }
}

function isPoint2AiHostElement(el: Element): boolean {
  return (
    el.id === AI_OVERLAY_HOST_ID ||
    el.id === 'point2ai-shadow-host' ||
    Boolean(el.closest(`#${AI_OVERLAY_HOST_ID}, #point2ai-shadow-host`))
  );
}

function findElementByTextMatch(textMatch: string): Element | null {
  const needle = textMatch.trim().toLowerCase();
  if (!needle) return null;

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  let best: Element | null = null;
  let bestLen = Number.POSITIVE_INFINITY;

  let current = walker.nextNode();
  while (current) {
    if (current instanceof Element) {
      const tag = current.tagName.toLowerCase();
      if (
        tag !== 'script' &&
        tag !== 'style' &&
        tag !== 'noscript' &&
        !isPoint2AiHostElement(current)
      ) {
        const text = (current.textContent ?? '').trim();
        if (text.length >= needle.length && text.length < bestLen) {
          if (text.toLowerCase().includes(needle)) {
            const rect = current.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              best = current;
              bestLen = text.length;
            }
          }
        }
      }
    }
    current = walker.nextNode();
  }

  return best;
}

function resolveAnnotationTarget(ann: AgentOverlayAnnotation): ResolvedAnnotation {
  let element: Element | null = null;
  if (ann.selector) {
    try {
      const found = document.querySelector(ann.selector);
      if (found && !isPoint2AiHostElement(found)) {
        element = found;
      }
    } catch {
      // Invalid CSS selector; try fallbacks
    }
  }

  if (!element && ann.textMatch) {
    element = findElementByTextMatch(ann.textMatch);
  }

  return {
    annotation: ann,
    element,
    fallbackRect: ann.rect,
  };
}

function getResolvedRect(entry: ResolvedAnnotation): RectPx | null {
  if (entry.element && entry.element.isConnected) {
    const r = entry.element.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) {
      return {
        x: Math.round(r.left),
        y: Math.round(r.top),
        w: Math.max(4, Math.round(r.width)),
        h: Math.max(4, Math.round(r.height)),
      };
    }
  }
  return entry.fallbackRect ?? null;
}

export class AiOverlayController {
  private hostEl: HTMLDivElement | null = null;
  private rootEl: HTMLDivElement | null = null;
  private itemsLayerEl: HTMLDivElement | null = null;
  private cardEl: HTMLDivElement | null = null;
  private pillTitleEl: HTMLSpanElement | null = null;
  private pillMetaEl: HTMLSpanElement | null = null;

  private activeOverlay: AgentOverlayPayload | null = null;
  private resolved: ResolvedAnnotation[] = [];
  private openAnnotationId: string | null = null;
  private focusIndex = -1;
  private rafPending = false;
  private listenersBound = false;

  constructor(private readonly callbacks: AiOverlayCallbacks) {}

  isInside(node: Node | null): boolean {
    if (!node || !this.hostEl) return false;
    return node === this.hostEl || this.hostEl.contains(node);
  }

  getActiveOverlay(): AgentOverlayPayload | null {
    return this.activeOverlay;
  }

  renderOverlay(overlay: AgentOverlayPayload): AiOverlayRenderResult {
    this.activeOverlay = overlay;
    this.resolved = overlay.annotations.map(resolveAnnotationTarget);
    this.focusIndex = -1;

    const matchedCount = this.resolved.filter((r) => getResolvedRect(r) !== null).length;
    const unmatchedIds = this.resolved
      .filter((r) => getResolvedRect(r) === null)
      .map((r) => r.annotation.id);

    const firstQuestion = this.resolved.find(
      (r) => r.annotation.kind === 'question' && getResolvedRect(r) !== null,
    );
    this.openAnnotationId = firstQuestion?.annotation.id ?? null;

    this.ensureHost();
    this.bindWindowListeners();
    this.renderAll();

    return { matchedCount, unmatchedIds };
  }

  clear(overlayId?: string): void {
    if (overlayId && this.activeOverlay && this.activeOverlay.id !== overlayId) {
      return;
    }
    this.activeOverlay = null;
    this.resolved = [];
    this.openAnnotationId = null;
    this.focusIndex = -1;
    this.unbindWindowListeners();
    this.hostEl?.remove();
    this.hostEl = null;
    this.rootEl = null;
    this.itemsLayerEl = null;
    this.cardEl = null;
    this.pillTitleEl = null;
    this.pillMetaEl = null;
  }

  private ensureHost(): void {
    if (this.hostEl && this.hostEl.isConnected) return;
    document.getElementById(AI_OVERLAY_HOST_ID)?.remove();

    const host = document.createElement('div');
    host.id = AI_OVERLAY_HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = AI_OVERLAY_STYLES;
    shadow.appendChild(style);

    const root = document.createElement('div');
    root.className = 'p2a-ai-root';

    const frame = document.createElement('div');
    frame.className = 'p2a-ai-frame';

    const pill = document.createElement('div');
    pill.className = 'p2a-ai-pill';
    pill.setAttribute('role', 'status');

    const spark = document.createElement('span');
    spark.className = 'p2a-ai-pill-spark';
    spark.textContent = '✦';

    const titleEl = document.createElement('span');
    titleEl.className = 'p2a-ai-pill-title';

    const metaEl = document.createElement('span');
    metaEl.className = 'p2a-ai-pill-meta';

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'p2a-ai-pill-btn is-accent';
    nextBtn.textContent = '定位下一处';
    nextBtn.addEventListener('click', () => this.cycleFocus());

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'p2a-ai-pill-btn';
    clearBtn.textContent = '清除';
    clearBtn.addEventListener('click', () => {
      const id = this.activeOverlay?.id;
      this.clear();
      this.callbacks.onClear(id);
    });

    pill.append(spark, titleEl, metaEl, nextBtn, clearBtn);

    const itemsLayer = document.createElement('div');
    const card = document.createElement('div');
    card.className = 'p2a-ai-card';
    card.hidden = true;

    root.append(frame, pill, itemsLayer, card);
    shadow.appendChild(root);
    document.documentElement.appendChild(host);

    if (document.documentElement.hasAttribute('data-point2ai-picking')) {
      root.classList.add('is-picker-active');
    }

    this.hostEl = host;
    this.rootEl = root;
    this.itemsLayerEl = itemsLayer;
    this.cardEl = card;
    this.pillTitleEl = titleEl;
    this.pillMetaEl = metaEl;
  }

  private readonly onViewportChange = (): void => {
    if (this.rafPending || !this.activeOverlay) return;
    this.rafPending = true;
    window.requestAnimationFrame(() => {
      this.rafPending = false;
      this.renderAll();
    });
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.activeOverlay || !this.rootEl) return;
    const target = event.target as HTMLElement | null;
    const isTyping =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target?.isContentEditable ||
      this.isInside(target);
    if (event.code === 'Space' && !isTyping) {
      this.rootEl.classList.add('is-peeking');
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === 'Space') {
      this.rootEl?.classList.remove('is-peeking');
    }
  };

  private readonly onPickerState = (event: Event): void => {
    const active = Boolean((event as CustomEvent<{ active?: boolean }>).detail?.active);
    this.rootEl?.classList.toggle('is-picker-active', active);
  };

  private bindWindowListeners(): void {
    if (this.listenersBound) return;
    this.listenersBound = true;
    window.addEventListener('scroll', this.onViewportChange, true);
    window.addEventListener('resize', this.onViewportChange);
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    document.addEventListener('point2ai:picker-state', this.onPickerState);
  }

  private unbindWindowListeners(): void {
    if (!this.listenersBound) return;
    this.listenersBound = false;
    window.removeEventListener('scroll', this.onViewportChange, true);
    window.removeEventListener('resize', this.onViewportChange);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    document.removeEventListener('point2ai:picker-state', this.onPickerState);
  }

  private cycleFocus(): void {
    const visible = this.resolved.filter((r) => getResolvedRect(r) !== null);
    if (visible.length === 0) return;
    this.focusIndex = (this.focusIndex + 1) % visible.length;
    const target = visible[this.focusIndex]!;
    if (target.element && target.element.isConnected) {
      target.element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    this.openAnnotationId = target.annotation.id;
    this.renderAll();
  }

  private renderAll(): void {
    if (!this.activeOverlay || !this.itemsLayerEl || !this.cardEl) return;

    if (this.pillTitleEl) {
      this.pillTitleEl.textContent = this.activeOverlay.title ?? 'AI 视觉标注';
    }
    if (this.pillMetaEl) {
      const matched = this.resolved.filter((r) => getResolvedRect(r) !== null).length;
      this.pillMetaEl.textContent = `${matched}/${this.resolved.length} 处`;
    }

    this.itemsLayerEl.replaceChildren();

    let openEntry: { resolved: ResolvedAnnotation; rect: RectPx } | null = null;

    for (const entry of this.resolved) {
      const rect = getResolvedRect(entry);
      if (!rect) continue;

      const color = kindColor(entry.annotation.kind);
      const isFocused = this.openAnnotationId === entry.annotation.id;

      const box = document.createElement('div');
      box.className = isFocused ? 'p2a-ai-box is-focused' : 'p2a-ai-box';
      box.style.setProperty('--ai-item-color', color);
      box.style.left = `${rect.x}px`;
      box.style.top = `${rect.y}px`;
      box.style.width = `${rect.w}px`;
      box.style.height = `${rect.h}px`;

      const badge = document.createElement('button');
      badge.type = 'button';
      badge.className =
        entry.annotation.kind === 'question' ? 'p2a-ai-badge is-question' : 'p2a-ai-badge';
      badge.style.setProperty('--ai-item-color', color);

      const badgeTop = Math.max(8, Math.min(window.innerHeight - 36, rect.y - 12));
      const badgeLeft = Math.max(8, Math.min(window.innerWidth - 180, rect.x));
      badge.style.left = `${badgeLeft}px`;
      badge.style.top = `${badgeTop}px`;

      const iconSpan = document.createElement('span');
      iconSpan.textContent = kindBadgeIcon(entry.annotation.kind);
      const labelSpan = document.createElement('span');
      labelSpan.className = 'p2a-ai-badge-label';
      labelSpan.textContent = entry.annotation.label;
      badge.append(iconSpan, labelSpan);

      badge.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openAnnotationId = isFocused ? null : entry.annotation.id;
        this.renderAll();
      });

      this.itemsLayerEl.append(box, badge);

      if (isFocused) {
        openEntry = { resolved: entry, rect };
      }
    }

    if (!openEntry) {
      this.cardEl.hidden = true;
      return;
    }

    this.renderCard(openEntry.resolved, openEntry.rect);
  }

  private renderCard(entry: ResolvedAnnotation, rect: RectPx): void {
    if (!this.cardEl || !this.activeOverlay) return;
    const ann = entry.annotation;
    const color = kindColor(ann.kind);

    this.cardEl.hidden = false;
    this.cardEl.style.setProperty('--ai-item-color', color);
    this.cardEl.replaceChildren();

    const head = document.createElement('div');
    head.className = 'p2a-ai-card-head';

    const chip = document.createElement('span');
    chip.className = 'p2a-ai-kind-chip';
    chip.textContent = `${kindBadgeIcon(ann.kind)} ${kindTitle(ann.kind)}`;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'p2a-ai-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => {
      this.openAnnotationId = null;
      this.renderAll();
    });

    head.append(chip, closeBtn);

    const labelEl = document.createElement('div');
    labelEl.className = 'p2a-ai-card-label';
    labelEl.textContent = ann.label;

    this.cardEl.append(head, labelEl);

    if (ann.detail) {
      const detailEl = document.createElement('div');
      detailEl.className = 'p2a-ai-card-detail';
      detailEl.textContent = ann.detail;
      this.cardEl.appendChild(detailEl);
    }

    const metaText = ann.sourceHint ?? ann.selector;
    if (metaText) {
      const sourceEl = document.createElement('div');
      sourceEl.className = 'p2a-ai-card-source';
      sourceEl.textContent = metaText;
      this.cardEl.appendChild(sourceEl);
    }

    if (ann.allowReply) {
      const replyRow = document.createElement('div');
      replyRow.className = 'p2a-ai-reply-row';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'p2a-ai-reply-input';
      input.placeholder = ann.replyPlaceholder ?? '直接回复 Agent…';

      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'p2a-ai-reply-send';
      sendBtn.textContent = '回传';

      const statusEl = document.createElement('div');
      statusEl.className = 'p2a-ai-reply-status';
      statusEl.hidden = true;

      const submitReply = async () => {
        const text = input.value.trim();
        if (!text || !this.activeOverlay) return;
        sendBtn.disabled = true;
        sendBtn.textContent = '发送中…';
        try {
          const res = await this.callbacks.onReply({
            overlay: this.activeOverlay,
            annotation: ann,
            element: entry.element,
            replyText: text,
          });
          statusEl.hidden = false;
          statusEl.textContent = res.message;
          if (res.ok) {
            input.value = '';
            sendBtn.textContent = '已回传';
          } else {
            sendBtn.disabled = false;
            sendBtn.textContent = '重试';
          }
        } catch {
          sendBtn.disabled = false;
          sendBtn.textContent = '重试';
        }
      };

      sendBtn.addEventListener('click', () => {
        void submitReply();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          void submitReply();
        }
      });

      replyRow.append(input, sendBtn);
      this.cardEl.append(replyRow, statusEl);
    }

    // Position card cleanly inside viewport without overflowing
    const cardW = Math.min(330, window.innerWidth - 24);
    const estH = 175;
    let left = Math.max(12, Math.min(window.innerWidth - cardW - 12, rect.x));
    let top = rect.y + rect.h + 12;
    if (top + estH > window.innerHeight - 12) {
      top = Math.max(56, rect.y - estH - 12);
    }
    this.cardEl.style.left = `${Math.round(left)}px`;
    this.cardEl.style.top = `${Math.round(top)}px`;
  }
}
