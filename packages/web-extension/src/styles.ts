export const CONTENT_STYLES = `
:host {
  all: initial;
  cursor: default;
  --md-sys-color-primary: #0B57D0;
  --md-sys-color-on-primary: #FFFFFF;
  --md-sys-color-primary-container: #D3E3FD;
  --md-sys-color-on-primary-container: #041E49;
  --md-sys-color-surface: #FFFFFF;
  --md-sys-color-surface-container-low: #F8FAFD;
  --md-sys-color-surface-container: #F0F4F9;
  --md-sys-color-surface-container-high: #E9EEF6;
  --md-sys-color-on-surface: #1F1F1F;
  --md-sys-color-on-surface-variant: #444746;
  --md-sys-color-outline: #747775;
  --md-sys-color-outline-variant: #C4C7C5;
  --md-sys-color-error: #B3261E;
  --md-sys-color-on-error: #FFFFFF;
  --md-sys-color-inverse-surface: #303030;
  --md-sys-color-inverse-on-surface: #F2F2F2;
  --p2a-contrast-halo: rgba(255, 255, 255, 0.88);
  --md-sys-elevation-2: 0 2px 6px 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.2);
  --md-sys-elevation-3: 0 4px 12px 3px rgba(0, 0, 0, 0.14), 0 1px 3px rgba(0, 0, 0, 0.22);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Noto Sans SC", sans-serif;
  color: var(--md-sys-color-on-surface);
  font-size: 13px;
  line-height: 1.4;
}

@media (prefers-color-scheme: dark) {
  :host {
    --md-sys-color-primary: #A8C7FA;
    --md-sys-color-on-primary: #062E6F;
    --md-sys-color-primary-container: #0842A0;
    --md-sys-color-on-primary-container: #D3E3FD;
    --md-sys-color-surface: #131314;
    --md-sys-color-surface-container-low: #1B1B1D;
    --md-sys-color-surface-container: #1E1F20;
    --md-sys-color-surface-container-high: #282A2C;
    --md-sys-color-on-surface: #E3E3E3;
    --md-sys-color-on-surface-variant: #C4C7C5;
    --md-sys-color-outline: #8E918F;
    --md-sys-color-outline-variant: #444746;
    --md-sys-color-error: #F2B8B5;
    --md-sys-color-on-error: #601410;
    --md-sys-color-inverse-surface: #E3E3E3;
    --md-sys-color-inverse-on-surface: #303030;
    --p2a-contrast-halo: rgba(0, 0, 0, 0.72);
    --md-sys-elevation-2: 0 2px 8px 2px rgba(0, 0, 0, 0.36), 0 1px 3px rgba(0, 0, 0, 0.48);
    --md-sys-elevation-3: 0 6px 16px 4px rgba(0, 0, 0, 0.45), 0 2px 6px rgba(0, 0, 0, 0.52);
  }
}

*, *::before, *::after {
  box-sizing: border-box;
}

[hidden] {
  display: none !important;
}

.p2a-root {
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
  cursor: default;
  transition: opacity 140ms ease;
}

.p2a-root.is-peeking {
  opacity: 0.04;
}

@keyframes p2aViewportGlow {
  0%, 100% {
    box-shadow:
      inset 0 0 0 2px color-mix(in srgb, var(--md-sys-color-primary) 58%, transparent),
      inset 0 0 18px color-mix(in srgb, var(--md-sys-color-primary) 16%, transparent);
  }
  50% {
    box-shadow:
      inset 0 0 0 2px color-mix(in srgb, var(--md-sys-color-primary) 86%, transparent),
      inset 0 0 26px color-mix(in srgb, var(--md-sys-color-primary) 26%, transparent);
  }
}

.p2a-viewport-glow {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 1;
  animation: p2aViewportGlow 2.8s ease-in-out infinite;
}

.p2a-hover-box {
  position: fixed;
  pointer-events: none;
  border: 2px solid var(--md-sys-color-primary);
  background: color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent);
  border-radius: 6px;
  transition: top 60ms ease-out, left 60ms ease-out, width 60ms ease-out, height 60ms ease-out;
  display: none;
}

.p2a-hover-pill {
  position: fixed;
  pointer-events: none;
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.01em;
  padding: 4px 10px;
  border-radius: 9999px;
  box-shadow: var(--md-sys-elevation-2);
  white-space: nowrap;
  max-width: min(340px, calc(100vw - 16px));
  overflow: hidden;
  text-overflow: ellipsis;
  display: none;
}

.p2a-drag-box {
  position: fixed;
  pointer-events: none;
  border: 2px solid var(--md-sys-color-primary);
  background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent);
  border-radius: 6px;
  display: none;
  z-index: 4;
}

.p2a-drag-pill {
  position: fixed;
  pointer-events: none;
  padding: 4px 10px;
  border-radius: 9999px;
  background: var(--md-sys-color-inverse-surface);
  color: var(--md-sys-color-inverse-on-surface);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  box-shadow: var(--md-sys-elevation-2);
  display: none;
  z-index: 5;
}

.p2a-preview-matches {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 6;
}

.p2a-preview-match {
  position: fixed;
  left: 0;
  top: 0;
  pointer-events: none;
  border: 2px solid var(--md-sys-color-primary);
  background: color-mix(in srgb, var(--md-sys-color-primary) 14%, transparent);
  box-shadow: 0 0 0 1px var(--p2a-contrast-halo);
  border-radius: 6px;
  transition: opacity 120ms ease, box-shadow 120ms ease, background-color 120ms ease;
}

.p2a-preview-match.is-dimmed {
  opacity: 0.35;
}

.p2a-preview-match.is-focused {
  z-index: 7;
  border-width: 2.5px;
  background: color-mix(in srgb, var(--md-sys-color-primary) 22%, transparent);
  box-shadow: 0 0 0 1.5px var(--p2a-contrast-halo), 0 0 0 4px color-mix(in srgb, var(--md-sys-color-primary) 32%, transparent);
}

.p2a-match-badge {
  position: absolute;
  bottom: -10px;
  left: 50%;
  transform: translateX(-50%);
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9999px;
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);
  border: 1.5px solid var(--md-sys-color-surface);
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
}

.p2a-scope-box {
  position: fixed;
  left: 0;
  top: 0;
  pointer-events: none;
  border: 1.5px dashed color-mix(in srgb, var(--md-sys-color-primary) 72%, transparent);
  background: color-mix(in srgb, var(--md-sys-color-primary) 4%, transparent);
  border-radius: 8px;
}

.p2a-parent-preview {
  position: fixed;
  left: 0;
  top: 0;
  pointer-events: none;
  border: 2px dashed var(--md-sys-color-primary);
  background: color-mix(in srgb, var(--md-sys-color-primary) 9%, transparent);
  box-shadow: 0 0 0 1px var(--p2a-contrast-halo);
  border-radius: 8px;
  z-index: 6;
}

.p2a-item-box {
  position: fixed;
  left: 0;
  top: 0;
  pointer-events: none;
  border: 2px solid color-mix(in srgb, var(--md-sys-color-primary) 82%, transparent);
  background: color-mix(in srgb, var(--md-sys-color-primary) 8%, transparent);
  box-shadow: 0 0 0 1px var(--p2a-contrast-halo);
  border-radius: 6px;
  will-change: transform;
  z-index: 5;
}

.p2a-item-box.hovered,
.p2a-item-box.active {
  border-style: solid;
  border-width: 2.5px;
  border-color: var(--md-sys-color-primary);
  background: color-mix(in srgb, var(--md-sys-color-primary) 13%, transparent);
  box-shadow: 0 0 0 1.5px var(--p2a-contrast-halo), 0 0 0 4px color-mix(in srgb, var(--md-sys-color-primary) 26%, transparent);
}

.p2a-pin {
  position: fixed;
  left: 0;
  top: 0;
  z-index: 8;
  pointer-events: auto;
  width: 26px;
  height: 26px;
  border-radius: 9999px;
  border: 2px solid var(--md-sys-color-surface);
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: var(--md-sys-elevation-2);
  will-change: transform;
  transform: translate3d(var(--p2a-x, 0px), var(--p2a-y, 0px), 0) translate(-50%, -50%);
  transition: box-shadow 120ms cubic-bezier(0.2, 0, 0, 1);
  padding: 0;
}

.p2a-pin-num {
  line-height: 1;
}

.p2a-pin-tip {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  max-width: 240px;
  padding: 4px 10px;
  border-radius: 9999px;
  background: var(--md-sys-color-inverse-surface);
  color: var(--md-sys-color-inverse-on-surface);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
  box-shadow: var(--md-sys-elevation-2);
  opacity: 0;
  visibility: hidden;
  transition: opacity 120ms ease;
}

.p2a-pin:hover:not(.active) .p2a-pin-tip:not(:empty) {
  opacity: 1;
  visibility: visible;
}

.p2a-pin:hover {
  z-index: 5;
  transform: translate3d(var(--p2a-x, 0px), var(--p2a-y, 0px), 0) translate(-50%, -50%) scale(1.1);
}

.p2a-pin.active {
  box-shadow: 0 0 0 3px var(--md-sys-color-primary-container), var(--md-sys-elevation-2);
}

.p2a-popover {
  position: fixed;
  z-index: 12;
  pointer-events: auto;
  cursor: default;
  width: 348px;
  max-width: calc(100vw - 24px);
  background: var(--md-sys-color-surface-container-low);
  color: var(--md-sys-color-on-surface);
  border: 1px solid var(--md-sys-color-outline-variant);
  border-radius: 16px;
  box-shadow: var(--md-sys-elevation-3);
  padding: 14px;
  display: none;
  flex-direction: column;
  gap: 10px;
}

@keyframes p2aPopoverIn {
  from {
    opacity: 0;
    transform: translateY(4px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.p2a-popover.open {
  display: flex;
  animation: p2aPopoverIn 120ms cubic-bezier(0.2, 0, 0, 1);
}

.p2a-popover-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  cursor: grab;
  user-select: none;
}

.p2a-popover-header.is-dragging {
  cursor: grabbing;
}

.p2a-badge {
  flex-shrink: 0;
  height: 22px;
  min-width: 22px;
  padding: 0 7px;
  border-radius: 9999px;
  background: var(--md-sys-color-primary-container);
  color: var(--md-sys-color-on-primary-container);
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.p2a-chip {
  flex: 1;
  min-width: 0;
  padding: 3px 9px;
  border-radius: 8px;
  background: var(--md-sys-color-surface-container-high);
  color: var(--md-sys-color-on-surface-variant);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.p2a-parent-btn {
  flex-shrink: 0;
  height: 22px;
  padding: 0 8px;
  border-radius: 9999px;
  border: 1px solid var(--md-sys-color-outline-variant);
  background: var(--md-sys-color-surface);
  color: var(--md-sys-color-on-surface-variant);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.p2a-parent-btn:hover {
  background: var(--md-sys-color-primary-container);
  color: var(--md-sys-color-on-primary-container);
  border-color: transparent;
}

.p2a-ref-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 128px;
  overflow-y: auto;
}

.p2a-ref-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  height: 24px;
  padding: 0 6px 0 4px;
  border-radius: 9999px;
  background: var(--md-sys-color-surface-container-high);
  color: var(--md-sys-color-on-surface);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  cursor: default;
  transition: background-color 120ms ease, color 120ms ease;
}

.p2a-ref-chip:hover {
  background: var(--md-sys-color-primary-container);
  color: var(--md-sys-color-on-primary-container);
}

.p2a-ref-chip-idx {
  flex-shrink: 0;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 9999px;
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);
  font-family: inherit;
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.p2a-ref-chip-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 210px;
}

.p2a-ref-chip-remove {
  width: 16px;
  height: 16px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--md-sys-color-on-surface-variant);
  font-size: 11px;
  line-height: 1;
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.p2a-ref-chip-remove:hover {
  background: color-mix(in srgb, var(--md-sys-color-error) 16%, transparent);
  color: var(--md-sys-color-error);
}

.p2a-source-line {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  color: var(--md-sys-color-on-surface-variant);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.p2a-textarea {
  width: 100%;
  min-height: 76px;
  max-height: 180px;
  resize: none;
  cursor: text;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--md-sys-color-outline-variant);
  background: var(--md-sys-color-surface);
  color: var(--md-sys-color-on-surface);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.45;
  outline: none;
  transition: border-color 120ms ease;
}

.p2a-textarea:focus {
  border-color: var(--md-sys-color-primary);
  box-shadow: 0 0 0 1px var(--md-sys-color-primary);
}

.p2a-textarea.invalid {
  border-color: var(--md-sys-color-error);
  box-shadow: 0 0 0 1px var(--md-sys-color-error);
}

.p2a-error-text {
  display: none;
  font-size: 12px;
  color: var(--md-sys-color-error);
  margin-top: -4px;
}

.p2a-error-text.show {
  display: block;
}

.p2a-popover-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.p2a-popover-actions-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.p2a-btn {
  height: 28px;
  padding: 0 12px;
  border-radius: 9999px;
  border: none;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  white-space: nowrap;
  transition: background-color 120ms ease, opacity 120ms ease;
}

.p2a-btn:disabled {
  opacity: 0.48;
  cursor: default;
}

.p2a-btn-primary {
  background: var(--md-sys-color-primary);
  color: var(--md-sys-color-on-primary);
}

.p2a-btn-primary:hover:not(:disabled) {
  filter: brightness(1.06);
}

.p2a-btn-tonal {
  background: var(--md-sys-color-surface-container-high);
  color: var(--md-sys-color-on-surface);
}

.p2a-btn-tonal:hover:not(:disabled) {
  background: var(--md-sys-color-outline-variant);
}

.p2a-btn-text {
  background: transparent;
  color: var(--md-sys-color-on-surface-variant);
}

.p2a-btn-text:hover:not(:disabled) {
  background: var(--md-sys-color-surface-container-high);
  color: var(--md-sys-color-on-surface);
}

.p2a-btn-danger {
  background: transparent;
  color: var(--md-sys-color-error);
}

.p2a-btn-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--md-sys-color-error) 12%, transparent);
}

.p2a-btn-icon {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 9999px;
  background: transparent;
  color: var(--md-sys-color-on-surface-variant);
  font-size: 13px;
}

.p2a-btn-icon:hover:not(:disabled),
.p2a-btn-icon.is-open {
  background: var(--md-sys-color-surface-container-high);
  color: var(--md-sys-color-on-surface);
}

.p2a-btn-exit {
  font-size: 12px;
}

@keyframes p2aHudDotPulse {
  0%, 100% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--md-sys-color-primary) 45%, transparent);
  }
  50% {
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--md-sys-color-primary) 0%, transparent);
  }
}

.p2a-hud {
  position: fixed;
  bottom: 18px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 14;
  pointer-events: auto;
  cursor: default;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px 5px 10px;
  border-radius: 9999px;
  background: color-mix(in srgb, var(--md-sys-color-surface-container) 92%, transparent);
  backdrop-filter: blur(18px);
  color: var(--md-sys-color-on-surface);
  border: 1px solid color-mix(in srgb, var(--md-sys-color-primary) 42%, var(--md-sys-color-outline-variant));
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--md-sys-color-primary) 16%, transparent),
    0 8px 24px rgba(0, 0, 0, 0.16),
    0 2px 6px rgba(0, 0, 0, 0.1);
  max-width: calc(100vw - 24px);
  user-select: none;
}

.p2a-hud.is-dragging {
  cursor: grabbing;
}

.p2a-hud-drag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 4px 2px 2px;
  cursor: grab;
  color: var(--md-sys-color-on-surface-variant);
}

.p2a-hud.is-dragging .p2a-hud-drag {
  cursor: grabbing;
}

.p2a-hud-grip {
  font-size: 11px;
  letter-spacing: -1.5px;
  opacity: 0.65;
  line-height: 1;
}

.p2a-hud-dot {
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background: var(--md-sys-color-primary);
  flex-shrink: 0;
  animation: p2aHudDotPulse 2.4s ease-in-out infinite;
}

.p2a-hud-progressive {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.p2a-seg-btn kbd {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
  opacity: 0.72;
  margin-left: 2px;
}

.p2a-more-menu {
  position: fixed;
  bottom: 68px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 16;
  pointer-events: auto;
  min-width: 224px;
  padding: 6px;
  border-radius: 14px;
  background: var(--md-sys-color-surface);
  border: 1px solid var(--md-sys-color-outline-variant);
  box-shadow: var(--md-sys-elevation-3);
  display: flex;
  flex-direction: column;
  gap: 2px;
  animation: p2aPopoverIn 110ms cubic-bezier(0.2, 0, 0, 1);
}

.p2a-more-check {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 12px;
  color: var(--md-sys-color-on-surface);
  cursor: pointer;
}

.p2a-more-check:hover {
  background: var(--md-sys-color-surface-container);
}

.p2a-more-check input {
  accent-color: var(--md-sys-color-primary);
  margin: 0;
}

.p2a-more-check:has(input:disabled) {
  opacity: 0.5;
  cursor: default;
}

.p2a-more-sep {
  height: 1px;
  background: var(--md-sys-color-outline-variant);
  opacity: 0.6;
  margin: 3px 6px;
}

.p2a-more-item {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--md-sys-color-on-surface);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  text-align: left;
  padding: 7px 10px;
  border-radius: 8px;
  cursor: pointer;
}

.p2a-more-item:hover:not(:disabled) {
  background: var(--md-sys-color-surface-container);
}

.p2a-more-item:disabled {
  opacity: 0.45;
  cursor: default;
}

.p2a-more-item.is-danger {
  color: var(--md-sys-color-error);
}

.p2a-more-item.is-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--md-sys-color-error) 12%, transparent);
}

.p2a-more-hint {
  margin-top: 2px;
  padding: 5px 10px 3px;
  border-top: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 50%, transparent);
  font-size: 11px;
  color: var(--md-sys-color-on-surface-variant);
}

.p2a-hud-list-btn {
  height: 28px;
  padding: 0 10px;
  border-radius: 9999px;
  border: none;
  background: transparent;
  color: var(--md-sys-color-on-surface);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: default;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: background-color 120ms ease;
}

.p2a-hud-list-btn.has-items {
  cursor: pointer;
  background: var(--md-sys-color-surface-container-high);
}

.p2a-hud-list-btn.has-items:hover,
.p2a-hud-list-btn.is-open {
  background: var(--md-sys-color-primary-container);
  color: var(--md-sys-color-on-primary-container);
}

.p2a-seg-group {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 9999px;
  background: var(--md-sys-color-surface-container-high);
  gap: 2px;
}

.p2a-seg-btn {
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--md-sys-color-on-surface-variant);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease;
}

.p2a-seg-btn:hover:not(.is-active) {
  color: var(--md-sys-color-on-surface);
}

.p2a-seg-btn.is-active {
  background: var(--md-sys-color-primary-container);
  color: var(--md-sys-color-on-primary-container);
}

.p2a-list-dropdown {
  position: fixed;
  bottom: 68px;
  left: 50%;
  transform: translateX(-50%);
  width: min(400px, calc(100vw - 24px));
  max-height: 300px;
  pointer-events: auto;
  border-radius: 16px;
  background: var(--md-sys-color-surface);
  border: 1px solid var(--md-sys-color-outline-variant);
  box-shadow: var(--md-sys-elevation-3);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  z-index: 15;
  animation: p2aPopoverIn 110ms cubic-bezier(0.2, 0, 0, 1);
}

.p2a-list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: var(--md-sys-color-surface-container);
  border-bottom: 1px solid var(--md-sys-color-outline-variant);
  font-size: 12px;
  font-weight: 600;
  color: var(--md-sys-color-on-surface-variant);
}

.p2a-list-items {
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.p2a-list-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px;
  border-radius: 10px;
}

.p2a-list-row:hover {
  background: var(--md-sys-color-surface-container);
}

.p2a-list-row.is-active {
  background: color-mix(in srgb, var(--md-sys-color-primary-container) 55%, transparent);
}

.p2a-list-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  padding: 4px;
  font-family: inherit;
}

.p2a-list-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.p2a-list-note {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--md-sys-color-on-surface);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.p2a-list-meta {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  color: var(--md-sys-color-on-surface-variant);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.p2a-list-del {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--md-sys-color-on-surface-variant);
  cursor: pointer;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
}

.p2a-list-del:hover {
  background: color-mix(in srgb, var(--md-sys-color-error) 14%, transparent);
  color: var(--md-sys-color-error);
}

.p2a-preview-backdrop {
  position: fixed;
  inset: 0;
  z-index: 30;
  pointer-events: auto;
  background: rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(3px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.p2a-preview-card {
  width: min(720px, 100%);
  max-height: 82vh;
  background: var(--md-sys-color-surface);
  color: var(--md-sys-color-on-surface);
  border: 1px solid var(--md-sys-color-outline-variant);
  border-radius: 24px;
  box-shadow: var(--md-sys-elevation-3);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.p2a-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--md-sys-color-outline-variant);
  flex-wrap: wrap;
}

.p2a-preview-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.p2a-preview-sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--md-sys-color-on-surface-variant);
}

.p2a-preview-tabs {
  display: inline-flex;
  padding: 3px;
  border-radius: 9999px;
  background: var(--md-sys-color-surface-container-high);
  gap: 2px;
}

.p2a-preview-tab {
  border: none;
  height: 28px;
  padding: 0 12px;
  border-radius: 9999px;
  background: transparent;
  color: var(--md-sys-color-on-surface-variant);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.p2a-preview-tab.is-active {
  background: var(--md-sys-color-surface);
  color: var(--md-sys-color-on-surface);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.14);
}

.p2a-preview-body {
  flex: 1;
  min-height: 180px;
  overflow: auto;
  padding: 16px 20px;
  background: var(--md-sys-color-surface-container);
}

.p2a-preview-code {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  color: var(--md-sys-color-on-surface);
}

.p2a-preview-summary {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.p2a-preview-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 14px;
  background: var(--md-sys-color-surface);
  border: 1px solid var(--md-sys-color-outline-variant);
  cursor: pointer;
  text-align: left;
  font-family: inherit;
  color: inherit;
}

.p2a-preview-row:hover {
  border-color: var(--md-sys-color-primary);
}

.p2a-preview-row-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.p2a-preview-row-note {
  font-size: 13px;
  font-weight: 500;
}

.p2a-preview-row-meta {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  color: var(--md-sys-color-on-surface-variant);
  word-break: break-all;
}

.p2a-preview-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 14px 20px;
  border-top: 1px solid var(--md-sys-color-outline-variant);
}

.p2a-divider {
  width: 1px;
  height: 18px;
  background: var(--md-sys-color-outline-variant);
  flex-shrink: 0;
}

.p2a-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--md-sys-color-on-surface-variant);
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
}

.p2a-check input {
  accent-color: var(--md-sys-color-primary);
  width: 14px;
  height: 14px;
  margin: 0;
  cursor: pointer;
}

.p2a-hud-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.p2a-snackbar {
  position: fixed;
  bottom: 76px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 31;
  pointer-events: auto;
  cursor: default;
  background: var(--md-sys-color-inverse-surface);
  color: var(--md-sys-color-inverse-on-surface);
  padding: 10px 16px;
  border-radius: 12px;
  font-size: 13px;
  font-weight: 500;
  box-shadow: var(--md-sys-elevation-3);
  max-width: min(460px, calc(100vw - 32px));
  display: none;
  align-items: center;
  gap: 10px;
}

/* Copying from the preview reports back below the dialog instead of behind it. */
.p2a-preview-backdrop:not([hidden]) ~ .p2a-snackbar {
  bottom: 20px;
}

.p2a-snackbar.show {
  display: inline-flex;
}

.p2a-snackbar-action {
  flex: none;
  margin: -4px -8px -4px 0;
  padding: 4px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.p2a-snackbar-action:hover {
  background: rgba(128, 128, 128, 0.28);
}

.p2a-drag-arrow,
.p2a-item-arrow {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  pointer-events: none;
  overflow: visible;
}

.p2a-drag-arrow {
  display: none;
  z-index: 2147483641;
}

.p2a-item-arrow {
  display: none;
  z-index: 5;
}

@media (max-width: 540px) {
  .p2a-hud {
    flex-wrap: wrap;
    justify-content: center;
    border-radius: 20px;
    padding: 8px 12px;
    gap: 6px 10px;
    bottom: 12px;
  }

  .p2a-divider {
    display: none;
  }

  .p2a-snackbar {
    bottom: 108px;
  }

  .p2a-list-dropdown {
    bottom: 104px;
  }
}
`;
