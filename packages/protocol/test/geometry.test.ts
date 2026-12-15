import assert from 'node:assert/strict';
import test from 'node:test';
import {
  arrowFromDrag,
  clampBoxToImage,
  clampPointToImage,
  computeContextualCropRect,
  computePopoverPosition,
  describeDisplacement,
  fitImageToViewport,
  imageToScreen,
  isMacPlatform,
  moveArrow,
  moveArrowEndpoint,
  movePoint,
  moveRect,
  rectFromArrow,
  rectFromDrag,
  resizeRect,
  screenToImage,
  zoomAroundPoint,
} from '../src/geometry.js';

const HD = { width: 1920, height: 1080 };

test('screenToImage and imageToScreen round-trip accurately with pan and scale', () => {
  const transform = { panX: 120, panY: -40, scale: 0.5 };
  const imgPt = screenToImage({ x: 320, y: 160 }, transform);
  assert.deepEqual(imgPt, { x: 400, y: 400 });

  const back = imageToScreen(imgPt, transform);
  assert.deepEqual(back, { x: 320, y: 160 });
});

test('clampPointToImage keeps point strictly inside [0, width-1] x [0, height-1]', () => {
  assert.deepEqual(clampPointToImage({ x: -12.4, y: 1200 }, HD), { x: 0, y: 1079 });
  assert.deepEqual(clampPointToImage({ x: 1920, y: -1 }, HD), { x: 1919, y: 0 });
  assert.deepEqual(clampPointToImage({ x: 100.6, y: 200.2 }, HD), { x: 101, y: 200 });
});

test('clampBoxToImage enforces bounds and minimum size', () => {
  assert.deepEqual(
    clampBoxToImage({ x: -20, y: 1070, w: 50, h: 40 }, HD, 4),
    { x: 0, y: 1070, w: 50, h: 10 },
  );
  assert.deepEqual(
    clampBoxToImage({ x: 1919, y: 1079, w: 1, h: 1 }, HD, 4),
    { x: 1916, y: 1076, w: 4, h: 4 },
  );
});

test('rectFromDrag supports reverse drag, clamps to bounds, and rejects < 4px', () => {
  assert.equal(rectFromDrag({ x: 100, y: 100 }, { x: 103, y: 120 }, HD, 4), null);
  assert.equal(rectFromDrag({ x: 100, y: 100 }, { x: 120, y: 102 }, HD, 4), null);

  assert.deepEqual(rectFromDrag({ x: 200, y: 300 }, { x: -50, y: 100 }, HD, 4), {
    x: 0,
    y: 100,
    w: 200,
    h: 200,
  });

  assert.deepEqual(rectFromDrag({ x: 1850, y: 1000 }, { x: 2100, y: 1200 }, HD, 4), {
    x: 1850,
    y: 1000,
    w: 70,
    h: 80,
  });
});

test('moveRect preserves dimensions and clamps inside image bounds', () => {
  const box = { x: 100, y: 100, w: 120, h: 80 };
  assert.deepEqual(moveRect(box, -150, -200, HD), { x: 0, y: 0, w: 120, h: 80 });
  assert.deepEqual(moveRect(box, 2000, 2000, HD), { x: 1800, y: 1000, w: 120, h: 80 });
  assert.deepEqual(moveRect(box, 25, -10, HD), { x: 125, y: 90, w: 120, h: 80 });
});

test('movePoint clamps inside image bounds', () => {
  assert.deepEqual(movePoint({ x: 10, y: 10 }, -25, 50, HD), { x: 0, y: 60 });
  assert.deepEqual(movePoint({ x: 1900, y: 1070 }, 50, 50, HD), { x: 1919, y: 1079 });
});

test('resizeRect handles all 4 corners with strict bounds and minSize without anchor drift', () => {
  const box = { x: 100, y: 200, w: 200, h: 100 }; // right=300, bottom=300

  // NW resize clamped to top-left [0, 0] and minimum size against right/bottom
  assert.deepEqual(resizeRect(box, 'nw', -150, -250, HD, 4), {
    x: 0,
    y: 0,
    w: 300,
    h: 300,
  });
  assert.deepEqual(resizeRect(box, 'nw', 250, 150, HD, 4), {
    x: 296,
    y: 296,
    w: 4,
    h: 4,
  });

  // NE resize keeps left=100, bottom=300
  assert.deepEqual(resizeRect(box, 'ne', 1800, -50, HD, 4), {
    x: 100,
    y: 150,
    w: 1820,
    h: 150,
  });

  // SW resize keeps right=300, top=200
  assert.deepEqual(resizeRect(box, 'sw', -40, 1000, HD, 4), {
    x: 60,
    y: 200,
    w: 240,
    h: 880,
  });

  // SE resize keeps left=100, top=200
  assert.deepEqual(resizeRect(box, 'se', -500, -500, HD, 4), {
    x: 100,
    y: 200,
    w: 4,
    h: 4,
  });
});

test('fitImageToViewport centers image and caps scale at 1 for small images', () => {
  const largeFit = fitImageToViewport(HD, { width: 1024, height: 604 }, 32);
  // availW = 960, availH = 540 -> scale = 0.5
  assert.equal(largeFit.scale, 0.5);
  assert.equal(largeFit.panX, (1024 - 1920 * 0.5) / 2);
  assert.equal(largeFit.panY, (604 - 1080 * 0.5) / 2);

  const smallFit = fitImageToViewport({ width: 200, height: 100 }, { width: 1000, height: 800 }, 32);
  assert.equal(smallFit.scale, 1);
  assert.equal(smallFit.panX, 400);
  assert.equal(smallFit.panY, 350);
});

test('zoomAroundPoint keeps anchor image point stationary on screen', () => {
  const initial = { panX: 100, panY: 50, scale: 1 };
  const anchorScreen = { x: 300, y: 250 }; // corresponds to image (200, 200)
  const beforeImg = screenToImage(anchorScreen, initial);
  const zoomed = zoomAroundPoint(initial, 2, anchorScreen);
  const afterScreen = imageToScreen(beforeImg, zoomed);
  assert.equal(zoomed.scale, 2);
  assert.deepEqual(afterScreen, anchorScreen);
});

test('computePopoverPosition respects rightObstruction when narrow overlay rail is open', () => {
  const pos = computePopoverPosition({
    anchorRect: { left: 380, top: 180, width: 120, height: 80 },
    popoverSize: { width: 300, height: 180 },
    viewportSize: { width: 820, height: 745 },
    rightObstruction: 280,
  });
  // Available right boundary is 820 - 12 - 280 = 528.
  // Placing right (380 + 120 + 14 = 514, +300 = 814) exceeds 528, so it flips left:
  // 380 - 300 - 14 = 66, well clear of the 280px overlay rail.
  assert.equal(pos.x, 66);
  assert.equal(pos.y, 180);

  // Even if anchor is near left edge and flips below, left is clamped below 528 - 300 = 228
  const clampedPos = computePopoverPosition({
    anchorRect: { left: 260, top: 180, width: 180, height: 80 },
    popoverSize: { width: 300, height: 180 },
    viewportSize: { width: 820, height: 745 },
    rightObstruction: 280,
  });
  assert.ok(clampedPos.x + 300 <= 820 - 12 - 280);
});

test('isMacPlatform detects macOS vs Windows/Linux accurately', () => {
  assert.equal(isMacPlatform('MacIntel', ''), true);
  assert.equal(isMacPlatform('macOS', ''), true);
  assert.equal(isMacPlatform('Win32', 'Mozilla/5.0 (Windows NT 10.0)'), false);
  assert.equal(isMacPlatform('Linux x86_64', 'Mozilla/5.0 (X11; Linux x86_64)'), false);
});

test('computeContextualCropRect and arrow helpers preserve bounds and displacement invariants', () => {
  const box = { x: 200, y: 100, w: 120, h: 40 };
  const boxCrop = computeContextualCropRect({ shape: 'box', px: box }, HD);
  assert.ok(boxCrop.x < box.x && boxCrop.y < box.y);
  assert.ok(boxCrop.x + boxCrop.w > box.x + box.w && boxCrop.y + boxCrop.h > box.y + box.h);

  const ptCrop = computeContextualCropRect({ shape: 'point', px: { x: 10, y: 10, w: 0, h: 0 } }, HD);
  assert.equal(ptCrop.x, 0);
  assert.equal(ptCrop.y, 0);
  assert.ok(ptCrop.w > 10 && ptCrop.h > 10);

  assert.equal(arrowFromDrag({ x: 10, y: 10 }, { x: 13, y: 14 }, HD, 8), null);
  const arr = arrowFromDrag({ x: 500, y: 400 }, { x: 260, y: 280 }, HD, 8)!;
  assert.equal(describeDisplacement(arr.from, arr.to), '向左 240 px、向上 120 px');

  const arrowCrop = computeContextualCropRect({ shape: 'arrow', px: rectFromArrow(arr), arrow: arr }, HD);
  assert.ok(arrowCrop.x < 260 && arrowCrop.x + arrowCrop.w > 500);

  const clampedMove = moveArrow(arr, -400, -400, HD);
  assert.equal(clampedMove.to.x - clampedMove.from.x, -240);
  assert.equal(clampedMove.to.y - clampedMove.from.y, -120);

  const adjusted = moveArrowEndpoint(arr, 'to', { x: 600, y: 400 }, HD);
  assert.deepEqual(adjusted, { from: { x: 500, y: 400 }, to: { x: 600, y: 400 } });
});
