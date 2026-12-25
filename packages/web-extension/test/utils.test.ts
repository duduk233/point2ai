import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_HUB_PORT, normalizeHubPort, parseValidHubPort } from '../src/messages.js';
import {
  computeHoverPillPosition,
  computePopoverPosition,
  formatShortcutForDisplay,
  formatToggleError,
  getSubmitShortcutLabel,
  isMacOs,
  isRectOutsideViewport,
  isRestrictedPageUrl,
  resolvePinPosition,
} from '../src/utils.js';
import { setLocale, t } from '../src/i18n.js';

test('parseValidHubPort and normalizeHubPort validate port range 1..65535', () => {
  assert.equal(parseValidHubPort(4242), 4242);
  assert.equal(parseValidHubPort(' 8080 '), 8080);
  assert.equal(parseValidHubPort('0'), null);
  assert.equal(parseValidHubPort('65536'), null);
  assert.equal(parseValidHubPort('4242abc'), null);
  assert.equal(normalizeHubPort('invalid'), DEFAULT_HUB_PORT);
});

test('OS detection and shortcut formatting work across macOS and Win/Linux', () => {
  assert.equal(isMacOs('MacIntel'), true);
  assert.equal(isMacOs('Win32'), false);
  assert.equal(getSubmitShortcutLabel(true), '⌘↵');
  assert.equal(getSubmitShortcutLabel(false), 'Ctrl+Enter');
  assert.equal(formatShortcutForDisplay('Alt+Shift+P', true), 'Option+Shift+P');
  assert.equal(formatShortcutForDisplay('Alt+Shift+P', false), 'Alt+Shift+P');
  assert.equal(formatShortcutForDisplay('', true), '');
});

test('isRestrictedPageUrl and formatToggleError translate system/store/PDF pages cleanly', () => {
  assert.equal(isRestrictedPageUrl('chrome://extensions'), true);
  assert.equal(isRestrictedPageUrl('edge://settings'), true);
  assert.equal(isRestrictedPageUrl('https://chromewebstore.google.com/detail/xyz'), true);
  assert.equal(isRestrictedPageUrl('https://example.com/manual.pdf?download=1'), true);
  assert.equal(isRestrictedPageUrl('https://example.com/dashboard'), false);

  assert.equal(
    formatToggleError('Cannot access a chrome:// URL', 'chrome://settings'),
    t.restrictedPage,
  );
  assert.equal(
    formatToggleError('The extensions gallery cannot be scripted.'),
    t.restrictedPage,
  );
  assert.equal(formatToggleError('Custom failure', 'https://example.com'), 'Custom failure');
});

test('isRectOutsideViewport hides completely offscreen or zero-sized elements', () => {
  assert.equal(
    isRectOutsideViewport({ left: 10, top: -200, right: 100, bottom: -10, width: 90, height: 190 }, 1280, 720),
    true,
  );
  assert.equal(
    isRectOutsideViewport({ left: 10, top: 730, right: 100, bottom: 800, width: 90, height: 70 }, 1280, 720),
    true,
  );
  assert.equal(
    isRectOutsideViewport({ left: 10, top: -20, right: 100, bottom: 30, width: 90, height: 50 }, 1280, 720),
    false,
  );
  assert.equal(
    isRectOutsideViewport({ left: 10, top: 10, right: 10, bottom: 10, width: 0, height: 0 }, 1280, 720),
    true,
  );
});

test('resolvePinPosition offsets overlapping pins by +18px step', () => {
  const placed: Array<{ x: number; y: number }> = [];
  const p1 = resolvePinPosition({ left: 16, top: 16 }, 1280, 720, placed);
  placed.push(p1);
  const p2 = resolvePinPosition({ left: 18, top: 18 }, 1280, 720, placed);
  placed.push(p2);
  const p3 = resolvePinPosition({ left: 16, top: 16 }, 1280, 720, placed);

  assert.deepEqual(p1, { x: 16, y: 16 });
  assert.deepEqual(p2, { x: 36, y: 18 });
  assert.deepEqual(p3, { x: 70, y: 16 });
  assert.equal(Math.abs(p3.x - p2.x) >= 18, true);
});

test('computeHoverPillPosition clamps against real pill width and HUD reserve', () => {
  const pos = computeHoverPillPosition(
    { left: 1180, top: 680, bottom: 710 },
    240,
    24,
    1280,
    720,
    86,
  );
  assert.equal(pos.left <= 1280 - 240 - 8, true);
  assert.equal(pos.top <= 720 - 86 - 24, true);
});

test('computePopoverPosition avoids covering #N pin on full-width elements', () => {
  const pinPos = { x: 16, y: 16 };
  const pos = computePopoverPosition(
    { left: 0, top: 0, right: 1280 },
    pinPos,
    320,
    220,
    1280,
    720,
    86,
  );

  // Popover must not overlap [pinPos.x - 18, pinPos.x + 18] x [pinPos.y - 18, pinPos.y + 18]
  const overlapsX = pos.left < pinPos.x + 18 && pos.left + 320 > pinPos.x - 18;
  const overlapsY = pos.top < pinPos.y + 18 && pos.top + 220 > pinPos.y - 18;
  assert.equal(overlapsX && overlapsY, false);
});

test('computePopoverPosition places cleanly below wide top navbar, above wide bottom bar, and left of right-edge target', () => {
  const topBarPos = computePopoverPosition(
    { left: 10, top: 10, right: 1260, bottom: 56 },
    { x: 16, y: 16 },
    348,
    240,
    1280,
    720,
    86,
  );
  assert.equal(topBarPos.top >= 56 + 16, true);

  const bottomBarPos = computePopoverPosition(
    { left: 10, top: 560, right: 1260, bottom: 610 },
    { x: 16, y: 560 },
    348,
    220,
    1280,
    720,
    86,
  );
  assert.equal(bottomBarPos.top + 220 <= 560 - 16, true);

  const rightEdgePos = computePopoverPosition(
    { left: 1080, top: 120, right: 1250, bottom: 164 },
    { x: 1080, y: 120 },
    348,
    220,
    1280,
    720,
    86,
  );
  assert.equal(rightEdgePos.left + 348 <= 1080 - 16, true);
});

test('setLocale switches every following message', () => {
  setLocale('zh');
  assert.equal(t.itemCount(2), '已标 2 条 ▾');
  assert.equal(formatToggleError('Cannot access chrome:// URL'), t.restrictedPage);
  setLocale('en');
  assert.equal(t.copiedItems(1), 'Copied 1 annotation. Paste it into your AI tool');
  const texts = Object.values(t).flatMap((v) => (typeof v === 'string' ? [v] : []));
  assert.doesNotMatch(texts.join('\n'), /[\u3000-\u9fff\uff00-\uffef]/);
});
