export interface LightboxImageInfo {
  dialog: HTMLElement;
  img: HTMLImageElement;
  src: string;
  alt: string;
  closeBtn: HTMLButtonElement | null;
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
  const buttons = node.querySelectorAll('button');
  return buttons.length >= 1;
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
