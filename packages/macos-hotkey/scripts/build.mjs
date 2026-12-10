import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(rootDir, 'dist');
const srcFile = path.join(rootDir, 'src', 'main.swift');
const outBin = path.join(distDir, 'point2ai-hotkey');

if (process.platform !== 'darwin') {
  console.log('[macos-hotkey] skipping native macOS binary build on', process.platform);
  process.exit(0);
}

await fs.mkdir(distDir, { recursive: true });
const cacheDir = '/tmp/point2ai-swift-module-cache';
await fs.mkdir(cacheDir, { recursive: true });
execFileSync(
  'swiftc',
  [
    '-O',
    '-module-cache-path',
    cacheDir,
    '-framework',
    'AppKit',
    '-framework',
    'Carbon',
    srcFile,
    '-o',
    outBin,
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      CLANG_MODULE_CACHE_PATH: cacheDir,
      SWIFT_MODULE_CACHE_PATH: cacheDir,
    },
  },
);
console.log('built dist/point2ai-hotkey');
