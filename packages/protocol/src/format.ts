import type {
  AnnotationBatch,
  BatchSummary,
  ImageContext,
  ImageTarget,
  WebContext,
  WebTarget,
} from './types.js';

function formatStyles(styles: Record<string, string> | undefined): string {
  if (!styles) return '';
  const entries = Object.entries(styles);
  if (entries.length === 0) return '';
  return entries.map(([k, v]) => `${k}:${v}`).join('; ');
}

function formatSourceLocation(target: WebTarget): string | undefined {
  const loc = target.sourceLocation;
  if (!loc) return undefined;
  const linePart = loc.line !== undefined ? `:${loc.line}` : '';
  const colPart = loc.line !== undefined && loc.column !== undefined ? `:${loc.column}` : '';
  const compPart = loc.componentName ? ` (${loc.componentName})` : '';
  const fwPart = loc.framework ? ` [${loc.framework}]` : '';
  return `\`${loc.file}${linePart}${colPart}\`${compPart}${fwPart}`;
}

function formatPercent(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

export function formatBatchMarkdown(batch: AnnotationBatch): string {
  const lines: string[] = [];
  const modeLabel = batch.mode === 'web' ? 'Web 批注' : '图像框选批注';
  lines.push(`## [point2ai] ${modeLabel} (\`${batch.id}\`)`);
  lines.push(`- 状态: \`${batch.status}\` | 创建时间: ${batch.createdAt}`);

  if (batch.mode === 'web') {
    const ctx = batch.context as WebContext;
    lines.push(`- 页面: ${ctx.url}${ctx.title ? ` (${ctx.title})` : ''}`);
    lines.push(`- 视口: ${ctx.viewport.width}x${ctx.viewport.height} (DPR ${ctx.viewport.dpr})`);
    if (ctx.cleanScreenshotPath) {
      lines.push(`- 干净参考图(按需读取): \`${ctx.cleanScreenshotPath}\``);
    }
  } else {
    const ctx = batch.context as ImageContext;
    lines.push(
      `- 来源: \`${ctx.source}\`${ctx.sourceLabel ? ` (${ctx.sourceLabel})` : ''} | 尺寸: ${ctx.width}x${ctx.height}`,
    );
    lines.push(`- 无字干净原图: \`${ctx.originalImagePath}\``);
  }

  for (const item of batch.items) {
    lines.push('');
    lines.push(`### #${item.index} ${item.note}`);

    if (item.target.kind === 'web') {
      const t = item.target as WebTarget;
      const trail = t.breadcrumb.length > 0 ? ` (\`${t.breadcrumb.join(' > ')}\`)` : '';
      lines.push(`- 定位: \`${t.selector}\`${trail}`);
      lines.push(`- 位置尺寸: \`x:${t.rect.x}, y:${t.rect.y}, w:${t.rect.w}, h:${t.rect.h}\``);
      if (t.textPreview) {
        lines.push(`- 文本预览: "${t.textPreview}"`);
      }
      const styleStr = formatStyles(t.computedStyles);
      if (styleStr) {
        lines.push(`- 关键样式: \`${styleStr}\``);
      }
      const srcStr = formatSourceLocation(t);
      if (srcStr) {
        lines.push(`- 源码线索: ${srcStr}`);
      }
      if (t.outerHtmlSnippet) {
        lines.push(`- 局部 DOM: \`${t.outerHtmlSnippet}\``);
      }
    } else {
      const t = item.target as ImageTarget;
      if (t.shape === 'point') {
        lines.push(
          `- 坐标点: \`px(${t.px.x}, ${t.px.y})\` | 归一化: \`(${formatPercent(t.norm.x)}, ${formatPercent(t.norm.y)})\``,
        );
      } else {
        lines.push(
          `- 像素框: \`px(x:${t.px.x}, y:${t.px.y}, w:${t.px.w}, h:${t.px.h})\` | 归一化: \`(${formatPercent(t.norm.x)}, ${formatPercent(t.norm.y)}, ${formatPercent(t.norm.w)}, ${formatPercent(t.norm.h)})\``,
        );
      }
      if (t.cropPath) {
        lines.push(`- 无字局部切片(按需读取): \`${t.cropPath}\``);
      }
    }
  }

  return lines.join('\n');
}

export function formatBatchListMarkdown(summaries: BatchSummary[]): string {
  if (summaries.length === 0) {
    return '暂无批注记录。';
  }
  const lines = [
    '| ID | 模式 | 状态 | 条数 | 目标 | 首条批注 |',
    '| :--- | :--- | :--- | ---: | :--- | :--- |',
  ];
  for (const s of summaries) {
    const firstNote = (s.previewNotes[0] ?? '').replace(/\|/g, '\\|');
    const target = s.targetLabel.replace(/\|/g, '\\|');
    lines.push(
      `| \`${s.id}\` | ${s.mode} | ${s.status} | ${s.itemCount} | ${target} | ${firstNote} |`,
    );
  }
  return lines.join('\n');
}
