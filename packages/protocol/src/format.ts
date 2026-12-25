import { FORMAT_MESSAGES, type FormatMessages } from './format-messages.js';
import { describeDisplacement, measureGap } from './geometry.js';
import { DEFAULT_LOCALE, type Locale } from './locale.js';
import { codeBlock, inlineCode, numbered, quoteBlock } from './markdown.js';
import type {
  AnnotationBatch,
  AnnotationMode,
  BatchSummary,
  ImageTarget,
  SourceLocation,
  WebElementReference,
  WebScopeStep,
  WebTarget,
} from './types.js';

/**
 * Rendering options for {@link formatBatchMarkdown}.
 *
 * - `textOnly`: self-contained text for pasting straight into a chat; nothing in it refers to
 *   files, ids or a Hub the reader does not have.
 * - `resolveHint`: overrides the closing-loop hint on persisted open batches (pass `null` to omit).
 */
export interface FormatBatchOptions {
  textOnly?: boolean;
  resolveHint?: string | null;
}

function renderInstructions(
  mode: AnnotationMode,
  m: FormatMessages,
  options: FormatBatchOptions,
): string[] {
  const spec = mode === 'image' && options.textOnly ? m.imageTextOnly : m[mode];
  return [spec.intro, '', numbered([...spec.rules, ...m.commonRules])];
}

function formatStyles(styles: Record<string, string> | undefined): string {
  if (!styles) return '';
  const entries = Object.entries(styles);
  if (entries.length === 0) return '';
  return entries.map(([k, v]) => `${k}: ${v}`).join('; ');
}

function formatAttributes(attrs: Record<string, string> | undefined): string {
  if (!attrs) return '';
  const entries = Object.entries(attrs);
  if (entries.length === 0) return '';
  return entries.map(([k, v]) => `${k}="${v.replace(/"/g, '&quot;')}"`).join(' ');
}

function formatSourceLocation(
  ref: { sourceLocation?: SourceLocation },
  m: FormatMessages,
): string | undefined {
  const loc = ref.sourceLocation;
  if (!loc) return undefined;
  if (!loc.file) {
    if (!loc.componentName) return undefined;
    const framework = loc.framework ? ` · ${loc.framework}` : '';
    return m.componentOnly(inlineCode(loc.componentName), framework);
  }
  const linePart = loc.line !== undefined ? `:${loc.line}` : '';
  const colPart = loc.line !== undefined && loc.column !== undefined ? `:${loc.column}` : '';
  const compPart = loc.componentName ? ` · ${m.component(inlineCode(loc.componentName))}` : '';
  const fwPart = loc.framework ? ` · ${loc.framework}` : '';
  return `${inlineCode(`${loc.file}${linePart}${colPart}`)}${compPart}${fwPart}`;
}

function formatPercent(n: number): string {
  const clamped = Math.max(0, Math.min(1, n));
  return `${(clamped * 100).toFixed(1)}%`;
}

function formatSigned(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

function formatAsset(
  assetPath: string | undefined,
  options: FormatBatchOptions,
): string | undefined {
  if (!assetPath || options.textOnly) return undefined;
  return inlineCode(assetPath);
}

function formatScope(scope: readonly WebScopeStep[]): string {
  return scope
    .map((step) =>
      step.kind === 'iframe'
        ? `iframe ${inlineCode(step.selector)}${step.url ? ` (${step.url})` : ''}`
        : `Shadow DOM ${inlineCode(step.selector)}`,
    )
    .join(' → ');
}

function renderContainer(t: WebTarget, m: FormatMessages): string[] {
  if (!t.container) return [];
  const src = formatSourceLocation(t.container, m);
  const styles = formatStyles(t.container.computedStyles);
  const parts = [inlineCode(t.container.selector)];
  if (src) parts.push(src);
  if (styles) parts.push(m.layout(inlineCode(styles)));
  return [m.container(Boolean(t.references && t.references.length > 1), parts.join(' · '))];
}

const MAX_GAP_REFERENCES = 12;

function renderSiblingGaps(refs: readonly WebElementReference[], m: FormatMessages): string[] {
  if (refs.length > MAX_GAP_REFERENCES) return [];
  const gaps: string[] = [];
  for (let i = 1; i < refs.length; i += 1) {
    const gap = measureGap(refs[i - 1]!.rect, refs[i]!.rect);
    if (gap) gaps.push(m.gap(i, i + 1, gap.axis, gap.px));
  }
  return gaps.length > 0 ? [m.gaps(gaps)] : [];
}

function renderWebReferenceDetails(
  ref: WebElementReference,
  m: FormatMessages,
  indent = '',
  includeBreadcrumb = true,
  includeRect = true,
): string[] {
  const out: string[] = [];
  const add = (line: string) => out.push(`${indent}${line}`);
  const src = formatSourceLocation(ref, m);
  if (src) add(m.sourceHint(src));
  if (ref.scope && ref.scope.length > 0) {
    add(m.scope(formatScope(ref.scope)));
  }
  add(m.selector(inlineCode(ref.selector)));
  if (includeBreadcrumb && ref.breadcrumb.length > 0) {
    add(m.ancestors(inlineCode(ref.breadcrumb.join(' > '))));
  }
  const attrs = formatAttributes(ref.attributes);
  if (attrs) add(m.attributes(inlineCode(attrs)));
  if (ref.textPreview) add(m.text(inlineCode(ref.textPreview)));
  const styleStr = formatStyles(ref.computedStyles);
  if (styleStr) add(m.styles(inlineCode(styleStr)));
  if (includeRect) {
    add(m.rect(ref.rect.x, ref.rect.y, ref.rect.w, ref.rect.h));
  }
  if (ref.outerHtmlSnippet) {
    add(m.dom);
    out.push('', ...codeBlock(ref.outerHtmlSnippet, 'html', `${indent}  `));
  }
  return out;
}

function renderWebItemLocator(t: WebTarget, m: FormatMessages, locale: Locale): string[] {
  const out: string[] = [];
  if (t.move) {
    const dx = Math.round(t.move.to.x - t.move.from.x);
    const dy = Math.round(t.move.to.y - t.move.from.y);
    const dir = describeDisplacement(t.move.from, t.move.to, 'CSS px', locale);
    out.push(
      m.arrow(
        `(${t.move.from.x}, ${t.move.from.y}) → (${t.move.to.x}, ${t.move.to.y})`,
        `Δx ${formatSigned(dx)}, Δy ${formatSigned(dy)}`,
        'CSS px',
        dir,
      ),
    );
    if (t.move.destinationSelector && t.move.destinationSelector !== t.selector) {
      out.push(m.arrowDestination(inlineCode(t.move.destinationSelector)));
    }
  }
  if (t.selectionRect) {
    const r = t.selectionRect;
    out.push(m.selection(r.x, r.y, r.w, r.h));
  }

  if (t.references && t.references.length > 1) {
    out.push(...renderContainer(t, m), ...renderSiblingGaps(t.references, m));
    out.push(m.references(t.references.length));
    t.references.forEach((ref, idx) => {
      const comp = ref.sourceLocation?.componentName
        ? `${m.component(inlineCode(ref.sourceLocation.componentName))} · `
        : '';
      out.push(`  ${idx + 1}. ${comp}${inlineCode(ref.selector)}`);
      out.push(...renderWebReferenceDetails(ref, m, '     ', false, true));
    });
    return out;
  }

  const details = renderWebReferenceDetails(t, m);
  const domIndex = details.indexOf(m.dom);
  details.splice(domIndex === -1 ? details.length : domIndex, 0, ...renderContainer(t, m));
  out.push(...details);
  return out;
}

function renderImageItemLocator(
  t: ImageTarget,
  imageSize: { width: number; height: number },
  options: FormatBatchOptions,
  m: FormatMessages,
  locale: Locale,
): string[] {
  const out: string[] = [];
  const crop = formatAsset(t.cropPath, options);
  if (crop) {
    out.push(m.crop(t.shape, crop));
  }

  const safeW = imageSize.width > 0 ? imageSize.width : 0;
  const safeH = imageSize.height > 0 ? imageSize.height : 0;

  if (t.shape === 'arrow') {
    const arrow = t.arrow ?? {
      from: { x: t.px.x, y: t.px.y },
      to: { x: t.px.x + t.px.w, y: t.px.y + t.px.h },
    };
    const dx = Math.round(arrow.to.x - arrow.from.x);
    const dy = Math.round(arrow.to.y - arrow.from.y);
    const dir = describeDisplacement(arrow.from, arrow.to, 'px', locale);
    const nfx = formatPercent(safeW > 0 ? arrow.from.x / safeW : t.norm.x);
    const nfy = formatPercent(safeH > 0 ? arrow.from.y / safeH : t.norm.y);
    const ntx = formatPercent(safeW > 0 ? arrow.to.x / safeW : t.norm.x + t.norm.w);
    const nty = formatPercent(safeH > 0 ? arrow.to.y / safeH : t.norm.y + t.norm.h);
    out.push(
      `${m.arrow(
        `(${arrow.from.x}, ${arrow.from.y}) → (${arrow.to.x}, ${arrow.to.y})`,
        `Δx ${formatSigned(dx)}, Δy ${formatSigned(dy)}`,
        'px',
        dir,
      )} · ${m.normalized(`(${nfx}, ${nfy}) → (${ntx}, ${nty})`)}`,
    );
  } else if (t.shape === 'point') {
    const nx = formatPercent(safeW > 0 ? t.px.x / safeW : t.norm.x);
    const ny = formatPercent(safeH > 0 ? t.px.y / safeH : t.norm.y);
    out.push(m.point(`(${t.px.x}, ${t.px.y})`, m.normalized(`(${nx}, ${ny})`)));
  } else {
    const x1 = t.px.x;
    const y1 = t.px.y;
    const x2 = t.px.x + t.px.w;
    const y2 = t.px.y + t.px.h;
    const nx1 = formatPercent(safeW > 0 ? x1 / safeW : t.norm.x);
    const ny1 = formatPercent(safeH > 0 ? y1 / safeH : t.norm.y);
    const nx2 = formatPercent(safeW > 0 ? x2 / safeW : t.norm.x + t.norm.w);
    const ny2 = formatPercent(safeH > 0 ? y2 / safeH : t.norm.y + t.norm.h);
    out.push(
      m.box(
        `[${x1}, ${y1}, ${x2}, ${y2}]`,
        t.px.w,
        t.px.h,
        m.normalized(`[${nx1}, ${ny1}, ${nx2}, ${ny2}]`),
      ),
    );
  }
  return out;
}

export function formatBatchMarkdown(
  batch: AnnotationBatch,
  options: FormatBatchOptions = {},
): string {
  const lines: string[] = [];
  const isWeb = batch.mode === 'web';
  const locale = batch.locale ?? DEFAULT_LOCALE;
  const m = FORMAT_MESSAGES[locale];

  lines.push(m.title(batch.mode, batch.items.length));
  lines.push('');
  lines.push(...renderInstructions(batch.mode, m, options));
  lines.push('');

  const webFooterAssets: string[] = [];
  let hasImageModeAssets = false;

  if (batch.mode === 'web') {
    const ctx = batch.context;
    lines.push(m.page(ctx.url, ctx.title));
    lines.push(m.viewport(`${ctx.viewport.width}×${ctx.viewport.height}`, ctx.viewport.dpr));
    const screenshot = formatAsset(ctx.cleanScreenshotPath, options);
    if (screenshot) {
      webFooterAssets.push(m.screenshot(screenshot));
    }
  } else {
    const ctx = batch.context;
    lines.push(m.source(ctx.source, ctx.sourceLabel ?? ''));
    lines.push(m.imageSize(`${ctx.width}×${ctx.height}`));
    const indexImage = formatAsset(ctx.indexImagePath, options);
    if (indexImage) {
      lines.push(m.indexImage(batch.items.length, indexImage));
      hasImageModeAssets = true;
    }
    const original = formatAsset(ctx.originalImagePath, options);
    if (original) {
      lines.push(m.originalImage(original));
      hasImageModeAssets = true;
    }
  }

  for (const item of batch.items) {
    lines.push('');
    lines.push(m.item(item.index));
    lines.push('');
    const noteText = item.note.trim();
    const isMoveItem =
      (item.target.kind === 'image' && item.target.shape === 'arrow') ||
      (item.target.kind === 'web' && Boolean(item.target.move));
    if (noteText.length > 0) {
      lines.push(m.request);
      lines.push('');
      lines.push(...quoteBlock(noteText));
      lines.push('');
      lines.push(
        isWeb
          ? isMoveItem
            ? m.heading.locatorMove
            : m.heading.locator
          : isMoveItem
            ? m.heading.regionMove
            : m.heading.region,
      );
      lines.push('');
    } else if (isMoveItem) {
      lines.push(m.heading.moveOnly);
      lines.push('');
    } else {
      lines.push(m.heading.referenceOnly);
      lines.push('');
    }
    if (item.target.kind === 'web') {
      lines.push(...renderWebItemLocator(item.target, m, locale));
    } else {
      const imageSize =
        batch.mode === 'image'
          ? { width: batch.context.width, height: batch.context.height }
          : { width: 0, height: 0 };
      if (formatAsset(item.target.cropPath, options)) {
        hasImageModeAssets = true;
      }
      lines.push(...renderImageItemLocator(item.target, imageSize, options, m, locale));
    }
  }

  if (options.textOnly) {
    return lines.join('\n');
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push(m.footer);
  lines.push('');
  if (webFooterAssets.length > 0) {
    lines.push(...webFooterAssets);
    lines.push(m.screenshotNote);
  } else if (hasImageModeAssets) {
    lines.push(m.imageNote);
  }
  lines.push(m.batch(inlineCode(batch.id), batch.status, batch.createdAt));
  if (batch.status === 'open' && options.resolveHint !== null) {
    lines.push(m.loop(options.resolveHint ?? m.resolve(batch.id, inlineCode(batch.id))));
  }

  return lines.join('\n');
}

export function formatBatchListMarkdown(
  summaries: BatchSummary[],
  locale: Locale = DEFAULT_LOCALE,
): string {
  const m = FORMAT_MESSAGES[locale];
  if (summaries.length === 0) {
    return m.emptyList;
  }
  const lines = [
    m.listHeader,
    '| :--- | :--- | :--- | ---: | :--- | :--- |',
  ];
  for (const s of summaries) {
    const firstNote = (s.previewNotes[0] ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
    const target = s.targetLabel.replace(/\|/g, '\\|');
    lines.push(
      `| \`${s.id}\` | ${s.mode} | ${s.status} | ${s.itemCount} | ${target} | ${firstNote} |`,
    );
  }
  return lines.join('\n');
}
