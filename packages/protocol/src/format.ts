import { PENDING_ASSET_PATH } from './draft.js';
import { codeBlock, inlineCode, numbered, quoteBlock } from './markdown.js';
import type {
  AnnotationBatch,
  AnnotationMode,
  BatchSummary,
  ImageSourceKind,
  ImageTarget,
  WebElementReference,
  WebTarget,
} from './types.js';

/**
 * Rendering options for {@link formatBatchMarkdown}.
 *
 * - `draft: 'preview'`: unsubmitted draft batch; pending/present asset paths render as
 *   "（提交后自动生成）", and batch id / resolve hint are omitted.
 * - `draft: 'offline'`: rendered without local Hub persistence; omits assets, id, and resolve hint.
 * - `resolveHint`: overrides the closing-loop hint on persisted open batches (pass `null` to omit).
 */
export interface FormatBatchOptions {
  draft?: 'preview' | 'offline';
  resolveHint?: string | null;
}

const PENDING_ASSET = '（提交后自动生成）';

const SOURCE_LABELS: Record<ImageSourceKind, string> = {
  capture: '系统截图',
  paste: '剪贴板粘贴',
  file: '本地图片',
};

const COMMON_RULES_TAIL = [
  '只改动批注涉及的部分，不要顺带重构或调整无关代码与样式；若某条批注含义不明确，先说明你的理解或提问，再动手。',
  '完成后按批注编号简要列出：修改了哪些文件、做了什么改动。',
] as const;

const MODE_INSTRUCTIONS: Record<AnnotationMode, { intro: string; rules: readonly string[] }> = {
  web: {
    intro: '请根据下方批注修改当前项目中对应页面的前端源码：',
    rules: [
      '每条批注的「修改要求」是用户原话，是需要执行的内容；「定位线索」仅用于找到对应代码。',
      '定位优先级：源码线索 → 选择器 / 局部 DOM / 文本内容 → 关键样式。源码线索来自运行时推断，修改前请先打开文件核实；不要依据坐标猜测代码位置。',
      '「关键样式」是浏览器计算后的最终值，不一定等于源码中的写法（如 rem、CSS 变量、Tailwind 类名），请以源码的写法为准修改。',
    ],
  },
  image: {
    intro: '请根据下方批注修改截图所对应界面的实现代码：',
    rules: [
      '每条批注的「修改要求」是用户原话，是需要执行的内容；「目标区域」用于确认用户指的是界面上哪一部分。',
      '坐标单位为原图像素，原点在左上角（x 向右、y 向下）；归一化坐标是相对原图宽高的百分比，不受截图分辨率影响。',
      '先结合批注文字与目标区域推断对应的界面组件、布局或资源，在代码库中搜索确认后再修改；无法确定对应代码时，先说明判断依据或提问。',
    ],
  },
};

function renderInstructions(mode: AnnotationMode): string[] {
  const spec = MODE_INSTRUCTIONS[mode];
  return [spec.intro, '', numbered([...spec.rules, ...COMMON_RULES_TAIL])];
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

function formatSourceLocation(ref: WebElementReference): string | undefined {
  const loc = ref.sourceLocation;
  if (!loc) return undefined;
  const linePart = loc.line !== undefined ? `:${loc.line}` : '';
  const colPart = loc.line !== undefined && loc.column !== undefined ? `:${loc.column}` : '';
  const compPart = loc.componentName ? ` · 组件 ${inlineCode(loc.componentName)}` : '';
  const fwPart = loc.framework ? ` · ${loc.framework}` : '';
  return `${inlineCode(`${loc.file}${linePart}${colPart}`)}${compPart}${fwPart}`;
}

function formatPercent(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

function formatAsset(
  assetPath: string | undefined,
  options: FormatBatchOptions,
): string | undefined {
  if (!assetPath) return undefined;
  if (options.draft === 'preview' || assetPath === PENDING_ASSET_PATH) {
    return PENDING_ASSET;
  }
  return inlineCode(assetPath);
}

function renderWebReferenceDetails(
  ref: WebElementReference,
  indent = '',
  includeBreadcrumb = true,
  includeRect = true,
): string[] {
  const out: string[] = [];
  const src = formatSourceLocation(ref);
  if (src) out.push(`${indent}- 源码线索: ${src}`);
  out.push(`${indent}- 选择器: ${inlineCode(ref.selector)}`);
  if (includeBreadcrumb && ref.breadcrumb.length > 0) {
    out.push(`${indent}- 祖先路径: ${inlineCode(ref.breadcrumb.join(' > '))}`);
  }
  const attrs = formatAttributes(ref.attributes);
  if (attrs) out.push(`${indent}- 元素属性: ${inlineCode(attrs)}`);
  if (ref.textPreview) out.push(`${indent}- 文本内容: ${inlineCode(ref.textPreview)}`);
  const styleStr = formatStyles(ref.computedStyles);
  if (styleStr) out.push(`${indent}- 关键样式（计算值）: ${inlineCode(styleStr)}`);
  if (includeRect) {
    out.push(
      `${indent}- 视口位置: x ${ref.rect.x}, y ${ref.rect.y}, 宽 ${ref.rect.w}, 高 ${ref.rect.h}（CSS px）`,
    );
  }
  if (ref.outerHtmlSnippet) {
    out.push(`${indent}- 局部 DOM（已截断/精简）:`);
    out.push('', ...codeBlock(ref.outerHtmlSnippet, 'html', `${indent}  `));
  }
  return out;
}

function renderWebItemLocator(t: WebTarget): string[] {
  const out: string[] = [];
  if (t.selectionRect) {
    const r = t.selectionRect;
    out.push(`- 框选范围: x ${r.x}, y ${r.y}, 宽 ${r.w}, 高 ${r.h}（CSS px）`);
  }

  if (t.references && t.references.length > 1) {
    out.push(`- 包含组件引用（共 ${t.references.length} 个）:`);
    t.references.forEach((ref, idx) => {
      const comp = ref.sourceLocation?.componentName
        ? `组件 ${inlineCode(ref.sourceLocation.componentName)} · `
        : '';
      out.push(`  ${idx + 1}. ${comp}${inlineCode(ref.selector)}`);
      out.push(...renderWebReferenceDetails(ref, '     ', false, true));
    });
    return out;
  }

  out.push(...renderWebReferenceDetails(t));
  return out;
}

function renderImageItemLocator(t: ImageTarget, options: FormatBatchOptions): string[] {
  const out: string[] = [];
  if (t.shape === 'point') {
    out.push(
      `- 点选位置: 像素 (${t.px.x}, ${t.px.y}) · 归一化 (${formatPercent(t.norm.x)}, ${formatPercent(t.norm.y)})`,
    );
  } else {
    out.push(
      `- 框选区域: 像素 x ${t.px.x}, y ${t.px.y}, 宽 ${t.px.w}, 高 ${t.px.h} · 归一化 (${formatPercent(t.norm.x)}, ${formatPercent(t.norm.y)}, ${formatPercent(t.norm.w)}, ${formatPercent(t.norm.h)})`,
    );
    out.push(
      `- 中心点: 像素 (${Math.round(t.px.x + t.px.w / 2)}, ${Math.round(t.px.y + t.px.h / 2)})`,
    );
  }
  const crop = formatAsset(t.cropPath, options);
  if (crop) {
    out.push(`- 局部切片（无标注，按需查看）: ${crop}`);
  }
  return out;
}

export function formatBatchMarkdown(
  batch: AnnotationBatch,
  options: FormatBatchOptions = {},
): string {
  const lines: string[] = [];
  const isWeb = batch.mode === 'web';
  const modeLabel = isWeb ? 'Web 页面' : '界面截图';

  lines.push(`# [point2ai] UI 修改任务 · ${modeLabel} · 共 ${batch.items.length} 条批注`);
  lines.push('');
  lines.push(...renderInstructions(batch.mode));
  lines.push('');

  const assets: string[] = [];

  if (batch.mode === 'web') {
    const ctx = batch.context;
    lines.push(`- 页面: ${ctx.url}${ctx.title ? `（${ctx.title}）` : ''}`);
    lines.push(
      `- 视口: ${ctx.viewport.width}×${ctx.viewport.height} CSS px，DPR ${ctx.viewport.dpr}（下文「视口位置」为拾取时相对视口左上角的 CSS 像素）`,
    );
    const screenshot = formatAsset(ctx.cleanScreenshotPath, options);
    if (screenshot) {
      assets.push(`- 无标注页面截图: ${screenshot}`);
    }
  } else {
    const ctx = batch.context;
    lines.push(`- 来源: ${SOURCE_LABELS[ctx.source]}${ctx.sourceLabel ? `（${ctx.sourceLabel}）` : ''}`);
    lines.push(`- 原图尺寸: ${ctx.width}×${ctx.height} px`);
    const original = formatAsset(ctx.originalImagePath, options);
    if (original) {
      assets.push(`- 无标注原图: ${original}`);
    }
  }

  for (const item of batch.items) {
    lines.push('');
    lines.push(`## 批注 ${item.index}`);
    lines.push('');
    const noteText = item.note.trim();
    if (noteText.length > 0) {
      lines.push('**修改要求：**');
      lines.push('');
      lines.push(...quoteBlock(noteText));
      lines.push('');
      lines.push(isWeb ? '**定位线索：**' : '**目标区域：**');
      lines.push('');
    } else {
      lines.push('**组件引用（无附加修改说明）：**');
      lines.push('');
    }
    if (item.target.kind === 'web') {
      lines.push(...renderWebItemLocator(item.target));
    } else {
      lines.push(...renderImageItemLocator(item.target, options));
    }
  }

  lines.push('');
  lines.push('---');
  lines.push('');
  if (options.draft === 'offline') {
    lines.push('附注：本地 point2ai 服务未运行，本批注未保存，不含图片附件；以上文字信息已足够定位。');
    return lines.join('\n');
  }

  lines.push('**附件与元数据**');
  lines.push('');
  if (assets.length > 0) {
    lines.push(...assets);
    lines.push(
      '- 说明: 以上图片均不含任何标注框线或文字，路径为用户本机文件，仅本地运行且支持图像的 AI 工具可读取；仅在需要判断配色、对齐等视觉细节时查看，文字线索足够时无需读取。',
    );
  }
  if (options.draft === 'preview') {
    lines.push('- 批次: 尚未提交（提交后生成批次 ID）');
  } else {
    lines.push(
      `- 批次: ${inlineCode(batch.id)} · 状态 ${batch.status} · 创建于 ${batch.createdAt}`,
    );
    if (batch.status === 'open' && options.resolveHint !== null) {
      const hint =
        options.resolveHint ??
        `修改完成后，如可用请调用 MCP 工具 \`point2ai_resolve_batch\`（id: ${inlineCode(batch.id)}）或执行 \`point2ai resolve ${batch.id}\` 标记为已处理。`;
      lines.push(`- 闭环: ${hint}`);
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
    const firstNote = (s.previewNotes[0] ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
    const target = s.targetLabel.replace(/\|/g, '\\|');
    lines.push(
      `| \`${s.id}\` | ${s.mode} | ${s.status} | ${s.itemCount} | ${target} | ${firstNote} |`,
    );
  }
  return lines.join('\n');
}
