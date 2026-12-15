import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  cropCleanImage,
  cropPngBuffer,
  decodePngPixels,
  encodePng,
  getImageDimensions,
  parsePngHeader,
  renderIndexPngBuffer,
} from '../src/index.js';

function createQuadrantRgbPng(width = 20, height = 20): Buffer {
  const halfW = Math.floor(width / 2);
  const halfH = Math.floor(height / 2);
  const pixels = new Uint8Array(width * height * 3);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      if (y < halfH && x < halfW) {
        // Top-left: Red
        pixels[idx] = 255;
        pixels[idx + 1] = 0;
        pixels[idx + 2] = 0;
      } else if (y < halfH && x >= halfW) {
        // Top-right: Green
        pixels[idx] = 0;
        pixels[idx + 1] = 255;
        pixels[idx + 2] = 0;
      } else if (y >= halfH && x < halfW) {
        // Bottom-left: Blue
        pixels[idx] = 0;
        pixels[idx + 1] = 0;
        pixels[idx + 2] = 255;
      } else {
        // Bottom-right: Yellow
        pixels[idx] = 255;
        pixels[idx + 1] = 255;
        pixels[idx + 2] = 0;
      }
    }
  }

  return encodePng(width, height, 2, pixels);
}

test('cropPngBuffer crops 4-quadrant RGB PNG with exact pixel accuracy and zero burned-in marks', () => {
  const png = createQuadrantRgbPng(20, 20);
  const header = parsePngHeader(png);
  assert.equal(header.width, 20);
  assert.equal(header.height, 20);
  assert.equal(header.colorType, 2);

  // Crop bottom-right quadrant (Yellow: 255, 255, 0)
  const cropped = cropPngBuffer(png, { x: 10, y: 10, w: 10, h: 10 });
  assert.equal(cropped.width, 10);
  assert.equal(cropped.height, 10);

  const decoded = decodePngPixels(cropped.buffer);
  assert.equal(decoded.width, 10);
  assert.equal(decoded.height, 10);
  assert.equal(decoded.channels, 3);

  for (let i = 0; i < decoded.pixels.length; i += 3) {
    assert.equal(decoded.pixels[i], 255);
    assert.equal(decoded.pixels[i + 1], 255);
    assert.equal(decoded.pixels[i + 2], 0);
  }
});

test('cropPngBuffer preserves RGBA alpha channel and clamps bounds cleanly', () => {
  const pixels = new Uint8Array(8 * 8 * 4);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const idx = (y * 8 + x) * 4;
      pixels[idx] = x * 30;
      pixels[idx + 1] = y * 30;
      pixels[idx + 2] = 120;
      pixels[idx + 3] = 200;
    }
  }
  const rgbaPng = encodePng(8, 8, 6, pixels);
  const cropped = cropPngBuffer(rgbaPng, { x: 4, y: 2, w: 10, h: 4 });
  assert.equal(cropped.width, 4);
  assert.equal(cropped.height, 4);

  const decoded = decodePngPixels(cropped.buffer);
  assert.equal(decoded.channels, 4);
  // Top-left pixel of crop corresponds to (x=4, y=2)
  assert.equal(decoded.pixels[0], 120);
  assert.equal(decoded.pixels[1], 60);
  assert.equal(decoded.pixels[2], 120);
  assert.equal(decoded.pixels[3], 200);
});

test('cropCleanImage and getImageDimensions read/write files cleanly', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'point2ai-crop-test-'));
  try {
    const srcPath = path.join(tmpDir, 'source.png');
    const destPath = path.join(tmpDir, 'crops', 'quad.png');
    const png = createQuadrantRgbPng(24, 16);
    await fs.writeFile(srcPath, png);

    const dims = await getImageDimensions(srcPath);
    assert.deepEqual(dims, { width: 24, height: 16 });

    // Top-right quadrant (Green: 0, 255, 0)
    const cropDims = await cropCleanImage({
      sourcePath: srcPath,
      destPath,
      rect: { x: 12, y: 0, w: 12, h: 8 },
    });
    assert.deepEqual(cropDims, { width: 12, height: 8 });

    const outBuf = await fs.readFile(destPath);
    const decoded = decodePngPixels(outBuf);
    assert.equal(decoded.width, 12);
    assert.equal(decoded.height, 8);
    for (let i = 0; i < decoded.pixels.length; i += 3) {
      assert.equal(decoded.pixels[i], 0);
      assert.equal(decoded.pixels[i + 1], 255);
      assert.equal(decoded.pixels[i + 2], 0);
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('renderIndexPngBuffer renders numbered Set-of-Mark index PNG and downscales oversized images without mutating source', () => {
  const w = 320;
  const h = 240;
  const bg = new Uint8Array(w * h * 3).fill(240);
  const srcPng = encodePng(w, h, 2, bg);

  const rendered = renderIndexPngBuffer(
    srcPng,
    [
      { index: 1, shape: 'box', px: { x: 40, y: 60, w: 80, h: 40 } },
      { index: 2, shape: 'point', px: { x: 240, y: 160, w: 0, h: 0 } },
      {
        index: 3,
        shape: 'arrow',
        px: { x: 80, y: 160, w: 120, h: 30 },
        arrow: { from: { x: 80, y: 190 }, to: { x: 200, y: 160 } },
      },
    ],
    { maxDimension: 1280 },
  );
  assert.equal(rendered.width, 320);
  assert.equal(rendered.height, 240);
  assert.equal(rendered.scale, 1);

  const decoded = decodePngPixels(rendered.buffer);
  assert.equal(decoded.channels, 4);

  // Small box interior (16x16 < 24px tint threshold) remains clean 240 gray while outset border & badge contain vivid red (#D93025)
  const smallRendered = renderIndexPngBuffer(srcPng, [
    { index: 1, shape: 'box', px: { x: 100, y: 100, w: 16, h: 16 } },
  ]);
  const smallDecoded = decodePngPixels(smallRendered.buffer);
  const centerIdx = (108 * w + 108) * 4;
  assert.equal(smallDecoded.pixels[centerIdx], 240);
  assert.equal(smallDecoded.pixels[centerIdx + 1], 240);
  assert.equal(smallDecoded.pixels[centerIdx + 2], 240);

  let accentPixelCount = 0;
  for (let i = 0; i < decoded.pixels.length; i += 4) {
    if (
      decoded.pixels[i] === 217 &&
      decoded.pixels[i + 1] === 48 &&
      decoded.pixels[i + 2] === 37
    ) {
      accentPixelCount += 1;
    }
  }
  assert.ok(accentPixelCount > 100, `Expected vivid red marker/badge pixels, got ${accentPixelCount}`);

  // Downscaling check (320x240 capped to maxDimension=160 -> 160x120)
  const downscaled = renderIndexPngBuffer(
    srcPng,
    [{ index: 1, shape: 'box', px: { x: 40, y: 60, w: 80, h: 40 } }],
    { maxDimension: 160 },
  );
  assert.equal(downscaled.width, 160);
  assert.equal(downscaled.height, 120);
  assert.equal(downscaled.scale, 0.5);
});
