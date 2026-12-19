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
    <div class="p2a-popover" role="dialog" aria-label="point2ai 批注">
      <div class="p2a-popover-header">
        <span class="p2a-badge"></span>
        <span class="p2a-chip"></span>
        <button type="button" class="p2a-parent-btn" data-action="step-parent" title="选中外层父组件" hidden>↑ 父级</button>
      </div>
      <div class="p2a-ref-chips" hidden></div>
      <div class="p2a-source-line" style="display:none"></div>
      <textarea class="p2a-textarea" placeholder="输入修改要求（Enter 确认并收起；也可留空直接按 Enter 仅引用组件）…"></textarea>
      <div class="p2a-popover-actions">
        <button type="button" class="p2a-btn p2a-btn-danger" data-action="delete">删除</button>
        <div class="p2a-popover-actions-right">
          <button type="button" class="p2a-btn p2a-btn-text" data-action="cancel">取消</button>
          <button type="button" class="p2a-btn p2a-btn-primary" data-action="confirm">仅引用 (Enter)</button>
        </div>
      </div>
    </div>
    <div class="p2a-list-dropdown" hidden role="region" aria-label="批注清单">
      <div class="p2a-list-head">
        <span>已添加批注（点击条目可重新展开编辑）</span>
        <button type="button" class="p2a-btn p2a-btn-danger" data-action="clear">清空全部</button>
      </div>
      <div class="p2a-list-items"></div>
    </div>
    <div class="p2a-hud" role="toolbar" aria-label="point2ai 工具栏">
      <span class="p2a-hud-drag" title="拖拽移动工具栏">
        <span class="p2a-hud-dot"></span>
        <span class="p2a-hud-grip" aria-hidden="true">⋮⋮</span>
      </span>
      <div class="p2a-seg-group" role="group" aria-label="拾取模式">
        <button type="button" class="p2a-seg-btn is-active" data-mode="box" title="框选区域或点击元素 (B)">框选 <kbd>B</kbd></button>
        <button type="button" class="p2a-seg-btn" data-mode="arrow" title="从元素按住拖箭头至新位置 (A)">箭头 <kbd>A</kbd></button>
        <button type="button" class="p2a-seg-btn" data-mode="element" title="点击页面元素 (P)">点选 <kbd>P</kbd></button>
      </div>
      <div class="p2a-hud-progressive" hidden>
        <span class="p2a-divider"></span>
        <button type="button" class="p2a-hud-list-btn" data-action="toggle-list" aria-expanded="false">已标 0 条 ▾</button>
        <div class="p2a-hud-actions">
          <button type="button" class="p2a-btn p2a-btn-tonal" data-action="preview" disabled>预览</button>
          <button type="button" class="p2a-btn p2a-btn-primary" data-action="submit" disabled>提交 (${submitShortcutLabel})</button>
          <button type="button" class="p2a-btn p2a-btn-icon" data-action="toggle-more" aria-expanded="false" title="更多操作（附带原图 / 复制 / 清空）">···</button>
        </div>
      </div>
      <span class="p2a-divider"></span>
      <button type="button" class="p2a-btn p2a-btn-icon p2a-btn-exit" data-action="exit" title="退出批注 (Esc / 双击 Esc 立即退出)">✕</button>
    </div>
    <div class="p2a-more-menu" hidden role="menu" aria-label="更多批注操作">
      <label class="p2a-more-check" title="提交至本地 Hub 时同步保存无涂鸦页面原图">
        <input type="checkbox" checked data-action="toggle-screenshot" />
        <span>提交时附带无涂鸦原图</span>
      </label>
      <div class="p2a-more-sep"></div>
      <button type="button" class="p2a-more-item" data-action="copy" disabled>复制结构化提示词</button>
      <button type="button" class="p2a-more-item is-danger" data-action="hud-clear" disabled>清空全部批注</button>
      <div class="p2a-more-hint">按住 Space 透视原页 · 双击 Esc 立即退出</div>
    </div>
    <div class="p2a-preview-backdrop" hidden role="dialog" aria-modal="true" aria-label="预览发给 AI 的提示词">
      <div class="p2a-preview-card">
        <div class="p2a-preview-head">
          <div>
            <h3 class="p2a-preview-title">预览发给 AI 的提示词</h3>
            <div class="p2a-preview-sub">定位标识与纯文本指令已解耦 · 支持提交前直接复制或逐条核对</div>
          </div>
          <div class="p2a-preview-tabs">
            <button type="button" class="p2a-preview-tab is-active" data-preview-tab="prompt">AI 提示词</button>
            <button type="button" class="p2a-preview-tab" data-preview-tab="summary">批注核对</button>
          </div>
        </div>
        <div class="p2a-preview-body">
          <pre class="p2a-preview-code"></pre>
          <div class="p2a-preview-summary" hidden></div>
        </div>
        <div class="p2a-preview-footer">
          <button type="button" class="p2a-btn p2a-btn-text" data-action="preview-back">返回继续标</button>
          <button type="button" class="p2a-btn p2a-btn-tonal" data-action="preview-copy">复制提示词</button>
          <button type="button" class="p2a-btn p2a-btn-primary" data-action="preview-submit">提交 (${submitShortcutLabel})</button>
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
