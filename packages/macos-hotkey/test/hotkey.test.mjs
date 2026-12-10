import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binPath = path.join(rootDir, 'dist', 'point2ai-hotkey');

test('point2ai-hotkey validates valid and invalid hotkey strings on macOS', { skip: process.platform !== 'darwin' }, () => {
  assert.equal(existsSync(binPath), true, 'dist/point2ai-hotkey should be built');

  const out1 = execFileSync(binPath, ['--check-hotkey', '--hotkey', 'option+shift+a'], {
    encoding: 'utf8',
  }).trim();
  assert.equal(out1, 'Option+Shift+A (⌥⇧A)');

  const out2 = execFileSync(binPath, ['--check-hotkey', '--hotkey', 'cmd+shift+9'], {
    encoding: 'utf8',
  }).trim();
  assert.equal(out2, 'Shift+Cmd+9 (⇧⌘9)');

  assert.throws(() => {
    execFileSync(binPath, ['--check-hotkey', '--hotkey', 'invalid+zzz'], { stdio: 'pipe' });
  });
});
