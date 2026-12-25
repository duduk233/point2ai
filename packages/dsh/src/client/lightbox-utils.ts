import {
  buildLiveImagePreviewMarkdown,
  copyTextToClipboard,
  tr,
  type AnnotatedImageResult,
  type ImageAnnotationDraft,
} from '@point2ai/annotator';

export { buildLiveImagePreviewMarkdown, copyTextToClipboard as copyTextSafe, tr };
export type LiveAnnotationDraftItem = ImageAnnotationDraft;
export const DEFAULT_ANNOTATED_IMAGE_CAPTION = tr(
  '请按图中的文字标注修改对应区域。',
  'Change the marked regions as described by the text in the image.',
);

export interface LightboxImageInfo {
  dialog: HTMLElement;
  img: HTMLImageElement;
  src: string;
  alt: string;
  closeBtn: HTMLButtonElement | null;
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
      ...(it.arrow
        ? { arrow: { from: { ...it.arrow.from }, to: { ...it.arrow.to } } }
        : {}),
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
    ...(it.arrow
      ? { arrow: { from: { ...it.arrow.from }, to: { ...it.arrow.to } } }
      : {}),
    note: it.note,
  }));
}

export function clearImageDraft(key: string): void {
  if (key) imageDraftCache.delete(key);
}

export interface DshSessionInputLike {
  state?: { getSnapshot?: () => { draft?: string } | undefined };
  setDraft(text: string): void;
  addAttachments?: (ids: string[]) => boolean;
  submit?: () => void;
}

export interface DshSessionSummaryLike {
  id?: string;
  retainedBy?: Record<string, number | undefined>;
}

export interface DshSessionListSnapshotLike {
  /** Legacy (< v0.3.0) active session id. */
  current?: string;
  /** v0.3.0+ catalog entries keyed by session id; active main session has retainedBy.mainView > 0. */
  byId?: Record<string, DshSessionSummaryLike | undefined>;
  ids?: readonly string[];
}

export interface DshDeliverContext {
  sessions?: {
    list?: { getSnapshot?: () => DshSessionListSnapshotLike | undefined };
    scope?: (id: string) => unknown;
  };
  conversation?: {
    input?: {
      for?: (actx: unknown) => DshSessionInputLike | undefined;
    };
    createDrafts?: (sessionId: string, files: File[], uploadImages?: boolean) => Array<{ id: string }>;
    releaseDraftAttachment?: (id: string) => void;
  };
  layout?: {
    selectPanel?: (panelId: string | null) => void;
  };
}

/**
 * Resolve the currently selected main-view session id across DSH v0.1/v0.2 (`snapshot.current`)
 * and v0.3+ (`snapshot.byId[*].retainedBy.mainView > 0`).
 */
export function resolveCurrentSessionId(
  snapshot: DshSessionListSnapshotLike | undefined,
): string | undefined {
  if (!snapshot) return undefined;
  if (typeof snapshot.current === 'string' && snapshot.current.length > 0) {
    return snapshot.current;
  }
  if (snapshot.byId && typeof snapshot.byId === 'object') {
    for (const [key, item] of Object.entries(snapshot.byId)) {
      if ((item?.retainedBy?.mainView ?? 0) > 0) {
        return typeof item?.id === 'string' && item.id.length > 0 ? item.id : key;
      }
    }
  }
  return undefined;
}

export type DshDeliverResult =
  | { ok: true }
  | { ok: false; reason: 'no-session' | 'no-input' | 'no-attachments' | 'busy' };

export function appendBatchToDraft(existingDraft: string, markdown: string): string {
  const cleanMd = markdown.trim();
  if (!cleanMd) return existingDraft;
  const trimmedDraft = existingDraft.trimEnd();
  if (!trimmedDraft) return cleanMd;
  return `${trimmedDraft}\n\n${cleanMd}`;
}

/**
 * Write a formatted batch into the active DSH session's composer draft and optionally return to the conversation panel.
 */
export function deliverToDshSession(
  ctx: DshDeliverContext,
  markdown: string,
  sendNow: boolean,
  options?: { returnToConversation?: boolean },
): DshDeliverResult {
  const sessionId = resolveCurrentSessionId(ctx.sessions?.list?.getSnapshot?.());
  if (!sessionId) {
    return { ok: false, reason: 'no-session' };
  }

  const actx = ctx.sessions?.scope?.(sessionId);
  if (!actx) {
    return { ok: false, reason: 'no-session' };
  }

  try {
    const input = ctx.conversation?.input?.for?.(actx);
    if (!input || typeof input.setDraft !== 'function') {
      return { ok: false, reason: 'no-input' };
    }
    const existing = input.state?.getSnapshot?.()?.draft ?? '';
    input.setDraft(appendBatchToDraft(existing, markdown));
    if (options?.returnToConversation) {
      ctx.layout?.selectPanel?.(null);
    }
    if (sendNow && typeof input.submit === 'function') {
      setTimeout(() => input.submit?.(), 0);
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'no-input' };
  }
}

/**
 * Attach an annotated PNG image into the active DSH session's composer via native draft attachments.
 */
export function deliverAnnotatedImageToDshSession(
  ctx: DshDeliverContext,
  annotatedImage: Pick<AnnotatedImageResult, 'blob' | 'fileName'>,
  sendNow: boolean,
  options?: { returnToConversation?: boolean; caption?: string },
): DshDeliverResult {
  const sessionId = resolveCurrentSessionId(ctx.sessions?.list?.getSnapshot?.());
  if (!sessionId) {
    return { ok: false, reason: 'no-session' };
  }

  const actx = ctx.sessions?.scope?.(sessionId);
  if (!actx) {
    return { ok: false, reason: 'no-session' };
  }

  const createDrafts = ctx.conversation?.createDrafts;
  if (typeof createDrafts !== 'function') {
    return { ok: false, reason: 'no-attachments' };
  }

  let draftIds: string[] = [];
  try {
    const input = ctx.conversation?.input?.for?.(actx);
    if (!input || typeof input.addAttachments !== 'function') {
      return { ok: false, reason: 'no-attachments' };
    }

    const file =
      typeof File !== 'undefined'
        ? new File([annotatedImage.blob], annotatedImage.fileName, { type: 'image/png' })
        : (Object.assign(annotatedImage.blob, { name: annotatedImage.fileName }) as unknown as File);

    // Explicitly pass uploadImages=false (v0.3+) so annotated PNG drafts are sent inline
    // and can be submitted immediately without racing a background upload.
    const drafts = createDrafts.call(ctx.conversation, sessionId, [file], false);
    draftIds = drafts.map((d) => d.id).filter((id): id is string => typeof id === 'string' && id.length > 0);
    if (draftIds.length === 0) {
      return { ok: false, reason: 'no-attachments' };
    }

    const added = input.addAttachments(draftIds);
    if (!added) {
      for (const id of draftIds) {
        ctx.conversation?.releaseDraftAttachment?.(id);
      }
      return { ok: false, reason: 'busy' };
    }

    const existing = input.state?.getSnapshot?.()?.draft ?? '';
    const caption = (options?.caption ?? DEFAULT_ANNOTATED_IMAGE_CAPTION).trim();
    if (!existing.trim() && caption && typeof input.setDraft === 'function') {
      input.setDraft(caption);
    }

    if (options?.returnToConversation) {
      ctx.layout?.selectPanel?.(null);
    }
    if (sendNow && typeof input.submit === 'function') {
      setTimeout(() => input.submit?.(), 0);
    }
    return { ok: true };
  } catch {
    for (const id of draftIds) {
      try {
        ctx.conversation?.releaseDraftAttachment?.(id);
      } catch {
        // Ignore cleanup failure
      }
    }
    return { ok: false, reason: 'no-input' };
  }
}

export function isDshImageLightboxNode(node: unknown): node is HTMLElement {
  if (typeof HTMLElement === 'undefined' || !(node instanceof HTMLElement)) {
    return false;
  }
  if (
    node.classList.contains('p2a-dsh-modal-mask') ||
    node.classList.contains('p2a-lb-preview-card') ||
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
