import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatOverlayListMarkdown,
  formatOverlaySummaryMarkdown,
  isOverlayExpired,
  matchesOverlayUrlPattern,
  validatePushOverlayRequest,
  type AgentOverlayPayload,
} from '../src/index.js';

test('validatePushOverlayRequest accepts valid selector, textMatch, and rect targets', () => {
  const res = validatePushOverlayRequest({
    urlPattern: 'http://localhost:3000/pricing*',
    title: 'UI 修改验收',
    createdBy: 'claude-code',
    ttlMs: 60_000,
    annotations: [
      {
        selector: '.pricing-card .cta-btn',
        kind: 'changed',
        label: '已调整为主色 #2563EB',
        sourceHint: 'src/PricingCard.tsx:64',
      },
      {
        textMatch: '年付立省20%',
        kind: 'question',
        label: '是否缩短为 -20%？',
      },
      {
        rect: { x: 10.4, y: 20.6, w: 120, h: 40 },
        kind: 'warning',
        label: '此处可能溢出',
      },
    ],
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.data.annotations.length, 3);
  assert.equal(res.data.annotations[0]?.allowReply, false);
  assert.equal(res.data.annotations[1]?.allowReply, true);
  assert.deepEqual(res.data.annotations[2]?.rect, { x: 10, y: 21, w: 120, h: 40 });
});

test('validatePushOverlayRequest rejects empty annotations or missing target', () => {
  const empty = validatePushOverlayRequest({ annotations: [] });
  assert.equal(empty.ok, false);

  const missingTarget = validatePushOverlayRequest({
    annotations: [{ label: 'Missing target' }],
  });
  assert.equal(missingTarget.ok, false);

  const badKind = validatePushOverlayRequest({
    annotations: [{ selector: '#app', label: 'Bad kind', kind: 'unknown' }],
  });
  assert.equal(badKind.ok, false);
});

test('matchesOverlayUrlPattern supports wildcard, prefix, and open patterns', () => {
  assert.equal(matchesOverlayUrlPattern('https://example.com/a', undefined), true);
  assert.equal(matchesOverlayUrlPattern('https://example.com/a', '*'), true);
  assert.equal(
    matchesOverlayUrlPattern('http://localhost:3000/pricing?plan=pro', 'http://localhost:3000/pricing*'),
    true,
  );
  assert.equal(
    matchesOverlayUrlPattern('http://localhost:3000/docs', 'http://localhost:3000/pricing*'),
    false,
  );
  assert.equal(
    matchesOverlayUrlPattern('https://app.example.com/org/42/settings', 'https://*.example.com/*/settings'),
    true,
  );
});

test('isOverlayExpired and Markdown formatters work as expected', () => {
  const overlay: AgentOverlayPayload = {
    id: 'ovl_20261219_235000_abcd',
    version: 1,
    title: '验收清单',
    urlPattern: 'http://localhost:3000/*',
    createdBy: 'cursor',
    createdAt: '2026-12-19T15:00:00.000Z',
    ttlMs: 60_000,
    annotations: [
      {
        id: 'ann_1',
        selector: '.btn-primary',
        kind: 'changed',
        label: '圆角调整为 10px',
        allowReply: false,
      },
    ],
  };

  assert.equal(isOverlayExpired(overlay, Date.parse('2026-12-19T15:00:30.000Z')), false);
  assert.equal(isOverlayExpired(overlay, Date.parse('2026-12-19T15:01:01.000Z')), true);

  const summary = formatOverlaySummaryMarkdown(overlay);
  assert.match(summary, /ovl_20261219_235000_abcd/);
  assert.match(summary, /\.btn-primary/);

  const table = formatOverlayListMarkdown([overlay]);
  assert.match(table, /验收清单/);
  assert.equal(formatOverlayListMarkdown([]), 'No active AI overlays.');
});
