import { translator, type Locale } from '@point2ai/protocol';

export function renderWorkbenchHtml(locale: Locale): string {
  const tr = translator(locale);
  /** Same as `tr`, for string literals inside the page script. */
  const js = (zh: string, en: string) => JSON.stringify(tr(zh, en));
  return `<!doctype html>
<html lang="${tr('zh-CN', 'en')}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${tr('point2ai 工作台', 'point2ai workbench')}</title>
    <link
      rel="icon"
      type="image/svg+xml"
      href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect x='3.5' y='3.5' width='17' height='17' rx='4.5' fill='none' stroke='%230b57d0' stroke-width='2'/%3E%3Ccircle cx='12' cy='12' r='2.75' fill='%230b57d0'/%3E%3Cpath d='M12 6.5v2M12 15.5v2M6.5 12h2M15.5 12h2' stroke='%230b57d0' stroke-width='1.8' stroke-linecap='round'/%3E%3C/svg%3E"
    />
    <style>
      :root {
        color-scheme: light dark;

        --md-sys-color-surface: #faf9fd;
        --md-sys-color-surface-container-low: #f2f4f8;
        --md-sys-color-surface-container: #eaeef5;
        --md-sys-color-surface-container-high: #e1e6ef;
        --md-sys-color-surface-container-highest: #d7dde8;
        --md-sys-color-on-surface: #1f1f1f;
        --md-sys-color-on-surface-variant: #444746;

        --md-sys-color-primary: #0b57d0;
        --md-sys-color-on-primary: #ffffff;
        --md-sys-color-primary-container: #d3e3fd;
        --md-sys-color-on-primary-container: #041e49;

        --md-sys-color-secondary-container: #c2e7ff;
        --md-sys-color-on-secondary-container: #001d35;

        --md-sys-color-outline: #747775;
        --md-sys-color-outline-variant: #c4c7c5;

        --md-sys-color-error: #b3261e;
        --md-sys-color-error-container: #f9dedc;
        --md-sys-color-on-error-container: #410e0b;

        --md-sys-color-success: #146c2e;
        --md-sys-color-success-container: #c4eed0;
        --md-sys-color-on-success-container: #072711;

        --md-sys-color-inverse-surface: #303030;
        --md-sys-color-inverse-on-surface: #f2f2f2;

        --md-sys-elevation-1: 0 1px 3px rgba(0, 0, 0, 0.1), 0 1px 2px rgba(0, 0, 0, 0.06);
        --md-sys-elevation-2: 0 4px 12px rgba(0, 0, 0, 0.12), 0 1px 4px rgba(0, 0, 0, 0.08);
        --md-sys-elevation-3: 0 12px 32px rgba(0, 0, 0, 0.18), 0 2px 8px rgba(0, 0, 0, 0.1);

        --font-sans: 'Google Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        --font-mono: 'JetBrains Mono', 'SF Mono', ui-monospace, Menlo, Consolas, monospace;
      }

      @media (prefers-color-scheme: dark) {
        :root {
          --md-sys-color-surface: #131314;
          --md-sys-color-surface-container-low: #1b1c1e;
          --md-sys-color-surface-container: #202226;
          --md-sys-color-surface-container-high: #282a2f;
          --md-sys-color-surface-container-highest: #33363c;
          --md-sys-color-on-surface: #e3e3e3;
          --md-sys-color-on-surface-variant: #c4c7c5;

          --md-sys-color-primary: #a8c7fa;
          --md-sys-color-on-primary: #062e6f;
          --md-sys-color-primary-container: #0842a0;
          --md-sys-color-on-primary-container: #d3e3fd;

          --md-sys-color-secondary-container: #004a77;
          --md-sys-color-on-secondary-container: #c2e7ff;

          --md-sys-color-outline: #8e918f;
          --md-sys-color-outline-variant: #444746;

          --md-sys-color-error: #f2b8b5;
          --md-sys-color-error-container: #8c1d18;
          --md-sys-color-on-error-container: #f9dedc;

          --md-sys-color-success: #6dd58c;
          --md-sys-color-success-container: #0f5223;
          --md-sys-color-on-success-container: #c4eed0;

          --md-sys-color-inverse-surface: #e3e3e3;
          --md-sys-color-inverse-on-surface: #303030;

          --md-sys-elevation-1: 0 1px 3px rgba(0, 0, 0, 0.4), 0 1px 2px rgba(0, 0, 0, 0.3);
          --md-sys-elevation-2: 0 6px 18px rgba(0, 0, 0, 0.45), 0 2px 6px rgba(0, 0, 0, 0.3);
          --md-sys-elevation-3: 0 14px 36px rgba(0, 0, 0, 0.6), 0 4px 12px rgba(0, 0, 0, 0.4);
        }
      }

      *,
      *::before,
      *::after {
        box-sizing: border-box;
      }

      html,
      body {
        margin: 0;
        padding: 0;
        min-height: 100%;
        background: var(--md-sys-color-surface);
        color: var(--md-sys-color-on-surface);
        font-family: var(--font-sans);
        font-size: 14px;
        line-height: 1.5;
        -webkit-font-smoothing: antialiased;
      }

      a {
        color: inherit;
        text-decoration: none;
      }

      button {
        font: inherit;
        color: inherit;
        cursor: pointer;
      }

      button:disabled {
        opacity: 0.48;
        cursor: not-allowed;
      }

      [hidden] {
        display: none !important;
      }

      /* M3 Top App Bar */
      .top-bar {
        position: sticky;
        top: 0;
        z-index: 20;
        height: 60px;
        padding: 0 20px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        background: var(--md-sys-color-surface);
        border-bottom: 1px solid var(--md-sys-color-outline-variant);
      }

      .top-bar-left,
      .top-bar-right {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
      }

      .brand {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: 16px;
        font-weight: 600;
        letter-spacing: -0.01em;
      }

      .brand-icon {
        width: 22px;
        height: 22px;
        color: var(--md-sys-color-primary);
        flex-shrink: 0;
      }

      .hub-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 28px;
        padding: 0 11px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 500;
        background: var(--md-sys-color-surface-container-high);
        color: var(--md-sys-color-on-surface-variant);
        white-space: nowrap;
      }

      .hub-pill[data-state='ready'] {
        background: var(--md-sys-color-success-container);
        color: var(--md-sys-color-on-success-container);
      }

      .hub-pill[data-state='error'] {
        background: var(--md-sys-color-error-container);
        color: var(--md-sys-color-on-error-container);
      }

      .hub-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: currentColor;
      }

      /* M3 Buttons */
      .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 36px;
        padding: 0 16px;
        border-radius: 999px;
        border: 1px solid transparent;
        font-size: 13px;
        font-weight: 500;
        white-space: nowrap;
        transition: background-color 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease;
      }

      .btn-filled {
        background: var(--md-sys-color-primary);
        color: var(--md-sys-color-on-primary);
      }

      .btn-filled:hover:not(:disabled) {
        box-shadow: var(--md-sys-elevation-1);
        filter: brightness(1.04);
      }

      .btn-tonal {
        background: var(--md-sys-color-secondary-container);
        color: var(--md-sys-color-on-secondary-container);
      }

      .btn-tonal:hover:not(:disabled) {
        box-shadow: var(--md-sys-elevation-1);
      }

      .btn-outlined {
        background: transparent;
        border-color: var(--md-sys-color-outline-variant);
        color: var(--md-sys-color-on-surface);
      }

      .btn-outlined:hover:not(:disabled) {
        background: var(--md-sys-color-surface-container);
      }

      .btn-sm {
        height: 32px;
        padding: 0 13px;
        font-size: 12.5px;
      }

      /* Layout Container */
      .main-wrap {
        max-width: 1120px;
        margin: 0 auto;
        padding: 24px 20px 56px;
        display: flex;
        flex-direction: column;
        gap: 28px;
      }

      /* Entry Cards */
      .entry-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 16px;
      }

      @media (max-width: 780px) {
        .entry-grid {
          grid-template-columns: 1fr;
        }
        .top-bar {
          padding: 0 14px;
        }
        .hub-pill {
          display: none;
        }
      }

      .entry-card {
        background: var(--md-sys-color-surface-container-low);
        border: 1px solid var(--md-sys-color-outline-variant);
        border-radius: 20px;
        padding: 20px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 14px;
        box-shadow: var(--md-sys-elevation-1);
      }

      .entry-head {
        display: flex;
        align-items: center;
        gap: 10px;
      }

      .entry-icon {
        width: 36px;
        height: 36px;
        border-radius: 12px;
        background: var(--md-sys-color-primary-container);
        color: var(--md-sys-color-on-primary-container);
        display: grid;
        place-items: center;
        flex-shrink: 0;
      }

      .entry-icon svg {
        width: 20px;
        height: 20px;
      }

      .entry-title {
        margin: 0;
        font-size: 16px;
        font-weight: 600;
      }

      .entry-desc {
        margin: 0;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 13.5px;
      }

      .entry-meta {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 12px 14px;
        border-radius: 14px;
        background: var(--md-sys-color-surface-container);
        font-size: 12.5px;
        color: var(--md-sys-color-on-surface-variant);
      }

      .meta-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }

      .code-chip {
        font-family: var(--font-mono);
        font-size: 12px;
        padding: 3px 8px;
        border-radius: 8px;
        background: var(--md-sys-color-surface-container-highest);
        color: var(--md-sys-color-on-surface);
        word-break: break-all;
      }

      .entry-actions {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }

      /* Timeline Section */
      .section-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }

      .section-title-group {
        display: flex;
        align-items: center;
        gap: 10px;
      }

      .section-title {
        margin: 0;
        font-size: 17px;
        font-weight: 600;
      }

      .count-badge {
        display: inline-flex;
        align-items: center;
        height: 24px;
        padding: 0 10px;
        border-radius: 999px;
        background: var(--md-sys-color-surface-container-high);
        color: var(--md-sys-color-on-surface-variant);
        font-size: 12px;
        font-weight: 500;
      }

      .filter-row {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }

      .chip-btn {
        height: 32px;
        padding: 0 14px;
        border-radius: 999px;
        border: 1px solid var(--md-sys-color-outline-variant);
        background: transparent;
        color: var(--md-sys-color-on-surface-variant);
        font-size: 12.5px;
        font-weight: 500;
      }

      .chip-btn.is-active {
        background: var(--md-sys-color-primary-container);
        color: var(--md-sys-color-on-primary-container);
        border-color: transparent;
      }

      .timeline {
        display: flex;
        flex-direction: column;
        gap: 16px;
      }

      .empty-state {
        padding: 40px 24px;
        text-align: center;
        border-radius: 20px;
        border: 1px dashed var(--md-sys-color-outline-variant);
        background: var(--md-sys-color-surface-container-low);
        color: var(--md-sys-color-on-surface-variant);
      }

      .empty-state h3 {
        margin: 0 0 6px;
        font-size: 15px;
        color: var(--md-sys-color-on-surface);
      }

      .empty-state p {
        margin: 0 0 16px;
        font-size: 13px;
      }

      /* Batch Card */
      .batch-card {
        background: var(--md-sys-color-surface-container-low);
        border: 1px solid var(--md-sys-color-outline-variant);
        border-radius: 20px;
        padding: 18px 20px;
        display: flex;
        flex-direction: column;
        gap: 14px;
        box-shadow: var(--md-sys-elevation-1);
      }

      .batch-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }

      .batch-title-block {
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
        flex: 1 1 320px;
      }

      .batch-pills {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }

      .pill {
        display: inline-flex;
        align-items: center;
        height: 24px;
        padding: 0 10px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 500;
      }

      .pill-mode-web {
        background: var(--md-sys-color-primary-container);
        color: var(--md-sys-color-on-primary-container);
      }

      .pill-mode-image {
        background: var(--md-sys-color-secondary-container);
        color: var(--md-sys-color-on-secondary-container);
      }

      .pill-status-open {
        background: var(--md-sys-color-error-container);
        color: var(--md-sys-color-on-error-container);
      }

      .pill-status-resolved {
        background: var(--md-sys-color-success-container);
        color: var(--md-sys-color-on-success-container);
      }

      .batch-time {
        font-size: 12px;
        color: var(--md-sys-color-on-surface-variant);
      }

      .batch-id {
        font-family: var(--font-mono);
        font-size: 11.5px;
        color: var(--md-sys-color-on-surface-variant);
      }

      .batch-title {
        margin: 0;
        font-size: 15.5px;
        font-weight: 600;
        word-break: break-word;
      }

      .batch-subtitle {
        font-size: 12.5px;
        color: var(--md-sys-color-on-surface-variant);
        word-break: break-all;
      }

      .batch-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }

      .batch-body {
        display: grid;
        grid-template-columns: minmax(0, 1.35fr) minmax(220px, 1fr);
        gap: 16px;
        align-items: start;
      }

      .batch-body.no-media {
        grid-template-columns: 1fr;
      }

      @media (max-width: 820px) {
        .batch-body {
          grid-template-columns: 1fr;
        }
      }

      .items-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .item-row {
        padding: 10px 12px;
        border-radius: 12px;
        background: var(--md-sys-color-surface-container);
        display: flex;
        flex-direction: column;
        gap: 4px;
      }

      .item-note {
        font-size: 13.5px;
        font-weight: 500;
        color: var(--md-sys-color-on-surface);
        word-break: break-word;
      }

      .item-idx {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 22px;
        height: 20px;
        padding: 0 6px;
        border-radius: 999px;
        background: var(--md-sys-color-primary);
        color: var(--md-sys-color-on-primary);
        font-size: 11px;
        font-weight: 600;
        margin-right: 6px;
      }

      .item-target {
        font-family: var(--font-mono);
        font-size: 11.5px;
        color: var(--md-sys-color-on-surface-variant);
        word-break: break-all;
      }

      /* Clean Thumbnails Grid */
      .thumbs-panel {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      .thumbs-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(124px, 1fr));
        gap: 10px;
      }

      .thumb-card {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px;
        border-radius: 12px;
        background: var(--md-sys-color-surface-container);
        border: 1px solid var(--md-sys-color-outline-variant);
        text-align: left;
      }

      .thumb-card:hover {
        border-color: var(--md-sys-color-primary);
      }

      .thumb-img-wrap {
        width: 100%;
        aspect-ratio: 16 / 10;
        border-radius: 8px;
        overflow: hidden;
        background: var(--md-sys-color-surface-container-highest);
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .thumb-img-wrap img {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
      }

      .thumb-caption {
        font-size: 11.5px;
        color: var(--md-sys-color-on-surface-variant);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      /* Lightbox Modal */
      .lightbox {
        position: fixed;
        inset: 0;
        z-index: 60;
        background: rgba(0, 0, 0, 0.72);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
      }

      .lightbox-dialog {
        max-width: min(92vw, 1080px);
        max-height: 90vh;
        background: var(--md-sys-color-surface-container);
        border: 1px solid var(--md-sys-color-outline-variant);
        border-radius: 20px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        box-shadow: var(--md-sys-elevation-3);
      }

      .lightbox-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }

      .lightbox-title {
        font-size: 14px;
        font-weight: 600;
      }

      .lightbox-img {
        max-width: 100%;
        max-height: calc(90vh - 90px);
        object-fit: contain;
        border-radius: 12px;
        background: var(--md-sys-color-surface);
      }

      /* M3 Snackbar */
      .snackbar {
        position: fixed;
        left: 50%;
        bottom: 24px;
        transform: translateX(-50%);
        z-index: 80;
        padding: 10px 18px;
        border-radius: 12px;
        background: var(--md-sys-color-inverse-surface);
        color: var(--md-sys-color-inverse-on-surface);
        font-size: 13px;
        font-weight: 500;
        box-shadow: var(--md-sys-elevation-2);
      }
    </style>
  </head>
  <body>
    <header class="top-bar">
      <div class="top-bar-left">
        <div class="brand">
          <svg class="brand-icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect
              x="3.5"
              y="3.5"
              width="17"
              height="17"
              rx="4.5"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            />
            <circle cx="12" cy="12" r="2.75" fill="currentColor" />
            <path
              d="M12 6.5v2M12 15.5v2M6.5 12h2M15.5 12h2"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
            />
          </svg>
          <span>${tr('point2ai 工作台', 'point2ai workbench')}</span>
        </div>
        <span class="hub-pill" id="hub-status" data-state="checking">
          <span class="hub-dot" aria-hidden="true"></span>
          <span id="hub-status-label">${tr('检测本地服务…', 'Checking local service…')}</span>
        </span>
      </div>
      <div class="top-bar-right">
        <a class="btn btn-filled" href="/annotate">${tr('打开图像批注画布 →', 'Open image canvas →')}</a>
      </div>
    </header>

    <main class="main-wrap">
      <section class="entry-grid" aria-label="${tr('批注入口', 'Ways to annotate')}">
        <article class="entry-card">
          <div>
            <div class="entry-head">
              <div class="entry-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <rect
                    x="3.5"
                    y="4.5"
                    width="17"
                    height="13"
                    rx="2.5"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                  />
                  <path
                    d="M8 20h8M12 17.5V20"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                  />
                </svg>
              </div>
              <h2 class="entry-title">${tr('桌面 / 静态截图批注', 'Desktop apps and screenshots')}</h2>
            </div>
            <p class="entry-desc" style="margin-top: 10px">
              ${tr('适用于桌面应用、游戏画面、设计稿或任意截图。支持框选与点选多目标，原图与局部切片像素零烧录污染。', 'For desktop apps, games, designs or any screenshot. Mark several areas and points at once. The original and its crops stay untouched.')}
            </p>
          </div>
          <div class="entry-meta">
            <div class="meta-row">
              <span>${tr('终端截图命令 (macOS)', 'Capture from the terminal (macOS)')}</span>
              <code class="code-chip">point2ai capture</code>
            </div>
            <div class="meta-row">
              <span>${tr('本地图片 / 画布贴图', 'Local image or paste')}</span>
              <code class="code-chip">point2ai annotate &lt;imagePath&gt;</code>
            </div>
          </div>
          <div class="entry-actions">
            <a class="btn btn-filled" href="/annotate">${tr('进入画布 (/annotate)', 'Open canvas (/annotate)')}</a>
            <button type="button" class="btn btn-outlined" id="copy-capture-cmd">${tr('复制截图命令', 'Copy capture command')}</button>
          </div>
        </article>

        <article class="entry-card">
          <div>
            <div class="entry-head">
              <div class="entry-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8" />
                  <path
                    d="M3.8 9.5h16.4M12 3.5a12 12 0 0 1 0 17M12 3.5a12 12 0 0 0 0 17"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                  />
                </svg>
              </div>
              <h2 class="entry-title">${tr('网页元素批注', 'Web page elements')}</h2>
            </div>
            <p class="entry-desc" style="margin-top: 10px">
              ${tr('在 Chrome / Edge 中打开任意网页直接点选 DOM 元素并原地批注，自动提取 Selector、样式、源码线索与干净参考图。', 'Click elements on any page in Chrome or Edge and annotate them in place. Selectors, styles, source hints and an unmarked screenshot are collected for you.')}
            </p>
          </div>
          <div class="entry-meta">
            <div class="meta-row">
              <span>${tr('扩展加载目录 (开发者模式)', 'Extension folder (developer mode)')}</span>
              <code class="code-chip">packages/web-extension/dist</code>
            </div>
            <div class="meta-row">
              <span>${tr('页面拾取快捷键', 'Picker shortcut')}</span>
              <code class="code-chip" id="web-shortcut-chip">Alt+Shift+P</code>
            </div>
          </div>
          <div class="entry-actions">
            <button type="button" class="btn btn-tonal" id="copy-ext-path">${tr('复制扩展相对路径', 'Copy folder path')}</button>
            <span style="font-size: 12px; color: var(--md-sys-color-on-surface-variant)">
              ${tr('在 <code class="code-chip">chrome://extensions</code> 加载即可', 'Load it at <code class="code-chip">chrome://extensions</code>')}
            </span>
          </div>
        </article>
      </section>

      <section aria-label="${tr('最近批注记录', 'Recent annotations')}">
        <div class="section-bar">
          <div class="section-title-group">
            <h2 class="section-title">${tr('最近批注记录', 'Recent annotations')}</h2>
            <span class="count-badge" id="batch-count">${tr('0 条', '0')}</span>
          </div>
          <div class="filter-row">
            <button type="button" class="chip-btn is-active" data-filter="all">${tr('全部', 'All')}</button>
            <button type="button" class="chip-btn" data-filter="open">${tr('待处理', 'Open')}</button>
            <button type="button" class="chip-btn" data-filter="resolved">${tr('已完成', 'Done')}</button>
            <button type="button" class="btn btn-outlined btn-sm" id="refresh-btn">${tr('刷新', 'Refresh')}</button>
          </div>
        </div>

        <div class="timeline" id="timeline" style="margin-top: 14px">
          <div class="empty-state">
            <h3>${tr('正在加载批注记录…', 'Loading annotations…')}</h3>
            <p>${tr('读取本地 Hub 最近 20 条批注批次', 'Reading the latest 20 batches from the local Hub')}</p>
          </div>
        </div>
      </section>
    </main>

    <div class="lightbox" id="lightbox" hidden role="dialog" aria-modal="true" aria-label="${tr('无字干净图片预览', 'Unmarked image preview')}">
      <div class="lightbox-dialog">
        <div class="lightbox-head">
          <span class="lightbox-title" id="lightbox-title">${tr('图片预览', 'Image preview')}</span>
          <button type="button" class="btn btn-outlined btn-sm" id="lightbox-close">${tr('关闭', 'Close')}</button>
        </div>
        <img class="lightbox-img" id="lightbox-img" alt="" />
      </div>
    </div>

    <div class="snackbar" id="snackbar" hidden></div>

    <script>
      (function () {
        const isMac = /mac/i.test(navigator.platform || navigator.userAgent || '');
        const shortcutChip = document.getElementById('web-shortcut-chip');
        if (shortcutChip) {
          shortcutChip.textContent = isMac ? 'Option+Shift+P' : 'Alt+Shift+P';
        }

        const hubStatusEl = document.getElementById('hub-status');
        const hubStatusLabel = document.getElementById('hub-status-label');
        const timelineEl = document.getElementById('timeline');
        const batchCountEl = document.getElementById('batch-count');
        const snackbarEl = document.getElementById('snackbar');
        const lightboxEl = document.getElementById('lightbox');
        const lightboxImg = document.getElementById('lightbox-img');
        const lightboxTitle = document.getElementById('lightbox-title');

        let currentFilter = 'all';
        let loadedBatches = [];
        let snackTimer = null;

        function showToast(msg) {
          snackbarEl.textContent = msg;
          snackbarEl.hidden = false;
          if (snackTimer) clearTimeout(snackTimer);
          snackTimer = setTimeout(() => {
            snackbarEl.hidden = true;
          }, 2400);
        }

        async function copyText(text, successMsg) {
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(text);
              showToast(successMsg);
              return true;
            }
          } catch {}
          try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
            showToast(successMsg);
            return true;
          } catch {
            showToast(${js('复制失败，请手动复制', 'Copy failed. Please copy it by hand')});
            return false;
          }
        }

        function formatTime(iso) {
          try {
            const d = new Date(iso);
            return d.toLocaleString('${tr('zh-CN', 'en')}', {
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });
          } catch {
            return iso;
          }
        }

        function openLightbox(src, title) {
          lightboxImg.src = src;
          lightboxImg.alt = title;
          lightboxTitle.textContent = title;
          lightboxEl.hidden = false;
        }

        document.getElementById('lightbox-close').addEventListener('click', () => {
          lightboxEl.hidden = true;
          lightboxImg.removeAttribute('src');
        });
        lightboxEl.addEventListener('click', (e) => {
          if (e.target === lightboxEl) {
            lightboxEl.hidden = true;
            lightboxImg.removeAttribute('src');
          }
        });

        document.getElementById('copy-capture-cmd').addEventListener('click', () => {
          copyText('point2ai capture', ${js('已复制命令: point2ai capture', 'Copied: point2ai capture')});
        });
        document.getElementById('copy-ext-path').addEventListener('click', () => {
          copyText('packages/web-extension/dist', ${js('已复制扩展目录: packages/web-extension/dist', 'Copied: packages/web-extension/dist')});
        });

        async function loadHealth() {
          try {
            const res = await fetch('/api/health');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            hubStatusEl.dataset.state = 'ready';
            hubStatusLabel.textContent = ${js('本地服务就绪 · :', 'Local service ready · :')} + data.port + ${js(' (待处理 ', ' (open: ')} + data.openCount + ')';
          } catch {
            hubStatusEl.dataset.state = 'error';
            hubStatusLabel.textContent = ${js('服务未连接', 'Service not connected')};
          }
        }

        function buildThumbCard(src, caption, fullTitle) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'thumb-card';
          btn.title = ${js('点击查看大图（无烧录原图/切片）', 'Click to enlarge')};

          const wrap = document.createElement('div');
          wrap.className = 'thumb-img-wrap';
          const img = document.createElement('img');
          img.src = src;
          img.alt = caption;
          img.loading = 'lazy';
          wrap.appendChild(img);

          const cap = document.createElement('span');
          cap.className = 'thumb-caption';
          cap.textContent = caption;

          btn.append(wrap, cap);
          btn.addEventListener('click', () => openLightbox(src, fullTitle));
          return btn;
        }

        function renderTimeline() {
          const visible = loadedBatches.filter((entry) => {
            if (currentFilter === 'all') return true;
            return entry.batch.status === currentFilter;
          });

          batchCountEl.textContent = visible.length + ${js(' 条', '')};
          timelineEl.textContent = '';

          if (visible.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'empty-state';
            const h3 = document.createElement('h3');
            h3.textContent = currentFilter === 'all' ? ${js('暂无批注记录', 'No annotations yet')} : ${js('当前筛选下无批注记录', 'Nothing matches this filter')};
            const p = document.createElement('p');
            p.textContent = ${js('在网页中按快捷键拾取元素，或打开图像批注画布开始标记。', 'Press the shortcut on a web page, or open the image canvas to start.')};
            const link = document.createElement('a');
            link.className = 'btn btn-tonal';
            link.href = '/annotate';
            link.textContent = ${js('打开图像批注画布', 'Open image canvas')};
            empty.append(h3, p, link);
            timelineEl.appendChild(empty);
            return;
          }

          for (const entry of visible) {
            const { batch, markdown } = entry;
            const card = document.createElement('article');
            card.className = 'batch-card';

            const header = document.createElement('div');
            header.className = 'batch-header';

            const titleBlock = document.createElement('div');
            titleBlock.className = 'batch-title-block';

            const pills = document.createElement('div');
            pills.className = 'batch-pills';

            const modePill = document.createElement('span');
            modePill.className = 'pill ' + (batch.mode === 'web' ? 'pill-mode-web' : 'pill-mode-image');
            modePill.textContent = batch.mode === 'web' ? ${js('网页批注', 'Web page')} : ${js('图像批注', 'Image')};

            const statusPill = document.createElement('span');
            statusPill.className = 'pill ' + (batch.status === 'open' ? 'pill-status-open' : 'pill-status-resolved');
            statusPill.textContent = batch.status === 'open' ? ${js('待处理', 'Open')} : ${js('已完成', 'Done')};

            const timeSpan = document.createElement('span');
            timeSpan.className = 'batch-time';
            timeSpan.textContent = formatTime(batch.createdAt) + ' · ' + batch.items.length + ${js(' 项', ' items')};

            const idSpan = document.createElement('span');
            idSpan.className = 'batch-id';
            idSpan.textContent = batch.id;

            pills.append(modePill, statusPill, timeSpan, idSpan);

            const titleEl = document.createElement('h3');
            titleEl.className = 'batch-title';
            if (batch.mode === 'web') {
              titleEl.textContent = batch.context.title || batch.context.url;
            } else {
              titleEl.textContent =
                batch.context.sourceLabel ||
                (batch.context.source === 'capture'
                  ? ${js('屏幕截图', 'Screen capture')}
                  : batch.context.source === 'paste'
                    ? ${js('剪贴板贴图', 'Pasted image')}
                    : ${js('本地图片', 'Local image')});
            }

            const subEl = document.createElement('div');
            subEl.className = 'batch-subtitle';
            if (batch.mode === 'web') {
              subEl.textContent =
                batch.context.url +
                ' (' +
                batch.context.viewport.width +
                'x' +
                batch.context.viewport.height +
                ')';
            } else {
              subEl.textContent =
                batch.context.source + ' · ' + batch.context.width + 'x' + batch.context.height;
            }

            titleBlock.append(pills, titleEl, subEl);

            const actions = document.createElement('div');
            actions.className = 'batch-actions';

            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'btn btn-outlined btn-sm';
            copyBtn.textContent = ${js('复制 Markdown', 'Copy Markdown')};
            copyBtn.addEventListener('click', async () => {
              let md = markdown;
              if (!md) {
                const res = await fetch('/api/batches/' + encodeURIComponent(batch.id) + '?format=markdown');
                md = await res.text();
              }
              const ok = await copyText(md, ${js('已复制 ', 'Copied ')} + batch.id + ${js(' 的 Markdown', ' as Markdown')});
              if (ok) {
                copyBtn.textContent = ${js('已复制 ✓', 'Copied ✓')};
                setTimeout(() => {
                  copyBtn.textContent = ${js('复制 Markdown', 'Copy Markdown')};
                }, 1600);
              }
            });
            actions.appendChild(copyBtn);

            if (batch.status === 'open') {
              const resolveBtn = document.createElement('button');
              resolveBtn.type = 'button';
              resolveBtn.className = 'btn btn-tonal btn-sm';
              resolveBtn.textContent = ${js('标记已完成', 'Mark as done')};
              resolveBtn.addEventListener('click', async () => {
                resolveBtn.disabled = true;
                try {
                  const res = await fetch('/api/batches/' + encodeURIComponent(batch.id) + '/resolve', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ resolvedBy: 'workbench' }),
                  });
                  if (!res.ok) throw new Error('HTTP ' + res.status);
                  const data = await res.json();
                  entry.batch = data.batch;
                  showToast(${js('已标记完成: ', 'Done: ')} + batch.id);
                  renderTimeline();
                  loadHealth();
                } catch {
                  resolveBtn.disabled = false;
                  showToast(${js('标记失败，请重试', 'Could not mark it as done. Try again')});
                }
              });
              actions.appendChild(resolveBtn);
            }

            header.append(titleBlock, actions);

            const itemsList = document.createElement('div');
            itemsList.className = 'items-list';

            const thumbs = [];
            const hasOriginal =
              batch.mode === 'image' ||
              (batch.mode === 'web' && Boolean(batch.context.cleanScreenshotPath));

            if (batch.mode === 'image' && batch.context.indexImagePath) {
              thumbs.push(
                buildThumbCard(
                  '/api/batches/' + encodeURIComponent(batch.id) + '/assets/index.png',
                  ${js('全局索引图 · #1…#', 'Index image · #1…#')} + batch.items.length,
                  batch.id + ${js(' · 全局编号索引图', ' · index image')},
                ),
              );
            }

            if (hasOriginal) {
              thumbs.push(
                buildThumbCard(
                  '/api/batches/' + encodeURIComponent(batch.id) + '/assets/original.png',
                  ${js('无字原图 · 零烧录', 'Unmarked original')},
                  batch.id + ${js(' · 无字干净原图', ' · unmarked original')},
                ),
              );
            }

            for (const item of batch.items) {
              const row = document.createElement('div');
              row.className = 'item-row';

              const noteDiv = document.createElement('div');
              noteDiv.className = 'item-note';
              const idxSpan = document.createElement('span');
              idxSpan.className = 'item-idx';
              idxSpan.textContent = '#' + item.index;
              const displayNote =
                item.note ||
                (item.target.kind === 'image' && item.target.shape === 'arrow'
                  ? ${js('位置调整（按箭头起点 → 终点移动）', 'Move along the arrow')}
                  : item.target.kind === 'web' && item.target.move
                    ? ${js('位置调整（按箭头起点 → 终点移动）', 'Move along the arrow')}
                    : ${js('（仅引用）', '(reference only)')});
              noteDiv.append(idxSpan, document.createTextNode(displayNote));

              const targetDiv = document.createElement('div');
              targetDiv.className = 'item-target';
              if (item.target.kind === 'web') {
                const moveSuffix = item.target.move
                  ? ${js(' · 箭头 (', ' · arrow (')} +
                    item.target.move.from.x +
                    ', ' +
                    item.target.move.from.y +
                    ') → (' +
                    item.target.move.to.x +
                    ', ' +
                    item.target.move.to.y +
                    ')'
                  : '';
                targetDiv.textContent =
                  item.target.selector +
                  ' · (' +
                  item.target.rect.x +
                  ', ' +
                  item.target.rect.y +
                  ', ' +
                  item.target.rect.w +
                  'x' +
                  item.target.rect.h +
                  ')' +
                  moveSuffix;
              } else {
                if (item.target.shape === 'arrow') {
                  const arr = item.target.arrow || {
                    from: { x: item.target.px.x, y: item.target.px.y },
                    to: {
                      x: item.target.px.x + item.target.px.w,
                      y: item.target.px.y + item.target.px.h,
                    },
                  };
                  targetDiv.textContent =
                    ${js('箭头移位 (', 'Move arrow (')} +
                    arr.from.x +
                    ', ' +
                    arr.from.y +
                    ') → (' +
                    arr.to.x +
                    ', ' +
                    arr.to.y +
                    ')';
                } else if (item.target.shape === 'box') {
                  targetDiv.textContent =
                    ${js('像素框 [', 'Box [')} +
                    item.target.px.x +
                    ', ' +
                    item.target.px.y +
                    ', ' +
                    (item.target.px.x + item.target.px.w) +
                    ', ' +
                    (item.target.px.y + item.target.px.h) +
                    ']';
                } else {
                  targetDiv.textContent =
                    ${js('坐标点 px(', 'Point px(')} + item.target.px.x + ', ' + item.target.px.y + ')';
                }
                if (item.target.cropPath) {
                  thumbs.push(
                    buildThumbCard(
                      '/api/batches/' +
                        encodeURIComponent(batch.id) +
                        '/assets/crops/item-' +
                        item.index +
                        '.png',
                      ${js('切片 #', 'Crop #')} + item.index + ${js(' · 含周边', ' · with context')},
                      batch.id + ${js(' · 无字局部切片 #', ' · unmarked crop #')} + item.index,
                    ),
                  );
                }
              }

              row.append(noteDiv, targetDiv);
              itemsList.appendChild(row);
            }

            const body = document.createElement('div');
            body.className = thumbs.length > 0 ? 'batch-body' : 'batch-body no-media';
            body.appendChild(itemsList);

            if (thumbs.length > 0) {
              const thumbsPanel = document.createElement('div');
              thumbsPanel.className = 'thumbs-panel';
              const thumbsGrid = document.createElement('div');
              thumbsGrid.className = 'thumbs-grid';
              for (const t of thumbs) thumbsGrid.appendChild(t);
              thumbsPanel.appendChild(thumbsGrid);
              body.appendChild(thumbsPanel);
            }

            card.append(header, body);
            timelineEl.appendChild(card);
          }
        }

        async function loadBatches() {
          try {
            const res = await fetch('/api/batches?limit=20');
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const listJson = await res.json();
            const summaries = Array.isArray(listJson.batches) ? listJson.batches : [];
            const detailed = await Promise.all(
              summaries.map(async (s) => {
                const detailRes = await fetch('/api/batches/' + encodeURIComponent(s.id));
                if (!detailRes.ok) return null;
                return detailRes.json();
              }),
            );
            loadedBatches = detailed.filter((x) => x && x.ok && x.batch);
            renderTimeline();
          } catch {
            timelineEl.textContent = '';
            const errBox = document.createElement('div');
            errBox.className = 'empty-state';
            const h3 = document.createElement('h3');
            h3.textContent = ${js('加载批注列表失败', 'Could not load the annotations')};
            const p = document.createElement('p');
            p.textContent = ${js('请确认 point2ai Hub 正在运行，然后点击刷新。', 'Make sure the point2ai Hub is running, then click Refresh.')};
            errBox.append(h3, p);
            timelineEl.appendChild(errBox);
          }
        }

        for (const btn of document.querySelectorAll('.chip-btn[data-filter]')) {
          btn.addEventListener('click', () => {
            currentFilter = btn.dataset.filter || 'all';
            for (const other of document.querySelectorAll('.chip-btn[data-filter]')) {
              other.classList.toggle('is-active', other === btn);
            }
            renderTimeline();
          });
        }

        document.getElementById('refresh-btn').addEventListener('click', () => {
          loadHealth();
          loadBatches();
        });

        loadHealth();
        loadBatches();
      })();
    </script>
  </body>
</html>`;
}
