import { rectFromArrow } from './geometry.js';
import type { Locale } from './locale.js';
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

export interface WebDraftBatchInput {
  mode: 'web';
  locale?: Locale;
  context: Omit<WebContext, 'cleanScreenshotPath'>;
  items: ReadonlyArray<SubmitWebItemInput & { id?: string }>;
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
  locale?: Locale;
  context: Omit<ImageContext, 'originalImagePath' | 'indexImagePath'>;
  items: ReadonlyArray<ImageDraftItemInput>;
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
      ...(input.locale ? { locale: input.locale } : {}),
      mode: 'web',
      status: 'open',
      createdAt: now,
      updatedAt: now,
      context: { ...input.context },
      items,
      summary: '',
    };
  }

  const w = Math.max(1, Math.round(input.context.width));
  const h = Math.max(1, Math.round(input.context.height));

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
        },
        createdAt: now,
      };
    });

  return {
    id: '',
    version: 1,
    ...(input.locale ? { locale: input.locale } : {}),
    mode: 'image',
    status: 'open',
    createdAt: now,
    updatedAt: now,
    context: {
      ...input.context,
      width: w,
      height: h,
      originalImagePath: '',
    },
    items,
    summary: '',
  };
}
