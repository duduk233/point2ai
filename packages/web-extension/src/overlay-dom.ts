import { t } from './i18n.js';
import { CONTENT_STYLES } from './styles.js';

export const HOST_ID = 'point2ai-shadow-host';

export interface OverlayDomRefs {
  hostEl: HTMLDivElement | null;
  shadowRoot: ShadowRoot | null;
  rootEl: HTMLDivElement | null;
  viewportGlowEl: HTMLDivElement | null;
  hoverBoxEl: HTMLDivElement | null;
  hoverPillEl: HTMLDivElement | null;
  dragBoxEl: HTMLDivElement | null;
  dragArrowSvgEl: SVGSVGElement | null;
  dragPillEl: HTMLDivElement | null;
  previewMatchesEl: HTMLDivElement | null;
  itemsLayerEl: HTMLDivElement | null;
  popoverEl: HTMLDivElement | null;
  popoverHeaderEl: HTMLDivElement | null;
  popoverBadgeEl: HTMLSpanElement | null;
  popoverChipEl: HTMLSpanElement | null;
  popoverParentBtnEl: HTMLButtonElement | null;
  popoverRefChipsEl: HTMLDivElement | null;
  popoverSourceEl: HTMLDivElement | null;
  popoverTextareaEl: HTMLTextAreaElement | null;
  popoverCancelBtn: HTMLButtonElement | null;
  popoverConfirmBtn: HTMLButtonElement | null;
  popoverDeleteBtn: HTMLButtonElement | null;
  hudEl: HTMLDivElement | null;
  hudDragEl: HTMLSpanElement | null;
  hudProgressiveEl: HTMLDivElement | null;
  moreBtnEl: HTMLButtonElement | null;
  moreMenuEl: HTMLDivElement | null;
  modeBoxBtnEl: HTMLButtonElement | null;
  modeArrowBtnEl: HTMLButtonElement | null;
  modeElementBtnEl: HTMLButtonElement | null;
  listToggleBtnEl: HTMLButtonElement | null;
  listDropdownEl: HTMLDivElement | null;
  listItemsEl: HTMLDivElement | null;
  restoreBtnEl: HTMLButtonElement | null;
  previewSubEl: HTMLDivElement | null;
  screenshotCheckboxEl: HTMLInputElement | null;
  clearBtnEl: HTMLButtonElement | null;
  hudClearBtnEl: HTMLButtonElement | null;
  previewBtnEl: HTMLButtonElement | null;
  copyBtnEl: HTMLButtonElement | null;
  submitBtnEl: HTMLButtonElement | null;
  exitBtnEl: HTMLButtonElement | null;
  previewBackdropEl: HTMLDivElement | null;
  previewTabPromptEl: HTMLButtonElement | null;
  previewTabSummaryEl: HTMLButtonElement | null;
  previewCodeEl: HTMLPreElement | null;
  previewSummaryEl: HTMLDivElement | null;
  previewBackBtnEl: HTMLButtonElement | null;
  previewCopyBtnEl: HTMLButtonElement | null;
  previewSubmitBtnEl: HTMLButtonElement | null;
  snackbarEl: HTMLDivElement | null;
}

export function createEmptyOverlayRefs(): OverlayDomRefs {
  return {
    hostEl: null,
    shadowRoot: null,
    rootEl: null,
    viewportGlowEl: null,
    hoverBoxEl: null,
    hoverPillEl: null,
    dragBoxEl: null,
    dragArrowSvgEl: null,
    dragPillEl: null,
    previewMatchesEl: null,
    itemsLayerEl: null,
    popoverEl: null,
    popoverHeaderEl: null,
    popoverBadgeEl: null,
    popoverChipEl: null,
    popoverParentBtnEl: null,
    popoverRefChipsEl: null,
    popoverSourceEl: null,
    popoverTextareaEl: null,
    popoverCancelBtn: null,
    popoverConfirmBtn: null,
    popoverDeleteBtn: null,
    hudEl: null,
    hudDragEl: null,
    hudProgressiveEl: null,
    moreBtnEl: null,
    moreMenuEl: null,
    modeBoxBtnEl: null,
    modeArrowBtnEl: null,
    modeElementBtnEl: null,
    listToggleBtnEl: null,
    listDropdownEl: null,
    listItemsEl: null,
    restoreBtnEl: null,
    previewSubEl: null,
    screenshotCheckboxEl: null,
    clearBtnEl: null,
    hudClearBtnEl: null,
    previewBtnEl: null,
    copyBtnEl: null,
    submitBtnEl: null,
    exitBtnEl: null,
    previewBackdropEl: null,
    previewTabPromptEl: null,
    previewTabSummaryEl: null,
    previewCodeEl: null,
    previewSummaryEl: null,
    previewBackBtnEl: null,
    previewCopyBtnEl: null,
    previewSubmitBtnEl: null,
    snackbarEl: null,
  };
}

export function createOverlayHost(submitShortcutLabel: string): OverlayDomRefs {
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
    <div class="p2a-viewport-glow" aria-hidden="true"></div>
    <div class="p2a-hover-box"></div>
    <div class="p2a-hover-pill"></div>
    <div class="p2a-preview-matches"></div>
    <div class="p2a-drag-box"></div>
    <svg class="p2a-drag-arrow" aria-hidden="true"></svg>
    <div class="p2a-drag-pill"></div>
    <div class="p2a-items-layer"></div>
    <div class="p2a-popover" role="dialog" aria-label="${t.popoverLabel}">
      <div class="p2a-popover-header">
        <span class="p2a-badge"></span>
        <span class="p2a-chip"></span>
        <button type="button" class="p2a-parent-btn" data-action="step-parent" title="${t.parentTitle}" hidden>${t.parent}</button>
      </div>
      <div class="p2a-ref-chips" hidden></div>
      <div class="p2a-source-line" style="display:none"></div>
      <textarea class="p2a-textarea" placeholder="${t.notePlaceholder}"></textarea>
      <div class="p2a-popover-actions">
        <button type="button" class="p2a-btn p2a-btn-danger" data-action="delete">${t.delete}</button>
        <div class="p2a-popover-actions-right">
          <button type="button" class="p2a-btn p2a-btn-text" data-action="cancel">${t.cancel}</button>
          <button type="button" class="p2a-btn p2a-btn-primary" data-action="confirm">${t.confirmReference}</button>
        </div>
      </div>
    </div>
    <div class="p2a-list-dropdown" hidden role="region" aria-label="${t.listLabel}">
      <div class="p2a-list-head">
        <span>${t.listHint}</span>
        <button type="button" class="p2a-btn p2a-btn-danger" data-action="clear">${t.clearAll}</button>
      </div>
      <div class="p2a-list-items"></div>
    </div>
    <div class="p2a-hud" role="toolbar" aria-label="${t.toolbarLabel}">
      <span class="p2a-hud-drag" title="${t.dragToolbar}">
        <span class="p2a-hud-dot"></span>
        <span class="p2a-hud-grip" aria-hidden="true">⋮⋮</span>
      </span>
      <div class="p2a-seg-group" role="group" aria-label="${t.modeLabel}">
        <button type="button" class="p2a-seg-btn is-active" data-mode="box" title="${t.modeBoxTitle}">${t.modeBox} <kbd>B</kbd></button>
        <button type="button" class="p2a-seg-btn" data-mode="arrow" title="${t.modeArrowTitle}">${t.modeArrow} <kbd>A</kbd></button>
        <button type="button" class="p2a-seg-btn" data-mode="element" title="${t.modeElementTitle}">${t.modeElement} <kbd>P</kbd></button>
      </div>
      <button type="button" class="p2a-btn p2a-btn-text" data-action="restore" title="${t.restoreTitle}" hidden></button>
      <div class="p2a-hud-progressive" hidden>
        <span class="p2a-divider"></span>
        <button type="button" class="p2a-hud-list-btn" data-action="toggle-list" aria-expanded="false">${t.itemCount(0)}</button>
        <div class="p2a-hud-actions">
          <button type="button" class="p2a-btn p2a-btn-tonal" data-action="preview" disabled>${t.preview}</button>
          <button type="button" class="p2a-btn p2a-btn-primary" data-action="submit" disabled>${t.submit} (${submitShortcutLabel})</button>
          <button type="button" class="p2a-btn p2a-btn-icon" data-action="toggle-more" aria-expanded="false" title="${t.more}">···</button>
        </div>
      </div>
      <span class="p2a-divider"></span>
      <button type="button" class="p2a-btn p2a-btn-icon p2a-btn-exit" data-action="exit" title="${t.exitTitle}">✕</button>
    </div>
    <div class="p2a-more-menu" hidden role="menu" aria-label="${t.moreLabel}">
      <label class="p2a-more-check" title="${t.screenshotTitle}">
        <input type="checkbox" checked data-action="toggle-screenshot" />
        <span>${t.attachScreenshot}</span>
      </label>
      <div class="p2a-more-sep"></div>
      <button type="button" class="p2a-more-item" data-action="copy" disabled>${t.copyAndContinue}</button>
      <button type="button" class="p2a-more-item is-danger" data-action="hud-clear" disabled>${t.clearAnnotations}</button>
      <div class="p2a-more-hint">${t.moreHint}</div>
    </div>
    <div class="p2a-preview-backdrop" hidden role="dialog" aria-modal="true" aria-label="${t.previewTitle}">
      <div class="p2a-preview-card">
        <div class="p2a-preview-head">
          <div>
            <h3 class="p2a-preview-title">${t.previewTitle}</h3>
            <div class="p2a-preview-sub"></div>
          </div>
          <div class="p2a-preview-tabs">
            <button type="button" class="p2a-preview-tab is-active" data-preview-tab="prompt">${t.tabPrompt}</button>
            <button type="button" class="p2a-preview-tab" data-preview-tab="summary">${t.tabSummary}</button>
          </div>
        </div>
        <div class="p2a-preview-body">
          <pre class="p2a-preview-code"></pre>
          <div class="p2a-preview-summary" hidden></div>
        </div>
        <div class="p2a-preview-footer">
          <button type="button" class="p2a-btn p2a-btn-text" data-action="preview-back">${t.back}</button>
          <button type="button" class="p2a-btn p2a-btn-tonal" data-action="preview-copy">${t.copyPrompt}</button>
          <button type="button" class="p2a-btn p2a-btn-primary" data-action="preview-submit">${t.submit} (${submitShortcutLabel})</button>
        </div>
      </div>
    </div>
    <div class="p2a-snackbar" role="status" aria-live="polite"></div>
  `;

  shadow.appendChild(root);
  document.documentElement.appendChild(host);

  return {
    hostEl: host,
    shadowRoot: shadow,
    rootEl: root,
    viewportGlowEl: root.querySelector('.p2a-viewport-glow'),
    hoverBoxEl: root.querySelector('.p2a-hover-box'),
    hoverPillEl: root.querySelector('.p2a-hover-pill'),
    dragBoxEl: root.querySelector('.p2a-drag-box'),
    dragArrowSvgEl: root.querySelector('.p2a-drag-arrow'),
    dragPillEl: root.querySelector('.p2a-drag-pill'),
    previewMatchesEl: root.querySelector('.p2a-preview-matches'),
    itemsLayerEl: root.querySelector('.p2a-items-layer'),
    popoverEl: root.querySelector('.p2a-popover'),
    popoverHeaderEl: root.querySelector('.p2a-popover-header'),
    popoverBadgeEl: root.querySelector('.p2a-badge'),
    popoverChipEl: root.querySelector('.p2a-chip'),
    popoverParentBtnEl: root.querySelector('[data-action="step-parent"]'),
    popoverRefChipsEl: root.querySelector('.p2a-ref-chips'),
    popoverSourceEl: root.querySelector('.p2a-source-line'),
    popoverTextareaEl: root.querySelector('.p2a-textarea'),
    popoverCancelBtn: root.querySelector('[data-action="cancel"]'),
    popoverConfirmBtn: root.querySelector('[data-action="confirm"]'),
    popoverDeleteBtn: root.querySelector('[data-action="delete"]'),
    hudEl: root.querySelector('.p2a-hud'),
    hudDragEl: root.querySelector('.p2a-hud-drag'),
    hudProgressiveEl: root.querySelector('.p2a-hud-progressive'),
    moreBtnEl: root.querySelector('[data-action="toggle-more"]'),
    moreMenuEl: root.querySelector('.p2a-more-menu'),
    modeBoxBtnEl: root.querySelector('[data-mode="box"]'),
    modeArrowBtnEl: root.querySelector('[data-mode="arrow"]'),
    modeElementBtnEl: root.querySelector('[data-mode="element"]'),
    listToggleBtnEl: root.querySelector('[data-action="toggle-list"]'),
    listDropdownEl: root.querySelector('.p2a-list-dropdown'),
    listItemsEl: root.querySelector('.p2a-list-items'),
    restoreBtnEl: root.querySelector('[data-action="restore"]'),
    previewSubEl: root.querySelector('.p2a-preview-sub'),
    screenshotCheckboxEl: root.querySelector('[data-action="toggle-screenshot"]'),
    clearBtnEl: root.querySelector('[data-action="clear"]'),
    hudClearBtnEl: root.querySelector('[data-action="hud-clear"]'),
    previewBtnEl: root.querySelector('[data-action="preview"]'),
    copyBtnEl: root.querySelector('[data-action="copy"]'),
    submitBtnEl: root.querySelector('[data-action="submit"]'),
    exitBtnEl: root.querySelector('[data-action="exit"]'),
    previewBackdropEl: root.querySelector('.p2a-preview-backdrop'),
    previewTabPromptEl: root.querySelector('[data-preview-tab="prompt"]'),
    previewTabSummaryEl: root.querySelector('[data-preview-tab="summary"]'),
    previewCodeEl: root.querySelector('.p2a-preview-code'),
    previewSummaryEl: root.querySelector('.p2a-preview-summary'),
    previewBackBtnEl: root.querySelector('[data-action="preview-back"]'),
    previewCopyBtnEl: root.querySelector('[data-action="preview-copy"]'),
    previewSubmitBtnEl: root.querySelector('[data-action="preview-submit"]'),
    snackbarEl: root.querySelector('.p2a-snackbar'),
  };
}
