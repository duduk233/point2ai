export type AnnotationMode = 'web' | 'image';

export type BatchStatus = 'open' | 'resolved';

export interface RectPx {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RectNorm {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SourceLocation {
  file: string;
  line?: number;
  column?: number;
  componentName?: string;
  framework?: string;
}

export interface WebTarget {
  kind: 'web';
  selector: string;
  breadcrumb: string[];
  tagName: string;
  rect: RectPx;
  textPreview?: string;
  attributes?: Record<string, string>;
  computedStyles?: Record<string, string>;
  outerHtmlSnippet: string;
  sourceLocation?: SourceLocation;
}

export interface ImageTarget {
  kind: 'image';
  shape: 'box' | 'point';
  px: RectPx;
  norm: RectNorm;
  cropPath?: string;
}

export interface AnnotationItem {
  id: string;
  index: number;
  note: string;
  target: WebTarget | ImageTarget;
  createdAt: string;
}

export interface ViewportInfo {
  width: number;
  height: number;
  dpr: number;
}

export interface WebContext {
  url: string;
  title: string;
  viewport: ViewportInfo;
  userAgent?: string;
  cleanScreenshotPath?: string;
}

export type ImageSourceKind = 'capture' | 'paste' | 'file';

export interface ImageContext {
  source: ImageSourceKind;
  sourceLabel?: string;
  width: number;
  height: number;
  dpr?: number;
  originalImagePath: string;
}

export interface AnnotationBatch {
  id: string;
  version: 1;
  mode: AnnotationMode;
  status: BatchStatus;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  context: WebContext | ImageContext;
  items: AnnotationItem[];
  summary: string;
}

export interface BatchSummary {
  id: string;
  mode: AnnotationMode;
  status: BatchStatus;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  title: string;
  targetLabel: string;
  previewNotes: string[];
}

export interface SubmitWebItemInput {
  note: string;
  target: WebTarget;
}

export interface SubmitImageItemInput {
  note: string;
  target: Omit<ImageTarget, 'cropPath'>;
}

export interface SubmitWebBatchRequest {
  mode: 'web';
  context: Omit<WebContext, 'cleanScreenshotPath'>;
  items: SubmitWebItemInput[];
  cleanScreenshotBase64?: string;
}

export interface SubmitImageBatchRequest {
  mode: 'image';
  context: Omit<ImageContext, 'originalImagePath'>;
  items: SubmitImageItemInput[];
  originalImageBase64: string;
}

export type SubmitBatchRequest = SubmitWebBatchRequest | SubmitImageBatchRequest;

export interface SubmitBatchResponse {
  ok: true;
  batch: AnnotationBatch;
  markdown: string;
  clipboardCopied: boolean;
}
