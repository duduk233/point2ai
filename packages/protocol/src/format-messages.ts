import type { Locale } from './locale.js';
import type { ImageSourceKind } from './types.js';

interface InstructionText {
  intro: string;
  rules: readonly string[];
}

/** Every sentence of the generated prompt. Both languages must carry the same instructions. */
export interface FormatMessages {
  title: (mode: 'web' | 'image', count: number) => string;
  web: InstructionText;
  image: InstructionText;
  /** Image batches pasted as plain text carry no index image or crops to point at. */
  imageTextOnly: InstructionText;
  commonRules: readonly string[];

  page: (url: string, title: string) => string;
  viewport: (size: string, dpr: number) => string;
  source: (kind: ImageSourceKind, label: string) => string;
  imageSize: (size: string) => string;
  indexImage: (count: number, asset: string) => string;
  originalImage: (asset: string) => string;

  item: (index: number) => string;
  request: string;
  heading: {
    locator: string;
    locatorMove: string;
    region: string;
    regionMove: string;
    moveOnly: string;
    referenceOnly: string;
  };

  componentOnly: (name: string, framework: string) => string;
  component: (name: string) => string;
  sourceHint: (value: string) => string;
  scope: (steps: string) => string;
  selector: (value: string) => string;
  ancestors: (value: string) => string;
  attributes: (value: string) => string;
  text: (value: string) => string;
  styles: (value: string) => string;
  rect: (x: number, y: number, w: number, h: number) => string;
  dom: string;
  container: (shared: boolean, value: string) => string;
  layout: (value: string) => string;
  gap: (from: number, to: number, axis: 'x' | 'y', px: number) => string;
  gaps: (list: string[]) => string;
  selection: (x: number, y: number, w: number, h: number) => string;
  references: (count: number) => string;
  arrow: (path: string, delta: string, unit: string, direction: string) => string;
  arrowDestination: (selector: string) => string;

  crop: (shape: 'point' | 'arrow' | 'box', asset: string) => string;
  point: (px: string, norm: string) => string;
  box: (px: string, w: number, h: number, norm: string) => string;
  normalized: (value: string) => string;

  footer: string;
  screenshot: (asset: string) => string;
  screenshotNote: string;
  imageNote: string;
  batch: (id: string, status: string, createdAt: string) => string;
  resolve: (id: string, codeId: string) => string;
  loop: (hint: string) => string;

  emptyList: string;
  listHeader: string;
  summary: {
    move: (target: string, direction: string) => string;
    component: (name: string) => string;
    element: (selector: string) => string;
    arrow: (direction: string) => string;
    position: string;
  };
}

const zhCoordinates =
  '坐标约定：原点在左上角（x 向右、y 向下），单位为原图像素；框选采用 `[x1, y1, x2, y2]`（左上角与右下角），箭头移位采用 `起点 (x1, y1) → 终点 (x2, y2)` 与位移 `(Δx, Δy)`（起点指向待移动的元素，终点指向目标新位置），均附相对原图宽高的归一化百分比。';
const zhImageIntro = '请根据下方批注处理图像中的指定区域（如修改对应界面代码、调整设计稿或局部修图）：';

const zh: FormatMessages = {
  title: (mode, count) =>
    `# [point2ai] UI 修改任务 · ${mode === 'web' ? 'Web 页面' : '界面截图'} · 共 ${count} 条批注`,
  web: {
    intro: '请根据下方批注修改当前项目中对应页面的前端源码：',
    rules: [
      '每条批注的「修改要求」是用户原话（其中 `#N` 或「批注 N」指本批次的第 N 条批注）；「定位线索」仅用于找到对应代码。',
      '定位优先级：源码线索 → 选择器 / 局部 DOM / 文本内容 → 关键样式。源码线索来自运行时推断，修改前请先打开文件核实；不要依据坐标猜测代码位置。',
      '「关键样式」是浏览器计算后的最终值，不一定等于源码中的写法（如 rem、CSS 变量、Tailwind 类名），请以源码的写法为准修改。',
    ],
  },
  image: {
    intro: zhImageIntro,
    rules: [
      '每条批注的「修改要求」是用户原话（其中 `#N` 或「批注 N」指本批次的第 N 条批注，与全局索引图编号、`item-N.png` 一一对应）；「目标区域」用于定位画面位置。',
      '定位顺序：若支持读图，请先看「全局索引图」把握各编号在整图中的位置与相互关系，再看对应「局部切片」（含周边上下文、无标注）确认目标细节；涉及精确配色或像素级修图时对照「无标注原图」。',
      zhCoordinates,
      '若任务是修改界面代码，请结合切片画面特征与批注文字在代码库中检索确认对应实现后再修改；无法确定对应代码时，先说明判断依据或提问，不要盲猜。',
    ],
  },
  imageTextOnly: {
    intro: zhImageIntro,
    rules: [
      '每条批注的「修改要求」是用户原话（其中 `#N` 或「批注 N」指本批次的第 N 条批注）；「目标区域」用于定位画面位置。',
      '以下只有文字与坐标，不含图片。请对照用户另外附上的截图定位；若没有收到截图，请先向用户索取。',
      zhCoordinates,
      '若任务是修改界面代码，请结合截图画面特征与批注文字在代码库中检索确认对应实现后再修改；无法确定对应代码时，先说明判断依据或提问，不要盲猜。',
    ],
  },
  commonRules: [
    '修改范围默认仅限批注所指目标；仅当用户原话明确提到「所有」「统一」「全局」时才扩大范围。若定位到共享组件或公共样式，请判断应仅改当前实例还是修改公共定义，并在回复中说明。',
    '只改动批注涉及的部分，不要顺带重构或调整无关代码与样式；若某条批注含义不明确，先说明你的理解或提问，再动手。',
    '完成后按批注编号简要列出：修改了哪些文件或区域、做了什么改动。',
  ],

  page: (url, title) => `- 页面: ${url}${title ? `（${title}）` : ''}`,
  viewport: (size, dpr) =>
    `- 视口: ${size} CSS px，DPR ${dpr}（下文坐标均以页面视口左上角为原点，负值或超出视口表示已滚出可见区）`,
  source: (kind, label) =>
    `- 来源: ${{ capture: '系统截图', paste: '剪贴板粘贴', file: '本地图片' }[kind]}${label ? `（${label}）` : ''}`,
  imageSize: (size) => `- 原图尺寸: ${size} px`,
  indexImage: (count, asset) => `- 全局索引图（标有 #1…#${count} 位置，建议先看）: ${asset}`,
  originalImage: (asset) => `- 无标注原图: ${asset}`,

  item: (index) => `## 批注 ${index}`,
  request: '**修改要求：**',
  heading: {
    locator: '**定位线索：**',
    locatorMove: '**定位线索（含箭头移位）：**',
    region: '**目标区域：**',
    regionMove: '**目标区域（箭头移位）：**',
    moveOnly: '**位置调整（将箭头起点处的目标元素移动至箭头终点位置）：**',
    referenceOnly: '**组件引用（无附加修改说明）：**',
  },

  componentOnly: (name, framework) =>
    `组件 ${name}${framework}（未取得文件路径，请按组件名检索）`,
  component: (name) => `组件 ${name}`,
  sourceHint: (value) => `- 源码线索: ${value}`,
  scope: (steps) => `- 所在边界: ${steps}（以下选择器需在其内部查询）`,
  selector: (value) => `- 选择器: ${value}`,
  ancestors: (value) => `- 祖先路径: ${value}`,
  attributes: (value) => `- 元素属性: ${value}`,
  text: (value) => `- 文本内容: ${value}`,
  styles: (value) => `- 关键样式（计算值）: ${value}`,
  rect: (x, y, w, h) => `- 视口位置: x ${x}, y ${y}, 宽 ${w}, 高 ${h}（CSS px）`,
  dom: '- 局部 DOM（已截断/精简）:',
  container: (shared, value) => `- ${shared ? '共同父容器' : '父容器'}: ${value}`,
  layout: (value) => `布局 ${value}`,
  gap: (from, to, axis, px) => `${from}→${to} ${axis === 'x' ? '水平' : '垂直'} ${px}`,
  gaps: (list) => `- 当前相邻间距（CSS px）: ${list.join('，')}`,
  selection: (x, y, w, h) => `- 框选范围: x ${x}, y ${y}, 宽 ${w}, 高 ${h}（CSS px）`,
  references: (count) => `- 包含组件引用（共 ${count} 个）:`,
  arrow: (path, delta, unit, direction) =>
    `- 箭头移位（起点 → 终点）: \`${path}\` ${unit} · 位移 \`${delta}\` ${unit}（${direction}）`,
  arrowDestination: (selector) => `- 箭头终点处参考元素: ${selector}`,

  crop: (shape, asset) =>
    `- ${
      {
        point: '局部切片（点击处周边上下文，无标注）',
        arrow: '局部切片（覆盖箭头起点至终点及周边上下文，无标注）',
        box: '局部切片（含周边上下文，无标注）',
      }[shape]
    }: ${asset}`,
  point: (px, norm) => `- 点选坐标: \`${px}\` px · ${norm}`,
  box: (px, w, h, norm) => `- 框选坐标: \`${px}\` px（宽 ${w}×高 ${h}）· ${norm}`,
  normalized: (value) => `归一化 \`${value}\``,

  footer: '**附件与元数据**',
  screenshot: (asset) => `- 无标注页面截图: ${asset}`,
  screenshotNote:
    '- 说明: 以上图片不含任何标注框线或文字，路径为用户本机文件；仅在需要判断配色、对齐等视觉细节时查看，文字线索足够时无需读取。',
  imageNote:
    '- 图像读取: 上方路径为用户本机文件（全局索引图含编号标记，局部切片与原图均为 100% 干净像素）；支持读图的本地 AI 工具可直接读取，或调用 MCP 工具 `point2ai_get_image` 按需获取（`kind: "index"` / `"crop"` / `"original"`）。',
  batch: (id, status, createdAt) => `- 批次: ${id} · 状态 ${status} · 创建于 ${createdAt}`,
  resolve: (id, codeId) =>
    `修改完成后，如可用请调用 MCP 工具 \`point2ai_resolve_batch\`（id: ${codeId}）或执行 \`point2ai resolve ${id}\` 标记为已处理。`,
  loop: (hint) => `- 闭环: ${hint}`,

  emptyList: '暂无批注记录。',
  listHeader: '| ID | 模式 | 状态 | 条数 | 目标 | 首条批注 |',
  summary: {
    move: (target, direction) => `移位 ${target}（${direction}）`,
    component: (name) => `引用组件 ${name}`,
    element: (selector) => `引用 ${selector}`,
    arrow: (direction) => `箭头移位（${direction}）`,
    position: '位置标注',
  },
};

const enCoordinates =
  'Coordinates: the origin is the top-left corner (x grows right, y grows down) in original image pixels. Boxes are `[x1, y1, x2, y2]` (top-left and bottom-right corners). Arrows are `from (x1, y1) → to (x2, y2)` with an offset `(Δx, Δy)`; the start marks the element to move and the end marks its new position. Percentages are relative to the original image size.';
const enImageIntro =
  'Work on the marked regions of the image below (change the matching UI code, adjust the design, or retouch the image), following these annotations:';

const en: FormatMessages = {
  title: (mode, count) =>
    `# [point2ai] UI change request · ${mode === 'web' ? 'Web page' : 'Screenshot'} · ${count} annotation${count === 1 ? '' : 's'}`,
  web: {
    intro: 'Change the front-end source of this page in the current project, following these annotations:',
    rules: [
      '"Request" quotes the user verbatim (`#N` or "annotation N" means the Nth annotation in this batch). "Location hints" only help you find the code.',
      'Locate code in this order: source hint → selector / DOM snippet / text → key styles. Source hints are inferred at runtime, so open the file and verify before editing. Do not guess code from coordinates.',
      '"Key styles" are the values the browser computed. The source may express them differently (rem, CSS variables, Tailwind classes); follow the conventions used in the source.',
    ],
  },
  image: {
    intro: enImageIntro,
    rules: [
      '"Request" quotes the user verbatim (`#N` or "annotation N" means the Nth annotation in this batch, matching the numbers in the index image and `item-N.png`). "Target region" tells you where it is.',
      'If you can read images, start with the index image to see where each number sits and how they relate, then open the matching crop (unmarked, with surrounding context) for detail. Compare against the unmarked original when exact colors or pixels matter.',
      enCoordinates,
      'If the task is to change UI code, use what the crop shows and the wording of the annotation to find the implementation in the codebase before editing. If you cannot tell which code it is, explain your reasoning or ask; do not guess.',
    ],
  },
  imageTextOnly: {
    intro: enImageIntro,
    rules: [
      '"Request" quotes the user verbatim (`#N` or "annotation N" means the Nth annotation in this batch). "Target region" tells you where it is.',
      'This text contains only words and coordinates, no images. Match it against the screenshot the user attached separately; if there is none, ask for it first.',
      enCoordinates,
      'If the task is to change UI code, use what the screenshot shows and the wording of the annotation to find the implementation in the codebase before editing. If you cannot tell which code it is, explain your reasoning or ask; do not guess.',
    ],
  },
  commonRules: [
    'Change only what the annotation points at. Widen the scope only when the user explicitly says "all", "everywhere" or "global". If the target turns out to be a shared component or style, decide whether to change this instance or the shared definition, and say which you chose.',
    'Touch only what the annotations cover; do not refactor or restyle unrelated code. If an annotation is ambiguous, state your interpretation or ask before editing.',
    'When done, list briefly by annotation number which files or regions you changed and how.',
  ],

  page: (url, title) => `- Page: ${url}${title ? ` (${title})` : ''}`,
  viewport: (size, dpr) =>
    `- Viewport: ${size} CSS px, DPR ${dpr} (all coordinates below start at the top-left of the page viewport; negative or larger values are scrolled out of view)`,
  source: (kind, label) =>
    `- Source: ${{ capture: 'screen capture', paste: 'pasted from clipboard', file: 'local image' }[kind]}${label ? ` (${label})` : ''}`,
  imageSize: (size) => `- Original size: ${size} px`,
  indexImage: (count, asset) => `- Index image (positions #1…#${count}, look at this first): ${asset}`,
  originalImage: (asset) => `- Unmarked original: ${asset}`,

  item: (index) => `## Annotation ${index}`,
  request: '**Request:**',
  heading: {
    locator: '**Location hints:**',
    locatorMove: '**Location hints (with move arrow):**',
    region: '**Target region:**',
    regionMove: '**Target region (move arrow):**',
    moveOnly: '**Move (take the element at the start of the arrow to the end of the arrow):**',
    referenceOnly: '**Component reference (no request text):**',
  },

  componentOnly: (name, framework) =>
    `component ${name}${framework} (file path unavailable, search by component name)`,
  component: (name) => `component ${name}`,
  sourceHint: (value) => `- Source hint: ${value}`,
  scope: (steps) => `- Inside: ${steps} (the selectors below resolve within it)`,
  selector: (value) => `- Selector: ${value}`,
  ancestors: (value) => `- Ancestors: ${value}`,
  attributes: (value) => `- Attributes: ${value}`,
  text: (value) => `- Text: ${value}`,
  styles: (value) => `- Key styles (computed): ${value}`,
  rect: (x, y, w, h) => `- Viewport position: x ${x}, y ${y}, width ${w}, height ${h} (CSS px)`,
  dom: '- DOM snippet (trimmed):',
  container: (shared, value) => `- ${shared ? 'Common parent' : 'Parent'}: ${value}`,
  layout: (value) => `layout ${value}`,
  gap: (from, to, axis, px) => `${from}→${to} ${axis === 'x' ? 'horizontal' : 'vertical'} ${px}`,
  gaps: (list) => `- Current gaps between neighbors (CSS px): ${list.join(', ')}`,
  selection: (x, y, w, h) => `- Selected area: x ${x}, y ${y}, width ${w}, height ${h} (CSS px)`,
  references: (count) => `- Referenced components (${count}):`,
  arrow: (path, delta, unit, direction) =>
    `- Move arrow (from → to): \`${path}\` ${unit} · offset \`${delta}\` ${unit} (${direction})`,
  arrowDestination: (selector) => `- Element at the end of the arrow: ${selector}`,

  crop: (shape, asset) =>
    `- ${
      {
        point: 'Crop (context around the click, unmarked)',
        arrow: 'Crop (from start to end of the arrow with context, unmarked)',
        box: 'Crop (with surrounding context, unmarked)',
      }[shape]
    }: ${asset}`,
  point: (px, norm) => `- Point: \`${px}\` px · ${norm}`,
  box: (px, w, h, norm) => `- Box: \`${px}\` px (${w}×${h}) · ${norm}`,
  normalized: (value) => `normalized \`${value}\``,

  footer: '**Attachments and metadata**',
  screenshot: (asset) => `- Unmarked page screenshot: ${asset}`,
  screenshotNote:
    '- Note: the image has no annotation marks and is a file on the user\'s machine. Open it only to judge visual details such as color or alignment; skip it when the text hints are enough.',
  imageNote:
    '- Reading images: the paths above are files on the user\'s machine (the index image carries number marks; crops and the original are untouched). Local AI tools that can read images may open them directly, or call the MCP tool `point2ai_get_image` (`kind: "index"` / `"crop"` / `"original"`).',
  batch: (id, status, createdAt) => `- Batch: ${id} · status ${status} · created ${createdAt}`,
  resolve: (id, codeId) =>
    `When finished, call the MCP tool \`point2ai_resolve_batch\` (id: ${codeId}) if available, or run \`point2ai resolve ${id}\`, to mark this batch as done.`,
  loop: (hint) => `- Follow-up: ${hint}`,

  emptyList: 'No annotations yet.',
  listHeader: '| ID | Mode | Status | Items | Target | First note |',
  summary: {
    move: (target, direction) => `Move ${target} (${direction})`,
    component: (name) => `Reference to ${name}`,
    element: (selector) => `Reference to ${selector}`,
    arrow: (direction) => `Move arrow (${direction})`,
    position: 'Position mark',
  },
};

export const FORMAT_MESSAGES: Record<Locale, FormatMessages> = { zh, en };
