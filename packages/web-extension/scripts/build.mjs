import { copyFile, cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import * as esbuild from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, '..');
const srcDir = join(pkgRoot, 'src');
const distDir = join(pkgRoot, 'dist');
const iconsDir = join(distDir, 'icons');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBytes, data, crcBuf]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function roundedBoxSdf(px, py, halfW, halfH, radius) {
  const qx = Math.abs(px) - halfW + radius;
  const qy = Math.abs(py) - halfH + radius;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - radius;
}

function renderM3IconPng(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const half = size / 2;
  const pad = size * 0.06;
  const boxHalf = half - pad;
  const corner = size * 0.24;

  // Google Material 3 Primary (#0B57D0) & Primary Container accent (#D3E3FD)
  const bgR = 11;
  const bgG = 87;
  const bgB = 208;

  const ringRadius = size * 0.27;
  const ringThickness = Math.max(1.4, size * 0.075);
  const dotRadius = Math.max(1.5, size * 0.105);

  for (let y = 0; y < size; y += 1) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // PNG filter type 0 (None)
    const py = y + 0.5 - half;

    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5 - half;
      const boxDist = roundedBoxSdf(px, py, boxHalf, boxHalf, corner);
      const bgAlpha = clamp01(0.5 - boxDist);

      const radial = Math.hypot(px, py);
      const ringDist = Math.abs(radial - ringRadius) - ringThickness / 2;
      const ringAlpha = clamp01(0.5 - ringDist);

      const dotDist = radial - dotRadius;
      const dotAlpha = clamp01(0.5 - dotDist);

      const fgAlpha = Math.max(ringAlpha * 0.92, dotAlpha);
      const r = Math.round(bgR * (1 - fgAlpha) + 255 * fgAlpha);
      const g = Math.round(bgG * (1 - fgAlpha) + 255 * fgAlpha);
      const b = Math.round(bgB * (1 - fgAlpha) + 255 * fgAlpha);
      const a = Math.round(bgAlpha * 255);

      const offset = rowOffset + 1 + x * 4;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildM3SvgIcon() {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">',
    '  <rect x="8" y="8" width="112" height="112" rx="30" fill="#0B57D0"/>',
    '  <circle cx="64" cy="64" r="34" stroke="#FFFFFF" stroke-opacity="0.92" stroke-width="10"/>',
    '  <circle cx="64" cy="64" r="13.5" fill="#FFFFFF"/>',
    '</svg>',
    '',
  ].join('\n');
}

async function build() {
  await rm(distDir, { recursive: true, force: true });
  await mkdir(iconsDir, { recursive: true });

  const common = {
    bundle: true,
    platform: 'browser',
    target: 'chrome114',
    sourcemap: false,
    minify: false,
    logLevel: 'info',
  };

  await Promise.all([
    esbuild.build({
      ...common,
      entryPoints: [join(srcDir, 'content.ts')],
      outfile: join(distDir, 'content.js'),
      format: 'iife',
    }),
    esbuild.build({
      ...common,
      entryPoints: [join(srcDir, 'context-tracker.ts')],
      outfile: join(distDir, 'context-tracker.js'),
      format: 'iife',
    }),
    esbuild.build({
      ...common,
      entryPoints: [join(srcDir, 'page-probe.ts')],
      outfile: join(distDir, 'page-probe.js'),
      format: 'iife',
    }),
    esbuild.build({
      ...common,
      entryPoints: [join(srcDir, 'webmcp.ts')],
      outfile: join(distDir, 'webmcp.js'),
      format: 'iife',
    }),
    esbuild.build({
      ...common,
      entryPoints: [join(srcDir, 'background.ts')],
      outfile: join(distDir, 'background.js'),
      format: 'esm',
    }),
    esbuild.build({
      ...common,
      entryPoints: [join(srcDir, 'popup.ts')],
      outfile: join(distDir, 'popup.js'),
      format: 'esm',
    }),
  ]);

  await Promise.all([
    copyFile(join(pkgRoot, 'manifest.json'), join(distDir, 'manifest.json')),
    cp(join(pkgRoot, '_locales'), join(distDir, '_locales'), { recursive: true }),
    copyFile(join(srcDir, 'popup.html'), join(distDir, 'popup.html')),
    writeFile(join(iconsDir, 'icon16.png'), renderM3IconPng(16)),
    writeFile(join(iconsDir, 'icon48.png'), renderM3IconPng(48)),
    writeFile(join(iconsDir, 'icon128.png'), renderM3IconPng(128)),
    writeFile(join(iconsDir, 'icon.svg'), buildM3SvgIcon(), 'utf8'),
  ]);
}

await build();
