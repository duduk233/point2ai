import assert from 'node:assert/strict';
import test from 'node:test';
import { redactHtml, redactText, redactUrl } from '../src/index.js';

test('redactUrl removes credentials and keeps what identifies the page', () => {
  const cases: Array<[string, string]> = [
    ['http://localhost:3000/orders?tab=open&page=2#top', 'http://localhost:3000/orders?tab=open&page=2#top'],
    ['https://a.dev/reset?token=abc123&lang=en', 'https://a.dev/reset?token=…&lang=en'],
    ['https://user:pw@a.dev/x', 'https://a.dev/x'],
    ['https://a.dev/cb#access_token=abc&state=1', 'https://a.dev/cb#access_token=…&state=1'],
    ['https://a.dev/#/reset?resetToken=abc', 'https://a.dev/#/reset?resetToken=…'],
    ['/f?X-Amz-Signature=99&w=100', '/f?X-Amz-Signature=…&w=100'],
    ['/f?k=9f8a7c6b5d4e3f2a1b0c9d8e7f6a', '/f?k=…'],
    ['/o?id=3f2504e0-4f89-11d3-9a0c-0305e82c3301', '/o?id=3f2504e0-4f89-11d3-9a0c-0305e82c3301'],
    ['/s?postcode=1000&keyword=pin', '/s?postcode=1000&keyword=pin'],
  ];
  for (const [input, expected] of cases) assert.equal(redactUrl(input), expected);
});

test('redactHtml drops typed and embedded values but keeps structure and labels', () => {
  const html = redactHtml(
    [
      '<form class="auth-form" data-testid="token-form" action="/reset?token=abc123&amp;step=2">',
      '<input type="hidden" name="csrf" value="tok_9f8a7c">',
      '<input type="password" value="hunter2" placeholder="Password">',
      "<input name='email' value='me@example.com' disabled>",
      '<input value=plain>',
      '<input type="submit" value="Sign in">',
      '<textarea rows="3">private note</textarea>',
      '<div data-session-id="s_1" data-state="open">Hi</div>',
      '<meta name="csrf-token" content="zzz">',
      '</form>',
    ].join(''),
  );
  assert.doesNotMatch(html, /abc123|tok_9f8a7c|hunter2|me@example\.com|plain|private note|s_1|zzz/);
  for (const kept of [
    'class="auth-form"',
    'data-testid="token-form"',
    'step=2',
    'name="csrf"',
    'placeholder="Password"',
    'value="Sign in"',
    'data-state="open"',
    'disabled>',
    '<textarea rows="3">',
  ]) {
    assert.ok(html.includes(kept), `${kept} missing in ${html}`);
  }
});

test('redactText only touches strings that are credentials by format', () => {
  // Made up, and joined here so that secret scanners do not mistake it for a real token.
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0In0', 'abc_DEF-123'].join('.');
  assert.equal(redactText(`Bearer ${jwt} ok`), 'Bearer … ok');
  assert.equal(redactText('key sk-proj-abcdefgh12345678'), 'key …');
  assert.equal(redactText('AKIAIOSFODNN7EXAMPLE'), '…');
  assert.equal(redactText('Order 20261210 task-list sk-button'), 'Order 20261210 task-list sk-button');
});
