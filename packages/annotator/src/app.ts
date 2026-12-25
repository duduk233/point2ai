import {
  isMacPlatform,
  type ImageSourceKind,
  type SubmitBatchResponse,
  type SubmitImageBatchRequest,
} from '@point2ai/protocol';
import {
  copyTextToClipboard,
  mountImageAnnotator,
  tr,
  uiLocale,
  type ImageAnnotatorHandle,
} from './canvas.js';

interface StagingResponse {
  ok: true;
  stageId: string;
  label?: string;
  width?: number;
  height?: number;
  imageBase64: string;
}

const navWithUAData = navigator as Navigator & { userAgentData?: { platform?: string } };
const IS_MAC = isMacPlatform(
  navWithUAData.userAgentData?.platform ?? navigator.platform,
  navigator.userAgent,
);
const PASTE_SHORTCUT = IS_MAC ? '⌘V' : 'Ctrl+V';
const SUBMIT_SHORTCUT = IS_MAC ? '⌘↵' : 'Ctrl+Enter';
const IS_QUICK_APP_WINDOW = new URLSearchParams(window.location.search).get('app') === '1';

function mustEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

const canvasStage = mustEl<HTMLElement>('canvas-stage');
const fileInput = mustEl<HTMLInputElement>('file-input');
const emptyState = mustEl<HTMLDivElement>('empty-state');
const emptyPasteKbd = mustEl<HTMLElement>('empty-paste-kbd');
const btnBrowseEmpty = mustEl<HTMLButtonElement>('btn-browse-empty');
const btnPasteEmpty = mustEl<HTMLButtonElement>('btn-paste-empty');
const canvasMount = mustEl<HTMLDivElement>('canvas-mount');
const dropOverlay = mustEl<HTMLDivElement>('drop-overlay');
const pageSnackbar = mustEl<HTMLDivElement>('page-snackbar');

let activeHandle: ImageAnnotatorHandle | null = null;
let dragEnterDepth = 0;
let pageSnackbarTimer: number | undefined;
let quickCloseTimer: number | undefined;

function showNotice(message: string): void {
  if (activeHandle) {
    activeHandle.showSnackbar(message);
    return;
  }
  pageSnackbar.textContent = message;
  pageSnackbar.hidden = false;
  if (pageSnackbarTimer !== undefined) window.clearTimeout(pageSnackbarTimer);
  pageSnackbarTimer = window.setTimeout(() => {
    pageSnackbar.hidden = true;
    pageSnackbarTimer = undefined;
  }, 3500);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(tr('无法读取图片数据', 'Could not read the image data')));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error(tr('读取文件失败', 'Could not read the file')));
    reader.readAsDataURL(blob);
  });
}

function decodeHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(tr('无法解码图片内容', 'Could not decode the image')));
    img.src = src;
  });
}

function inferImageMimeFromBase64(rawBase64: string): string {
  if (rawBase64.startsWith('/9j/')) return 'image/jpeg';
  if (rawBase64.startsWith('UklGR')) return 'image/webp';
  if (rawBase64.startsWith('R0lGOD')) return 'image/gif';
  return 'image/png';
}

function normalizeToPngDataUrl(img: HTMLImageElement, normalizedUrl: string, isPng: boolean): string {
  if (isPng) return normalizedUrl;
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return normalizedUrl;
  ctx.drawImage(img, 0, 0);
  return canvas.toDataURL('image/png');
}

async function submitBatchToHub(payload: SubmitImageBatchRequest): Promise<{ message: string }> {
  const res = await fetch('/api/batches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as Partial<SubmitBatchResponse> & { error?: string };
  if (!res.ok || !data.ok || !data.batch || !data.markdown) {
    throw new Error(data.error || tr(`提交失败 (HTTP ${res.status})`, `Submit failed (HTTP ${res.status})`));
  }

  let copied = Boolean(data.clipboardCopied);
  if (!copied) {
    copied = await copyTextToClipboard(data.markdown);
  }

  if (IS_QUICK_APP_WINDOW) {
    if (quickCloseTimer !== undefined) window.clearTimeout(quickCloseTimer);
    quickCloseTimer = window.setTimeout(() => window.close(), 650);
    return {
      message: copied
        ? tr('已提交批注并复制提示词，窗口即将自动关闭…', 'Submitted and copied the prompt. This window closes shortly…')
        : tr('已提交批注，窗口即将自动关闭…', 'Submitted. This window closes shortly…'),
    };
  }

  return {
    message: copied
      ? tr(`已提交批注 (${data.batch.id}) 并复制提示词`, `Submitted (${data.batch.id}) and copied the prompt`)
      : tr(`已提交批注 (${data.batch.id})`, `Submitted (${data.batch.id})`),
  };
}

async function openImageInCanvas(
  rawDataUrl: string,
  source: ImageSourceKind,
  sourceLabel?: string,
  alreadyPng?: boolean,
): Promise<void> {
  const normalizedUrl = rawDataUrl.startsWith('data:')
    ? rawDataUrl
    : `data:${inferImageMimeFromBase64(rawDataUrl)};base64,${rawDataUrl}`;

  const img = await decodeHtmlImage(normalizedUrl);
  if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    throw new Error(tr('图片尺寸无效', 'The image has no valid size'));
  }

  const isPng = alreadyPng ?? normalizedUrl.startsWith('data:image/png;');
  const cleanPngDataUrl = normalizeToPngDataUrl(img, normalizedUrl, isPng);
  const originalPngBase64 = cleanPngDataUrl.startsWith('data:image/png;base64,')
    ? cleanPngDataUrl.slice('data:image/png;base64,'.length)
    : undefined;

  activeHandle?.destroy();
  emptyState.hidden = true;
  pageSnackbar.hidden = true;
  canvasMount.hidden = false;

  activeHandle = mountImageAnnotator({
    container: canvasMount,
    embedded: true,
    src: cleanPngDataUrl,
    alt: sourceLabel || 'image.png',
    source,
    originalPngBase64,
    naturalSizeHint: { width: img.naturalWidth, height: img.naturalHeight },
    leftAction: {
      label: tr('← 工作台', '← Workbench'),
      title: tr('返回 point2ai 工作台', 'Back to the point2ai workbench'),
      onClick: () => {
        window.location.href = '/';
      },
    },
    secondaryLeftAction: {
      label: tr('换图', 'Change image'),
      title: tr('选择本地新图片', 'Choose another local image'),
      onClick: () => fileInput.click(),
    },
    actions: [
      {
        id: 'submit',
        label: tr('提交批注', 'Submit'),
        previewLabel: tr(`提交批注 (${SUBMIT_SHORTCUT})`, `Submit (${SUBMIT_SHORTCUT})`),
        variant: 'primary',
        isPrimarySubmit: true,
        showItemCount: true,
        onSubmit: (payload) => submitBatchToHub(payload),
      },
    ],
  });

  activeHandle.showSnackbar(tr(`已载入图片 (${img.naturalWidth}×${img.naturalHeight})`, `Image loaded (${img.naturalWidth}×${img.naturalHeight})`));
}

async function loadImageBlob(
  blob: Blob,
  source: ImageSourceKind,
  sourceLabel?: string,
): Promise<void> {
  try {
    const dataUrl = await blobToDataUrl(blob);
    const isPng = blob.type === 'image/png' || dataUrl.startsWith('data:image/png;');
    await openImageInCanvas(dataUrl, source, sourceLabel, isPng);
  } catch (err) {
    showNotice(err instanceof Error ? err.message : tr('载入图片失败', 'Could not load the image'));
  }
}

async function loadStagedImageFromQuery(): Promise<void> {
  const stageId = new URLSearchParams(window.location.search).get('stage');
  if (!stageId) return;

  try {
    const res = await fetch(`/api/staging/${encodeURIComponent(stageId)}`);
    if (!res.ok) {
      throw new Error(tr(`无法读取暂存截图 (${res.status})`, `Could not read the captured screenshot (${res.status})`));
    }
    const data = (await res.json()) as Partial<StagingResponse>;
    if (!data.imageBase64) {
      throw new Error(tr('暂存截图响应缺少 imageBase64', 'The captured screenshot has no image data'));
    }
    await openImageInCanvas(
      data.imageBase64,
      'capture',
      data.label || 'Screen Capture',
    );
  } catch (err) {
    showNotice(err instanceof Error ? err.message : tr('加载暂存截图失败', 'Could not load the captured screenshot'));
  }
}

async function readClipboardImageManually(): Promise<void> {
  if (!navigator.clipboard?.read) {
    showNotice(tr(`当前浏览器不支持按钮读取剪贴板，请直接按 ${PASTE_SHORTCUT} 粘贴`, `This browser cannot read the clipboard from a button. Press ${PASTE_SHORTCUT} instead`));
    return;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const clipItem of items) {
      const imageType = clipItem.types.find((t) => t.startsWith('image/'));
      if (imageType) {
        const blob = await clipItem.getType(imageType);
        await loadImageBlob(blob, 'paste', 'Clipboard Screenshot');
        return;
      }
    }
    showNotice(tr('剪贴板中未检测到图片', 'There is no image on the clipboard'));
  } catch {
    showNotice(tr(`请直接按 ${PASTE_SHORTCUT} 粘贴剪贴板截图`, `Press ${PASTE_SHORTCUT} to paste the screenshot`));
  }
}

if (uiLocale === 'zh') {
  document.documentElement.lang = 'zh-CN';
  for (const el of document.querySelectorAll<HTMLElement>('[data-zh]')) {
    el.textContent = el.dataset.zh!;
  }
}
emptyPasteKbd.textContent = PASTE_SHORTCUT;
btnBrowseEmpty.addEventListener('click', () => fileInput.click());
btnPasteEmpty.addEventListener('click', () => void readClipboardImageManually());

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) {
    void loadImageBlob(file, 'file', file.name);
  }
  fileInput.value = '';
});

window.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const clipItem of Array.from(items)) {
    if (clipItem.type.startsWith('image/')) {
      const file = clipItem.getAsFile();
      if (file) {
        e.preventDefault();
        void loadImageBlob(file, 'paste', file.name || 'Clipboard Screenshot');
        return;
      }
    }
  }
});

canvasStage.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  dragEnterDepth += 1;
  dropOverlay.hidden = false;
});

canvasStage.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});

canvasStage.addEventListener('dragleave', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragEnterDepth = Math.max(0, dragEnterDepth - 1);
  if (dragEnterDepth === 0) {
    dropOverlay.hidden = true;
  }
});

canvasStage.addEventListener('drop', (e) => {
  e.preventDefault();
  dragEnterDepth = 0;
  dropOverlay.hidden = true;
  const files = e.dataTransfer?.files;
  if (!files || files.length === 0) return;
  const imageFile = Array.from(files).find((f) => f.type.startsWith('image/'));
  if (!imageFile) {
    showNotice(tr('请拖入图片文件 (PNG / JPEG / WebP)', 'Drop an image file (PNG / JPEG / WebP)'));
    return;
  }
  void loadImageBlob(imageFile, 'file', imageFile.name);
});

void loadStagedImageFromQuery();
