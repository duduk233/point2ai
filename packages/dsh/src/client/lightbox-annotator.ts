import {
  mountImageAnnotator,
  type AnnotatedImageResult,
  type ImageAnnotatorHandle,
  type ImageAnnotatorSubmitContext,
} from '@point2ai/annotator';
import {
  clearImageDraft,
  copyTextSafe,
  extractLightboxImageInfo,
  findDshImageLightbox,
  getImageDraft,
  saveImageDraft,
  tr,
  type LiveAnnotationDraftItem,
} from './lightbox-utils';

export interface LightboxComposerBridge {
  deliverText: (markdown: string, sendNow: boolean) => boolean;
  deliverAnnotatedImage: (image: AnnotatedImageResult, sendNow: boolean) => boolean;
  onBatchSubmitted?: () => void;
}

export interface OpenImageAnnotatorOptions {
  src: string;
  alt: string;
  draftKey?: string;
  initialItems?: LiveAnnotationDraftItem[];
  bridge: LightboxComposerBridge;
  onSubmitted?: (markdown: string, sendNow: boolean) => void;
  onClosed?: () => void;
}

const API_BASE = '/point2ai/api';

function openAnnotatorSession(
  options: OpenImageAnnotatorOptions,
  initialTool: 'box' | 'arrow' | 'point' = 'box',
  naturalSizeHint?: { width: number; height: number },
): ImageAnnotatorHandle {
  const initialItems =
    options.initialItems && options.initialItems.length > 0
      ? options.initialItems
      : options.draftKey
        ? getImageDraft(options.draftKey)
        : undefined;

  const submitToDsh = async (
    payload: Parameters<Parameters<typeof mountImageAnnotator>[0]['actions'][number]['onSubmit']>[0],
    context: ImageAnnotatorSubmitContext,
    sendNow: boolean,
  ): Promise<{ close?: boolean; message?: string }> => {
    const res = await fetch(`${API_BASE}/batches`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { ok?: boolean; markdown?: string; error?: string };
    if (!res.ok || !data.ok || !data.markdown) {
      throw new Error(data.error || tr(`提交失败 (HTTP ${res.status})`, `Submit failed (HTTP ${res.status})`));
    }

    if (options.draftKey) {
      clearImageDraft(options.draftKey);
    }

    if (context.deliveryMode === 'annotated-image' && context.annotatedImage) {
      const delivered = options.bridge.deliverAnnotatedImage(context.annotatedImage, sendNow);
      options.bridge.onBatchSubmitted?.();
      options.onSubmitted?.(data.markdown, sendNow);
      return delivered
        ? { close: true }
        : { message: tr('当前未打开会话，请打开会话后重试或切换为「文本提示词」', 'No session is open. Open one and retry, or switch to Text prompt') };
    }

    const delivered = options.bridge.deliverText(data.markdown, sendNow);
    options.bridge.onBatchSubmitted?.();
    options.onSubmitted?.(data.markdown, sendNow);

    if (delivered) {
      return { close: true };
    }
    await copyTextSafe(data.markdown);
    return { message: tr('已保存批注并写入剪贴板，可直接粘贴到会话输入框', 'Saved and copied. Paste it into the session input') };
  };

  let handle: ImageAnnotatorHandle | null = null;
  handle = mountImageAnnotator({
    src: options.src,
    alt: options.alt,
    source: 'file',
    initialTool,
    initialItems,
    naturalSizeHint,
    enableDeliveryModeSwitch: true,
    initialDeliveryMode: 'annotated-image',
    leftAction: {
      label: tr('← 返回', '← Back'),
      onClick: () => handle?.destroy(),
    },
    onDraftChange: options.draftKey
      ? (items) => saveImageDraft(options.draftKey!, items)
      : undefined,
    onClosed: options.onClosed,
    actions: [
      {
        id: 'fill',
        label: tr('填入输入框', 'Insert into input'),
        previewLabel: tr('填入输入框', 'Insert into input'),
        variant: 'primary',
        isPrimarySubmit: true,
        showItemCount: true,
        onSubmit: (payload, _md, context) => submitToDsh(payload, context, false),
      },
      {
        id: 'send',
        label: tr('发送', 'Send'),
        previewLabel: tr('填入并发送', 'Insert and send'),
        variant: 'tonal',
        onSubmit: (payload, _md, context) => submitToDsh(payload, context, true),
      },
    ],
  });

  return handle;
}

export function openImageAnnotatorModal(options: OpenImageAnnotatorOptions): () => void {
  const handle = openAnnotatorSession(options);
  return () => handle.destroy();
}

export function installLightboxEnhancer(bridge: LightboxComposerBridge): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }

  let activeLightbox: HTMLElement | null = null;
  let triggerDock: HTMLDivElement | null = null;
  let triggerBtn: HTMLButtonElement | null = null;
  let activeSession: ImageAnnotatorHandle | null = null;

  const removeTrigger = () => {
    if (triggerDock) {
      triggerDock.remove();
      triggerDock = null;
      triggerBtn = null;
    }
  };

  const updateTriggerLabel = (src: string) => {
    if (!triggerBtn) return;
    const draftCount = getImageDraft(src).length;
    const labelSpan = triggerBtn.querySelector('.p2a-lb-trigger-label');
    if (labelSpan) {
      labelSpan.textContent = draftCount > 0 ? tr(`继续批注 (${draftCount})`, `Continue (${draftCount})`) : tr('框选批注', 'Annotate');
    }
  };

  const launchAnnotator = (match: HTMLElement, tool: 'box' | 'arrow' | 'point' = 'box') => {
    const latestInfo = extractLightboxImageInfo(match);
    if (!latestInfo || activeSession) return;
    if (triggerDock) triggerDock.hidden = true;
    activeSession = openAnnotatorSession(
      {
        src: latestInfo.src,
        alt: latestInfo.alt,
        draftKey: latestInfo.src,
        bridge,
        onSubmitted: () => {
          latestInfo.closeBtn?.click();
        },
        onClosed: () => {
          activeSession = null;
          if (triggerDock && activeLightbox && document.body.contains(activeLightbox)) {
            updateTriggerLabel(latestInfo.src);
            triggerDock.hidden = false;
          }
        },
      },
      tool,
      {
        width: latestInfo.img.naturalWidth || latestInfo.img.width || 800,
        height: latestInfo.img.naturalHeight || latestInfo.img.height || 600,
      },
    );
  };

  const onAnnotatorKeyGuard = (e: KeyboardEvent) => {
    if (!activeSession) return;
    if (e.key === 'Escape') {
      // DSH v0.3+ ImageLightbox listens on window in capture phase and ignores
      // Escape when defaultPrevented is already set; marking it here prevents the
      // underlying lightbox from closing before ImageAnnotatorSession handles it.
      e.preventDefault();
    } else if (e.key === 'Tab') {
      // Stop DSH ImageLightbox's capture-phase Tab focus trap from pulling focus
      // back to the hidden lightbox close button while keeping native Tab focus.
      e.stopImmediatePropagation();
    }
  };

  const onLightboxShortcut = (e: KeyboardEvent) => {
    if (!activeLightbox || activeSession || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target;
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) return;
    const lower = e.key.toLowerCase();
    if (lower === 'b') {
      e.preventDefault();
      e.stopPropagation();
      launchAnnotator(activeLightbox, 'box');
    } else if (lower === 'a') {
      e.preventDefault();
      e.stopPropagation();
      launchAnnotator(activeLightbox, 'arrow');
    } else if (lower === 'p') {
      e.preventDefault();
      e.stopPropagation();
      launchAnnotator(activeLightbox, 'point');
    }
  };

  const syncWithDom = () => {
    if (activeLightbox && !document.body.contains(activeLightbox)) {
      activeLightbox = null;
      removeTrigger();
      activeSession?.destroy();
      activeSession = null;
    }

    if (activeLightbox) return;

    const match = findDshImageLightbox(document);
    if (!match) return;

    const info = extractLightboxImageInfo(match);
    if (!info) return;

    activeLightbox = match;
    const dock = document.createElement('div');
    dock.className = 'p2a-lb-trigger-dock p2a-dsh-theme';
    dock.setAttribute('data-p2a-lightbox-trigger', '1');

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'p2a-lb-trigger';
    pill.title = tr('在原图上框选并填写文字指令（原图保持干净，坐标与文字直填输入框）', 'Mark areas on the image and describe the changes. The original stays untouched');

    const draftCount = getImageDraft(info.src).length;
    const labelText = draftCount > 0 ? tr(`继续批注 (${draftCount})`, `Continue (${draftCount})`) : tr('框选批注', 'Annotate');
    pill.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5" stroke="currentColor" stroke-width="2.1"/>' +
      '<circle cx="12" cy="12" r="2.7" fill="currentColor"/>' +
      '<path d="M12 6.5v2M12 15.5v2M6.5 12h2M15.5 12h2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' +
      '</svg>' +
      `<span class="p2a-lb-trigger-label">${labelText}</span>` +
      '<span class="p2a-lb-trigger-kbd">B</span>';

    const subHint = document.createElement('div');
    subHint.className = 'p2a-lb-trigger-hint';
    subHint.textContent = tr('拖拽画框或按 B / A / P 标记，不涂鸦原图', 'Drag an area, or press B / A / P. The original stays untouched');

    pill.addEventListener('mousedown', (e) => e.stopPropagation());
    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      launchAnnotator(match, 'box');
    });

    dock.append(pill, subHint);
    document.body.appendChild(dock);
    triggerDock = dock;
    triggerBtn = pill;
  };

  let syncRafId: number | null = null;
  const scheduleSync = () => {
    if (syncRafId !== null) return;
    syncRafId = window.requestAnimationFrame(() => {
      syncRafId = null;
      syncWithDom();
    });
  };

  window.addEventListener('keydown', onAnnotatorKeyGuard, true);
  window.addEventListener('keydown', onLightboxShortcut, false);
  const observer = new MutationObserver(() => scheduleSync());
  observer.observe(document.body, { childList: true, subtree: true });
  syncWithDom();

  return () => {
    window.removeEventListener('keydown', onAnnotatorKeyGuard, true);
    window.removeEventListener('keydown', onLightboxShortcut, false);
    observer.disconnect();
    if (syncRafId !== null) {
      window.cancelAnimationFrame(syncRafId);
      syncRafId = null;
    }
    removeTrigger();
    activeSession?.destroy();
    activeSession = null;
    activeLightbox = null;
  };
}
