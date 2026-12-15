import { PENDING_ASSET_PATH } from './draft.js';
import { describeDisplacement } from './geometry.js';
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
  '修改范围默认仅限批注所指目标；仅当用户原话明确提到「所有」「统一」「全局」时才扩大范围。若定位到共享组件或公共样式，请判断应仅改当前实例还是修改公共定义，并在回复中说明。',
  '只改动批注涉及的部分，不要顺带重构或调整无关代码与样式；若某条批注含义不明确，先说明你的理解或提问，再动手。',
  '完成后按批注编号简要列出：修改了哪些文件或区域、做了什么改动。',
] as const;

const MODE_INSTRUCTIONS: Record<AnnotationMode, { intro: string; rules: readonly string[] }> = {
  web: {
    intro: '请根据下方批注修改当前项目中对应页面的前端源码：',
    rules: [
      '每条批注的「修改要求」是用户原话（其中 `#N` 或「批注 N」指本批次的第 N 条批注）；「定位线索」仅用于找到对应代码。',
      '定位优先级：源码线索 → 选择器 / 局部 DOM / 文本内容 → 关键样式。源码线索来自运行时推断，修改前请先打开文件核实；不要依据坐标猜测代码位置。',
      '「关键样式」是浏览器计算后的最终值，不一定等于源码中的写法（如 rem、CSS 变量、Tailwind 类名），请以源码的写法为准修改。',
    ],
  },
  image: {
    intro: '请根据下方批注处理图像中的指定区域（如修改对应界面代码、调整设计稿或局部修图）：',
    rules: [
      '每条批注的「修改要求」是用户原话（其中 `#N` 或「批注 N」指本批次的第 N 条批注，与全局索引图编号、`item-N.png` 一一对应）；「目标区域」用于定位画面位置。',
      '定位顺序：若支持读图，请先看「全局索引图」把握各编号在整图中的位置与相互关系，再看对应「局部切片」（含周边上下文、无标注）确认目标细节；涉及精确配色或像素级修图时对照「无标注原图」。',
      '坐标约定：原点在左上角（x 向右、y 向下），单位为原图像素；框选采用 `[x1, y1, x2, y2]`（左上角与右下角），箭头移位采用 `起点 (x1, y1) → 终点 (x2, y2)` 与位移 `(Δx, Δy)`（起点指向待移动的元素，终点指向目标新位置），均附相对原图宽高的归一化百分比。',
      '若任务是修改界面代码，请结合切片画面特征与批注文字在代码库中检索确认对应实现后再修改；无法确定对应代码时，先说明判断依据或提问，不要盲猜。',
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
  if (!assetPath || options.draft === 'offline') return undefined;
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
  if (t.move) {
    const dx = Math.round(t.move.to.x - t.move.from.x);
    const dy = Math.round(t.move.to.y - t.move.from.y);
    const dir = describeDisplacement(t.move.from, t.move.to, 'CSS px');
    out.push(
      `- 箭头移位（起点 → 终点）: \`(${t.move.from.x}, ${t.move.from.y}) → (${t.move.to.x}, ${t.move.to.y})\` CSS px · 位移 \`Δx ${formatSigned(dx)}, Δy ${formatSigned(dy)}\` CSS px（${dir}）`,
    );
    if (t.move.destinationSelector && t.move.destinationSelector !== t.selector) {
      out.push(`- 箭头终点处参考元素: ${inlineCode(t.move.destinationSelector)}`);
    }
  }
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

function renderImageItemLocator(
  t: ImageTarget,
  imageSize: { width: number; height: number },
  options: FormatBatchOptions,
): string[] {
  const out: string[] = [];
  const crop = formatAsset(t.cropPath, options);
  if (crop) {
    const cropLabel =
      t.shape === 'point'
        ? '局部切片（点击处周边上下文，无标注）'
        : t.shape === 'arrow'
          ? '局部切片（覆盖箭头起点至终点及周边上下文，无标注）'
          : '局部切片（含周边上下文，无标注）';
    out.push(`- ${cropLabel}: ${crop}`);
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
    const dir = describeDisplacement(arrow.from, arrow.to);
    const nfx = formatPercent(safeW > 0 ? arrow.from.x / safeW : t.norm.x);
    const nfy = formatPercent(safeH > 0 ? arrow.from.y / safeH : t.norm.y);
    const ntx = formatPercent(safeW > 0 ? arrow.to.x / safeW : t.norm.x + t.norm.w);
    const nty = formatPercent(safeH > 0 ? arrow.to.y / safeH : t.norm.y + t.norm.h);
    out.push(
      `- 箭头移位（起点 → 终点）: \`(${arrow.from.x}, ${arrow.from.y}) → (${arrow.to.x}, ${arrow.to.y})\` px · 位移 \`Δx ${formatSigned(dx)}, Δy ${formatSigned(dy)}\` px（${dir}）· 归一化 \`(${nfx}, ${nfy}) → (${ntx}, ${nty})\``,
    );
  } else if (t.shape === 'point') {
    const nx = formatPercent(safeW > 0 ? t.px.x / safeW : t.norm.x);
    const ny = formatPercent(safeH > 0 ? t.px.y / safeH : t.norm.y);
    out.push(`- 点选坐标: \`(${t.px.x}, ${t.px.y})\` px · 归一化 \`(${nx}, ${ny})\``);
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
      `- 框选坐标: \`[${x1}, ${y1}, ${x2}, ${y2}]\` px（宽 ${t.px.w}×高 ${t.px.h}）· 归一化 \`[${nx1}, ${ny1}, ${nx2}, ${ny2}]\``,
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
  const modeLabel = isWeb ? 'Web 页面' : '界面截图';

  lines.push(`# [point2ai] UI 修改任务 · ${modeLabel} · 共 ${batch.items.length} 条批注`);
  lines.push('');
  lines.push(...renderInstructions(batch.mode));
  lines.push('');

  const webFooterAssets: string[] = [];
  let hasImageModeAssets = false;

  if (batch.mode === 'web') {
    const ctx = batch.context;
    lines.push(`- 页面: ${ctx.url}${ctx.title ? `（${ctx.title}）` : ''}`);
    lines.push(
      `- 视口: ${ctx.viewport.width}×${ctx.viewport.height} CSS px，DPR ${ctx.viewport.dpr}（下文「视口位置」为拾取时相对视口左上角的 CSS 像素）`,
    );
    const screenshot = formatAsset(ctx.cleanScreenshotPath, options);
    if (screenshot) {
      webFooterAssets.push(`- 无标注页面截图: ${screenshot}`);
    }
  } else {
    const ctx = batch.context;
    lines.push(`- 来源: ${SOURCE_LABELS[ctx.source]}${ctx.sourceLabel ? `（${ctx.sourceLabel}）` : ''}`);
    lines.push(`- 原图尺寸: ${ctx.width}×${ctx.height} px`);
    const indexImage = formatAsset(ctx.indexImagePath, options);
    if (indexImage) {
      lines.push(`- 全局索引图（标有 #1…#${batch.items.length} 位置，建议先看）: ${indexImage}`);
      hasImageModeAssets = true;
    }
    const original = formatAsset(ctx.originalImagePath, options);
    if (original) {
      lines.push(`- 无标注原图: ${original}`);
      hasImageModeAssets = true;
    }
  }

  for (const item of batch.items) {
    lines.push('');
    lines.push(`## 批注 ${item.index}`);
    lines.push('');
    const noteText = item.note.trim();
    const isMoveItem =
      (item.target.kind === 'image' && item.target.shape === 'arrow') ||
      (item.target.kind === 'web' && Boolean(item.target.move));
    if (noteText.length > 0) {
      lines.push('**修改要求：**');
      lines.push('');
      lines.push(...quoteBlock(noteText));
      lines.push('');
      lines.push(
        isWeb
          ? isMoveItem
            ? '**定位线索（含箭头移位）：**'
            : '**定位线索：**'
          : isMoveItem
            ? '**目标区域（箭头移位）：**'
            : '**目标区域：**',
      );
      lines.push('');
    } else if (isMoveItem) {
      lines.push('**位置调整（将箭头起点处的目标元素移动至箭头终点位置）：**');
      lines.push('');
    } else {
      lines.push('**组件引用（无附加修改说明）：**');
      lines.push('');
    }
    if (item.target.kind === 'web') {
      lines.push(...renderWebItemLocator(item.target));
    } else {
      const imageSize =
        batch.mode === 'image'
          ? { width: batch.context.width, height: batch.context.height }
          : { width: 0, height: 0 };
      if (formatAsset(item.target.cropPath, options)) {
        hasImageModeAssets = true;
      }
      lines.push(...renderImageItemLocator(item.target, imageSize, options));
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
  if (webFooterAssets.length > 0) {
    lines.push(...webFooterAssets);
    lines.push(
      '- 说明: 以上图片不含任何标注框线或文字，路径为用户本机文件；仅在需要判断配色、对齐等视觉细节时查看，文字线索足够时无需读取。',
    );
  } else if (hasImageModeAssets) {
    lines.push(
      '- 图像读取: 上方路径为用户本机文件（全局索引图含编号标记，局部切片与原图均为 100% 干净像素）；支持读图的本地 AI 工具可直接读取，或调用 MCP 工具 `point2ai_get_image` 按需获取（`kind: "index"` / `"crop"` / `"original"`）。',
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
