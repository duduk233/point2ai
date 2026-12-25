import type { Locale } from './locale.js';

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

export interface PointPx {
  x: number;
  y: number;
}

export interface ArrowPx {
  from: PointPx;
  to: PointPx;
}

export type ImageShape = 'box' | 'point' | 'arrow';

export interface WebMoveIntent {
  from: PointPx;
  to: PointPx;
  destinationSelector?: string;
}

export interface SourceLocation {
  /** Absent when only the component name could be recovered (e.g. production builds). */
  file?: string;
  line?: number;
  column?: number;
  componentName?: string;
  framework?: string;
}

/** One boundary a document-level selector cannot cross. */
export interface WebScopeStep {
  kind: 'iframe' | 'shadow';
  /** Selector of the <iframe> or shadow host, resolved inside the previous step. */
  selector: string;
  /** Document URL, for iframes only. */
  url?: string;
}

/** Closest element enclosing every referenced element; layout such as `gap` is defined here. */
export interface WebContainerInfo {
  selector: string;
  tagName: string;
  computedStyles?: Record<string, string>;
  sourceLocation?: SourceLocation;
}

export interface WebElementReference {
  selector: string;
  /** Outermost first. Absent when the element lives directly in the page document. */
  scope?: WebScopeStep[];
  breadcrumb: string[];
  tagName: string;
  rect: RectPx;
  textPreview?: string;
  attributes?: Record<string, string>;
  computedStyles?: Record<string, string>;
  outerHtmlSnippet: string;
  sourceLocation?: SourceLocation;
}

export interface WebTarget extends WebElementReference {
  kind: 'web';
  container?: WebContainerInfo;
  selectionRect?: RectPx;
  references?: WebElementReference[];
  move?: WebMoveIntent;
}

export interface ImageTarget {
  kind: 'image';
  shape: ImageShape;
  px: RectPx;
  norm: RectNorm;
  arrow?: ArrowPx;
  cropPath?: string;
}

export interface WebAnnotationItem {
  id: string;
  index: number;
  note: string;
  target: WebTarget;
  createdAt: string;
}

export interface ImageAnnotationItem {
  id: string;
  index: number;
  note: string;
  target: ImageTarget;
  createdAt: string;
}

export type AnnotationItem = WebAnnotationItem | ImageAnnotationItem;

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
  indexImagePath?: string;
}

interface AnnotationBatchBase {
  id: string;
  version: 1;
  /** Language the prompt is written in. */
  locale?: Locale;
  status: BatchStatus;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  summary: string;
}

export interface WebAnnotationBatch extends AnnotationBatchBase {
  mode: 'web';
  context: WebContext;
  items: WebAnnotationItem[];
}

export interface ImageAnnotationBatch extends AnnotationBatchBase {
  mode: 'image';
  context: ImageContext;
  items: ImageAnnotationItem[];
}

export type AnnotationBatch = WebAnnotationBatch | ImageAnnotationBatch;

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
  locale?: Locale;
  context: Omit<WebContext, 'cleanScreenshotPath'>;
  items: SubmitWebItemInput[];
  cleanScreenshotBase64?: string;
}

export interface SubmitImageBatchRequest {
  mode: 'image';
  locale?: Locale;
  context: Omit<ImageContext, 'originalImagePath' | 'indexImagePath'>;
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
