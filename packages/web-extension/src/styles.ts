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
    --md-sys-elevation-2: 0 2px 8px 2px rgba(0, 0, 0, 0.36), 0 1px 3px rgba(0, 0, 0, 0.48);
    --md-sys-elevation-3: 0 6px 16px 4px rgba(0, 0, 0, 0.45), 0 2px 6px rgba(0, 0, 0, 0.52);
  }
}

*, *::before, *::after {
  box-sizing: border-box;
}

.p2a-root {
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
  cursor: default;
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

.p2a-item-box {
  position: fixed;
  left: 0;
  top: 0;
  pointer-events: none;
  border: 1.5px dashed color-mix(in srgb, var(--md-sys-color-primary) 72%, transparent);
  border-radius: 6px;
  will-change: transform;
}

.p2a-item-box.active {
  border-style: solid;
  border-width: 2px;
  border-color: var(--md-sys-color-primary);
  background: color-mix(in srgb, var(--md-sys-color-primary) 6%, transparent);
}

.p2a-pin {
  position: fixed;
  left: 0;
  top: 0;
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

.p2a-pin:hover {
  transform: translate3d(var(--p2a-x, 0px), var(--p2a-y, 0px), 0) translate(-50%, -50%) scale(1.1);
}

.p2a-pin.active {
  box-shadow: 0 0 0 3px var(--md-sys-color-primary-container), var(--md-sys-elevation-2);
}

.p2a-popover {
  position: fixed;
  pointer-events: auto;
  cursor: default;
  width: 320px;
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

.p2a-popover.open {
  display: flex;
}

.p2a-popover-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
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

.p2a-hud {
  position: fixed;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  pointer-events: auto;
  cursor: default;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px 7px 14px;
  border-radius: 9999px;
  background: var(--md-sys-color-surface-container);
  color: var(--md-sys-color-on-surface);
  border: 1px solid var(--md-sys-color-outline-variant);
  box-shadow: var(--md-sys-elevation-3);
  max-width: calc(100vw - 24px);
}

.p2a-hud-brand {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.p2a-hud-dot {
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background: var(--md-sys-color-primary);
  flex-shrink: 0;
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

.p2a-snackbar.show {
  display: inline-flex;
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
}
`;
