import { rectFromArrow } from './geometry.js';
import type {
  AnnotationBatch,
  ArrowPx,
  ImageAnnotationBatch,
  ImageContext,
  ImageShape,
  RectPx,
  SubmitWebItemInput,
  WebAnnotationBatch,
  WebContext,
} from './types.js';
import { normalizeRect } from './validation.js';

/** Sentinel stored in draft batches for assets that will be generated on submit. */
export const PENDING_ASSET_PATH = '__point2ai_pending__';

export interface WebDraftBatchInput {
  mode: 'web';
  context: Omit<WebContext, 'cleanScreenshotPath'>;
  items: ReadonlyArray<SubmitWebItemInput & { id?: string }>;
  attachScreenshot?: boolean;
}

export interface ImageDraftItemInput {
  id?: string;
  note: string;
  shape: ImageShape;
  px: RectPx;
  arrow?: ArrowPx;
}

export interface ImageDraftBatchInput {
  mode: 'image';
  context: Omit<ImageContext, 'originalImagePath' | 'indexImagePath'>;
  items: ReadonlyArray<ImageDraftItemInput>;
  expectAssets?: boolean;
}

export type DraftBatchInput = WebDraftBatchInput | ImageDraftBatchInput;

export function toDraftBatch(input: WebDraftBatchInput): WebAnnotationBatch;
export function toDraftBatch(input: ImageDraftBatchInput): ImageAnnotationBatch;
export function toDraftBatch(input: DraftBatchInput): AnnotationBatch;
export function toDraftBatch(input: DraftBatchInput): AnnotationBatch {
  const now = new Date().toISOString();

  if (input.mode === 'web') {
    const items = input.items.map((it, idx) => ({
      id: it.id || `item_${idx + 1}`,
      index: idx + 1,
      note: it.note.trim(),
      target: it.target,
      createdAt: now,
    }));

    return {
      id: '',
      version: 1,
      mode: 'web',
      status: 'open',
      createdAt: now,
      updatedAt: now,
      context: {
        ...input.context,
        ...(input.attachScreenshot ? { cleanScreenshotPath: PENDING_ASSET_PATH } : {}),
      },
      items,
      summary: '',
    };
  }

  const w = Math.max(1, Math.round(input.context.width));
  const h = Math.max(1, Math.round(input.context.height));
  const expectAssets = input.expectAssets ?? true;

  const items = input.items
    .filter((it) => it.shape === 'arrow' || it.note.trim().length > 0)
    .map((it, idx) => {
      const px = it.shape === 'arrow' && it.arrow ? rectFromArrow(it.arrow) : it.px;
      return {
        id: it.id || `item_${idx + 1}`,
        index: idx + 1,
        note: it.note.trim(),
        target: {
          kind: 'image' as const,
          shape: it.shape,
          px,
          norm: normalizeRect(px, w, h),
          ...(it.shape === 'arrow' && it.arrow
            ? {
                arrow: {
                  from: { x: Math.round(it.arrow.from.x), y: Math.round(it.arrow.from.y) },
                  to: { x: Math.round(it.arrow.to.x), y: Math.round(it.arrow.to.y) },
                },
              }
            : {}),
          ...(expectAssets ? { cropPath: PENDING_ASSET_PATH } : {}),
        },
        createdAt: now,
      };
    });

  return {
    id: '',
    version: 1,
    mode: 'image',
    status: 'open',
    createdAt: now,
    updatedAt: now,
    context: {
      ...input.context,
      width: w,
      height: h,
      originalImagePath: expectAssets ? PENDING_ASSET_PATH : '',
      ...(expectAssets ? { indexImagePath: PENDING_ASSET_PATH } : {}),
    },
    items,
    summary: '',
  };
}
