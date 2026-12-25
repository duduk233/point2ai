import type { RectPx } from '@point2ai/protocol';
import {
  getComposedParent,
  getFrameDocument,
  pickElementAt,
  toFramePoint,
  walkComposedTree,
} from './dom-tree.js';

export interface RegionCandidateNode {
  id: number;
  parentId: number | null;
  tagName: string;
  rect: RectPx;
  semanticScore: number;
}

const SKIP_TAGS = new Set([
  'html',
  'head',
  'body',
  'script',
  'style',
  'noscript',
  'meta',
  'link',
  'title',
  'br',
  'wbr',
]);

const SVG_SHAPE_TAGS = new Set([
  'path',
  'circle',
  'rect',
  'line',
  'polygon',
  'polyline',
  'ellipse',
  'g',
  'defs',
  'use',
  'symbol',
  'clippath',
  'mask',
  'stop',
  'lineargradient',
  'radialgradient',
]);

const SEMANTIC_INTERACTIVE_TAGS = new Set([
  'button',
  'a',
  'input',
  'select',
  'textarea',
  'label',
  'summary',
  'details',
  'dialog',
  'video',
  'audio',
  'canvas',
  'img',
  'svg',
]);

const SEMANTIC_STRUCTURAL_TAGS = new Set([
  'nav',
  'header',
  'footer',
  'aside',
  'article',
  'section',
  'form',
  'table',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'card',
]);

export function normalizeDragRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): RectPx {
  const x = Math.round(Math.min(startX, endX));
  const y = Math.round(Math.min(startY, endY));
  const w = Math.max(1, Math.round(Math.abs(endX - startX)));
  const h = Math.max(1, Math.round(Math.abs(endY - startY)));
  return { x, y, w, h };
}

export function computeUnionRect(rects: ReadonlyArray<RectPx>): RectPx | undefined {
  if (rects.length === 0) return undefined;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const r of rects) {
    if (r.w <= 0 && r.h <= 0) continue;
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }

  if (!Number.isFinite(minX)) return undefined;
  return {
    x: Math.round(minX),
    y: Math.round(minY),
    w: Math.max(1, Math.round(maxX - minX)),
    h: Math.max(1, Math.round(maxY - minY)),
  };
}

function intersectionArea(a: RectPx, b: RectPx): number {
  const xOverlap = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  if (xOverlap <= 0) return 0;
  const yOverlap = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return xOverlap * yOverlap;
}

function isDescendant(
  candidateId: number,
  ancestorId: number,
  parentById: ReadonlyMap<number, number | null>,
): boolean {
  let current = parentById.get(candidateId) ?? null;
  let guard = 0;
  while (current !== null && guard < 100) {
    if (current === ancestorId) return true;
    current = parentById.get(current) ?? null;
    guard += 1;
  }
  return false;
}

export function selectRegionCandidates(
  selectionRect: RectPx,
  nodes: readonly RegionCandidateNode[],
  viewport: { width: number; height: number },
  maxRefs = 32,
): number[] {
  const selArea = Math.max(1, selectionRect.w * selectionRect.h);
  const viewportArea = Math.max(1, viewport.width * viewport.height);
  const parentById = new Map<number, number | null>();
  for (const n of nodes) {
    parentById.set(n.id, n.parentId);
  }

  interface ScoredCandidate {
    node: RegionCandidateNode;
    elArea: number;
    interArea: number;
    elCoverage: number;
    selCoverage: number;
    iou: number;
  }

  const scored: ScoredCandidate[] = [];
  for (const node of nodes) {
    const elArea = node.rect.w * node.rect.h;
    if (elArea <= 0) continue;
    if (elArea >= viewportArea * 0.85) continue;

    const interArea = intersectionArea(selectionRect, node.rect);
    if (interArea <= 0) continue;

    const elCoverage = interArea / elArea;
    const selCoverage = interArea / selArea;
    const unionArea = Math.max(1, elArea + selArea - interArea);
    const iou = interArea / unionArea;

    scored.push({ node, elArea, interArea, elCoverage, selCoverage, iou });
  }

  if (scored.length === 0) return [];

  // Multi-component matches within the dragged region
  const matched = scored.filter((c) => {
    const fitsReasonably =
      c.node.rect.w <= selectionRect.w * 1.45 + 16 &&
      c.node.rect.h <= selectionRect.h * 1.45 + 16;
    if (!fitsReasonably) return false;
    if (c.elCoverage >= 0.55) return true;
    return c.node.semanticScore >= 2 && c.elCoverage >= 0.35 && c.interArea >= 64;
  });

  // Check for tight single-component match when there aren't multiple distinct semantic sub-items
  const tightMatches = scored
    .filter((c) => c.iou >= 0.65 || (c.elCoverage >= 0.85 && c.selCoverage >= 0.65))
    .sort((a, b) => {
      if (Math.abs(b.iou - a.iou) > 0.08) return b.iou - a.iou;
      if (b.node.semanticScore !== a.node.semanticScore) {
        return b.node.semanticScore - a.node.semanticScore;
      }
      return b.node.id - a.node.id;
    });

  const isSemanticLeaf = (node: RegionCandidateNode): boolean =>
    SEMANTIC_INTERACTIVE_TAGS.has(node.tagName) || node.semanticScore >= 3;

  const bestTight = tightMatches[0];
  if (bestTight) {
    const matchedSemanticChildren = matched.filter(
      (c) =>
        c.node.id !== bestTight.node.id &&
        c.node.semanticScore >= 2 &&
        isDescendant(c.node.id, bestTight.node.id, parentById),
    );
    const hasGenericWrapperOverChildren =
      !SEMANTIC_INTERACTIVE_TAGS.has(bestTight.node.tagName) &&
      matchedSemanticChildren.filter(
        (c) =>
          c.elArea / bestTight.elArea < 0.78 &&
          (bestTight.node.semanticScore < 3 || isSemanticLeaf(c.node)),
      ).length >= 2;
    const wrapsSingleSemanticComponent =
      bestTight.node.semanticScore === 0 &&
      matchedSemanticChildren.some((c) => c.elArea / bestTight.elArea >= 0.6);
    if (!hasGenericWrapperOverChildren && !wrapsSingleSemanticComponent) {
      return [bestTight.node.id];
    }
  }

  const pool = matched.length > 0 ? matched : tightMatches;
  if (pool.length === 0) return [];

  // Deduplicate ancestor/descendant pairs cleanly
  const dropIds = new Set<number>();
  for (let i = 0; i < pool.length; i += 1) {
    const a = pool[i]!;
    if (dropIds.has(a.node.id)) continue;

    for (let j = 0; j < pool.length; j += 1) {
      if (i === j) continue;
      const d = pool[j]!;
      if (dropIds.has(d.node.id)) continue;
      if (!isDescendant(d.node.id, a.node.id, parentById)) continue;

      const similarBounds = d.elArea / a.elArea >= 0.85;
      const unwrapsPlainWrapper =
        a.node.semanticScore === 0 &&
        d.node.semanticScore >= 2 &&
        d.elArea / a.elArea >= 0.6;
      if (similarBounds || unwrapsPlainWrapper) {
        // Keep whichever has higher semantic meaning (or inner if tied)
        if (d.node.semanticScore >= a.node.semanticScore) {
          dropIds.add(a.node.id);
        } else {
          dropIds.add(d.node.id);
        }
        continue;
      }

      // If non-interactive container encloses 2+ matched semantic controls, surface the controls
      const siblingChildren = pool.filter(
        (c) =>
          c.node.id !== a.node.id &&
          !dropIds.has(c.node.id) &&
          isDescendant(c.node.id, a.node.id, parentById),
      );
      const semanticSiblingCount = siblingChildren.filter((c) => isSemanticLeaf(c.node)).length;
      if (
        !SEMANTIC_INTERACTIVE_TAGS.has(a.node.tagName) &&
        ((a.node.semanticScore < 3 && siblingChildren.length >= 2) || semanticSiblingCount >= 2)
      ) {
        dropIds.add(a.node.id);
      } else {
        dropIds.add(d.node.id);
      }
    }
  }

  return pool
    .filter((c) => !dropIds.has(c.node.id))
    .sort((a, b) => {
      const rowDiff = Math.round(a.node.rect.y / 12) - Math.round(b.node.rect.y / 12);
      if (rowDiff !== 0) return rowDiff;
      return a.node.rect.x - b.node.rect.x;
    })
    .slice(0, Math.max(1, maxRefs))
    .map((c) => c.node.id);
}

function computeElementSemanticScore(el: Element): number {
  const tag = el.tagName.toLowerCase();
  let score = 0;
  if (SEMANTIC_INTERACTIVE_TAGS.has(tag)) score += 3;
  else if (SEMANTIC_STRUCTURAL_TAGS.has(tag)) score += 1;

  if (el.id && !/\s/.test(el.id)) score += 2;
  if (el.hasAttribute('data-testid') || el.hasAttribute('data-test') || el.hasAttribute('data-cy')) {
    score += 2;
  }
  if (el.hasAttribute('role') || el.hasAttribute('aria-label') || el.hasAttribute('name')) {
    score += 1;
  }
  return score;
}

/** A drag that stays inside one same-origin iframe is about that frame's content. */
function findEnclosingFrame(
  doc: Document,
  sel: RectPx,
): { doc: Document; rect: RectPx } | null {
  for (const frame of Array.from(doc.querySelectorAll('iframe, frame'))) {
    const r = frame.getBoundingClientRect();
    const slack = 8;
    if (
      sel.x < r.left - slack ||
      sel.y < r.top - slack ||
      sel.x + sel.w > r.right + slack ||
      sel.y + sel.h > r.bottom + slack
    ) {
      continue;
    }
    const inner = getFrameDocument(frame);
    if (!inner) continue;
    const start = toFramePoint(frame, sel.x, sel.y);
    const end = toFramePoint(frame, sel.x + sel.w, sel.y + sel.h);
    return { doc: inner, rect: normalizeDragRect(start.x, start.y, end.x, end.y) };
  }
  return null;
}

export function findElementsInRegion(
  doc: Document,
  selectionRect: RectPx,
  maxRefs = 32,
): Element[] {
  const frame = findEnclosingFrame(doc, selectionRect);
  if (frame) return findElementsInRegion(frame.doc, frame.rect, maxRefs);

  const root = doc.body || doc.documentElement;
  if (!root) return [];

  const nodes: RegionCandidateNode[] = [];
  const elementById = new Map<number, Element>();
  const idByElement = new Map<Element, number>();
  let nextId = 1;

  for (const el of walkComposedTree(root)) {
    const tag = el.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag) || SVG_SHAPE_TAGS.has(tag)) continue;

    // Geometry first: it rules out most of a long page before the costlier style lookup.
    const box = el.getBoundingClientRect();
    if (box.width < 4 || box.height < 4) continue;
    const rect: RectPx = {
      x: Math.round(box.left),
      y: Math.round(box.top),
      w: Math.round(box.width),
      h: Math.round(box.height),
    };
    if (intersectionArea(selectionRect, rect) <= 0) continue;

    const style = doc.defaultView?.getComputedStyle(el);
    if (
      style &&
      (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')
    ) {
      continue;
    }

    const id = nextId++;
    idByElement.set(el, id);
    elementById.set(id, el);

    let parentId: number | null = null;
    for (let parent = getComposedParent(el); parent; parent = getComposedParent(parent)) {
      const pid = idByElement.get(parent);
      if (pid !== undefined) {
        parentId = pid;
        break;
      }
    }
    nodes.push({ id, parentId, tagName: tag, rect, semanticScore: computeElementSemanticScore(el) });
  }

  const chosenIds = selectRegionCandidates(
    selectionRect,
    nodes,
    {
      width: doc.defaultView?.innerWidth || 1280,
      height: doc.defaultView?.innerHeight || 800,
    },
    maxRefs,
  );

  const resolved = chosenIds
    .map((id) => elementById.get(id))
    .filter((el): el is Element => Boolean(el));

  if (resolved.length > 0) {
    return resolved;
  }

  // Fallback to center element hit if dragged area didn't cleanly contain any child
  const fallback = pickElementAt(
    doc,
    selectionRect.x + selectionRect.w / 2,
    selectionRect.y + selectionRect.h / 2,
  );
  return fallback ? [fallback] : [];
}
