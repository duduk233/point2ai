import {
  formatBatchMarkdown,
  normalizeRect,
  type AnnotationBatch,
  type RectPx,
} from '@point2ai/protocol';

export interface LightboxImageInfo {
  dialog: HTMLElement;
  img: HTMLImageElement;
  src: string;
  alt: string;
  closeBtn: HTMLButtonElement | null;
}

export interface LiveAnnotationDraftItem {
  id: string;
  shape: 'box' | 'point';
  px: RectPx;
  note: string;
}

const imageDraftCache = new Map<string, LiveAnnotationDraftItem[]>();

export function saveImageDraft(key: string, items: readonly LiveAnnotationDraftItem[]): void {
  if (!key) return;
  if (items.length === 0) {
    imageDraftCache.delete(key);
    return;
  }
  imageDraftCache.set(
    key,
    items.map((it) => ({
      id: it.id,
      shape: it.shape,
      px: { ...it.px },
      note: it.note,
    })),
  );
}

export function getImageDraft(key: string): LiveAnnotationDraftItem[] {
  const saved = imageDraftCache.get(key);
  if (!saved) return [];
  return saved.map((it) => ({
    id: it.id,
    shape: it.shape,
    px: { ...it.px },
    note: it.note,
  }));
}

export function clearImageDraft(key: string): void {
  if (key) imageDraftCache.delete(key);
}

/**
 * Copy text to clipboard with textarea execCommand fallback for Electron / non-HTTPS localhost contexts.
 */
export async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function buildLiveImagePreviewMarkdown(
  meta: {
    sourceLabel?: string;
    width: number;
    height: number;
    originalImagePath?: string;
    batchId?: string;
  },
  items: readonly LiveAnnotationDraftItem[],
): string {
  const w = Math.max(1, Math.round(meta.width));
  const h = Math.max(1, Math.round(meta.height));
  const now = new Date().toISOString();
  const validItems = items.filter((it) => it.note.trim().length > 0);
  if (validItems.length === 0) {
    return '';
  }

  const batch: AnnotationBatch = {
    id: meta.batchId || '待提交预览',
    version: 1,
    mode: 'image',
    status: 'open',
    createdAt: now,
    updatedAt: now,
    context: {
      source: 'file',
      sourceLabel: meta.sourceLabel || 'image.png',
      width: w,
      height: h,
      originalImagePath:
        meta.originalImagePath || '（提交后自动保存无涂鸦原图 ~/.point2ai/assets/.../original.png）',
    },
    items: validItems.map((it, idx) => ({
      id: it.id,
      index: idx + 1,
      note: it.note.trim(),
      target: {
        kind: 'image',
        shape: it.shape,
        px: it.px,
        norm: normalizeRect(it.px, w, h),
        cropPath:
          it.shape === 'box'
            ? `（提交后自动生成无字局部切片 crops/item-${idx + 1}.png）`
            : undefined,
      },
      createdAt: now,
    })),
    summary: `${validItems.length} annotation(s)`,
  };

  return formatBatchMarkdown(batch);
}

export function appendBatchToDraft(existingDraft: string, markdown: string): string {
  const cleanMd = markdown.trim();
  if (!cleanMd) return existingDraft;
  const trimmedDraft = existingDraft.trimEnd();
  if (!trimmedDraft) return cleanMd;
  return `${trimmedDraft}\n\n${cleanMd}`;
}

export function isDshImageLightboxNode(node: unknown): node is HTMLElement {
  if (typeof HTMLElement === 'undefined' || !(node instanceof HTMLElement)) {
    return false;
  }
  if (
    node.classList.contains('p2a-dsh-modal-mask') ||
    node.hasAttribute('data-p2a-lightbox-root') ||
    node.hasAttribute('data-p2a-lightbox-trigger')
  ) {
    return false;
  }
  if (node.getAttribute('role') !== 'dialog' || node.getAttribute('aria-modal') !== 'true') {
    return false;
  }
  const img = node.querySelector('img');
  if (!img || !img.getAttribute('src')) {
    return false;
  }
  const maxDim = Math.max(
    img.naturalWidth || 0,
    img.clientWidth || 0,
    img.naturalHeight || 0,
    img.clientHeight || 0,
  );
  if (maxDim > 0 && maxDim < 48) {
    return false;
  }
  const buttons = node.querySelectorAll('button');
  return buttons.length >= 1;
}

/**
 * Locate an active DSH image lightbox anywhere inside nested portal roots.
 */
export function findDshImageLightbox(root: ParentNode): HTMLElement | null {
  const dialogs = root.querySelectorAll('[role="dialog"][aria-modal="true"]');
  for (const dialog of Array.from(dialogs)) {
    if (isDshImageLightboxNode(dialog)) {
      return dialog;
    }
  }
  return null;
}

export function extractLightboxImageInfo(dialog: HTMLElement): LightboxImageInfo | null {
  const img = dialog.querySelector('img');
  if (!img) return null;
  const src = img.currentSrc || img.getAttribute('src') || '';
  if (!src) return null;
  const closeBtn = dialog.querySelector('button');
  return {
    dialog,
    img,
    src,
    alt: img.getAttribute('alt') || 'image.png',
    closeBtn: closeBtn instanceof HTMLButtonElement ? closeBtn : null,
  };
}
