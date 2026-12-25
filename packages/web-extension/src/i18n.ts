import { isLocale, resolveLocale, type Locale } from '@point2ai/protocol';
import { STORAGE_KEYS } from './messages.js';

const zh = {
  // Popup
  statusChecking: '检测中…',
  statusOnline: '本地服务已就绪',
  statusCopyMode: '复制模式',
  statusBroken: (status: string) => `本地服务异常 (${status})`,
  openCount: (count: number) => `待处理 ${count} 批`,
  startPicking: '开启页面拾取',
  openWorkbench: '打开工作台 / 图像批注',
  offlineHint:
    '现在就能用：批注后点「复制」，粘贴给 AI。启动本地服务后，还会附上截图、保存历史，AI 也能通过 MCP 直接读取：',
  copyStartCommand: '复制启动命令',
  copied: '已复制',
  copiedStartCommand: '已复制启动命令到剪贴板',
  copyCommandFailed: '无法自动复制，请手动复制上方命令',
  recheck: '重新检测',
  advanced: '高级设置',
  portLabel: '本地服务端口',
  save: '保存',
  portInvalid: '请输入 1–65535 之间的有效端口号',
  portSaved: (port: number) => `已保存端口 :${port}`,
  workbenchNeedsHub: '工作台由本地服务提供，请先运行上方的启动命令',
  languageLabel: '语言',
  languageAuto: '跟随浏览器',
  webMcpLabel: '允许网页内的 AI 工具访问批注（WebMCP，实验性）',
  webMcpHint: '开启后，你打开的网页自身的脚本也能读到批注内容，请只在信任的页面使用。',
  webMcpChanged: (on: boolean) => `已${on ? '开启' : '关闭'}，刷新网页后生效`,

  // Context menus and errors
  menuAnnotatePage: '框选 / 批注当前页面',
  menuAnnotateElement: '批注此元素',
  noActiveTab: '未找到可用标签页',
  restrictedPage: '当前系统页面不支持脚本拾取，请切换到普通网页或使用「图像批注」',
  pickerFailed: '无法在当前标签页启动拾取器',

  // Popover
  popoverLabel: 'point2ai 批注',
  parentTitle: '选中外层父组件',
  parent: '↑ 父级',
  notePlaceholder: '输入修改要求（Enter 确认并收起；也可留空直接按 Enter 仅引用组件）…',
  delete: '删除',
  cancel: '取消',
  confirm: '确认 (Enter)',
  confirmMove: '确认移位 (Enter)',
  confirmReference: '仅引用 (Enter)',
  removeReference: '移除此组件引用',
  referencedCount: (count: number) => `框选 ${count} 个组件引用`,
  component: (name: string) => `组件 ${name}`,
  crossOriginFrame: '跨域 iframe，只能选中整个框，无法选中里面的元素',

  // List
  listLabel: '批注清单',
  listHint: '已添加批注（点击条目可重新展开编辑）',
  clearAll: '清空全部',
  deleteItem: '删除此条',
  movedBy: (direction: string) => `移位（${direction}）`,
  referenceOnly: '（仅引用组件）',
  noteMissing: '（待补充修改说明）',
  listReferences: (count: number, selector: string) => `已引用 ${count} 个组件 · ${selector}`,
  pinMove: (direction: string) => `移位 · ${direction}`,
  pinReference: (target: string) => `仅引用 · ${target}`,
  componentCount: (count: number) => `${count} 个组件`,

  // Toolbar
  toolbarLabel: 'point2ai 工具栏',
  dragToolbar: '拖拽移动工具栏',
  modeLabel: '拾取模式',
  modeBox: '框选',
  modeBoxTitle: '框选区域或点击元素 (B)',
  modeArrow: '箭头',
  modeArrowTitle: '从元素按住拖箭头至新位置 (A)',
  modeElement: '点选',
  modeElementTitle: '点击页面元素 (P)',
  restoreTitle: '找回上一次复制、提交或清空前的批注',
  restore: (count: number) => `找回上次 ${count} 条`,
  itemCount: (count: number) => `已标 ${count} 条 ▾`,
  preview: '预览',
  submit: '提交',
  copy: '复制',
  working: '处理中…',
  submitTitle: '保存到本地服务并复制，AI 可通过 MCP 读取',
  copyTitle: '复制提示词，粘贴给 AI 即可',
  more: '更多操作',
  exitTitle: '退出批注 (Esc / 双击 Esc 立即退出)',
  moreLabel: '更多批注操作',
  screenshotTitle: '截图由本地服务保存，不含任何标注痕迹',
  attachScreenshot: '提交时附带页面截图',
  copyAndContinue: '复制提示词，继续批注',
  clearAnnotations: '清空全部批注',
  moreHint: '按住 Space 透视原页 · 双击 Esc 立即退出',

  // Preview
  previewTitle: '预览发给 AI 的提示词',
  previewSubOnline: '复制得到的就是下面的文字；提交时还会附上截图路径和批次编号',
  previewSubOffline: '复制后直接粘贴给 AI 即可',
  tabPrompt: 'AI 提示词',
  tabSummary: '批注核对',
  back: '返回继续标',
  copyPrompt: '复制提示词',
  previewReferences: (count: number, selector: string, size: string) =>
    `引用 ${count} 个组件 · ${selector} · ${size}`,

  // Dragging
  dragArrow: (direction: string) => `箭头移位 · ${direction}`,
  dragHits: (count: number) => `命中 ${count} 个组件`,

  // Snackbars
  pickContextTarget: '请点一下要批注的元素。此页面之后再用右键菜单，会直接选中它',
  parked: (count: number) => `已暂存 ${count} 条批注，按快捷键可继续编辑`,
  arrowTooShort: '请从待移动元素按住拖拽至目标位置画出移位箭头',
  arrowNoSource: '箭头起点未命中可移动的网页元素',
  regionEmpty: '框选区域内未命中可引用的网页元素',
  cleared: '已清空批注',
  undo: '撤销',
  needItemToPreview: '请先完成至少一条批注再预览',
  needItemToCopy: '请先完成至少一条批注再复制',
  needItemToSubmit: '请先框选区域或点击页面元素',
  copiedItems: (count: number) => `已复制 ${count} 条批注，可以粘贴给 AI 了`,
  copyBlocked: '浏览器不允许写入剪贴板，请在预览里手动复制',
  continueEditing: '继续编辑',
  hubBroken: (error: string) => `本地服务异常（${error}）`,
  hubGone: '本地服务已断开',
  submitFailed: (error: string) => `提交失败（${error}）`,
  submitted: (count: number, copied: boolean) =>
    `已提交 ${count} 条批注${copied ? '，并复制到剪贴板' : ''}`,
  screenshotFailed: '（页面截图失败，未附带）',
  afterProblem: (problem: string, outcome: string) => `${problem}。${outcome}`,

  // AI overlays
  aiKind: {
    changed: 'AI 已修改',
    question: 'AI 待确认',
    warning: 'AI 提醒',
    highlight: 'AI 高亮',
    info: 'AI 说明',
  },
  aiOverlayTitle: 'AI 视觉标注',
  aiOverlayCount: (matched: number, total: number) => `${matched}/${total} 处`,
  aiNext: '定位下一处',
  aiClear: '清除',
  replyPlaceholder: '直接回复 Agent…',
  replySend: '回传',
  replySending: '发送中…',
  replySent: '已回传',
  replyRetry: '重试',
  replyNote: (label: string, text: string) => `[回复 AI 标注 "${label}"] ${text}`,
  replyDelivered: (id: string) => `✓ 已回传给 Agent (${id})`,
  replyCopied: '✓ 本地服务未启动，已复制回复，请粘贴给 AI',
  replyFailed: '回传失败且无法写入剪贴板',
};

export type Messages = typeof zh;

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

const en: Messages = {
  statusChecking: 'Checking…',
  statusOnline: 'Local service ready',
  statusCopyMode: 'Copy mode',
  statusBroken: (status) => `Local service error (${status})`,
  openCount: (count) => `${count} open`,
  startPicking: 'Annotate this page',
  openWorkbench: 'Open workbench / image canvas',
  offlineHint:
    'Ready to use: annotate, click Copy, paste into your AI tool. With the local service running you also get screenshots, history, and direct access for AI tools over MCP:',
  copyStartCommand: 'Copy command',
  copied: 'Copied',
  copiedStartCommand: 'Start command copied',
  copyCommandFailed: 'Could not copy. Please copy the command above by hand',
  recheck: 'Check again',
  advanced: 'Advanced',
  portLabel: 'Local service port',
  save: 'Save',
  portInvalid: 'Enter a port between 1 and 65535',
  portSaved: (port) => `Port :${port} saved`,
  workbenchNeedsHub: 'The workbench is served by the local service. Run the command above first',
  languageLabel: 'Language',
  languageAuto: 'Same as browser',
  webMcpLabel: 'Let AI tools inside web pages read annotations (WebMCP, experimental)',
  webMcpHint:
    "When this is on, scripts of the pages you open can read your annotations too. Use it only on pages you trust.",
  webMcpChanged: (on) => `Turned ${on ? 'on' : 'off'}. Reload the page to apply`,

  menuAnnotatePage: 'Annotate this page',
  menuAnnotateElement: 'Annotate this element',
  noActiveTab: 'No usable tab found',
  restrictedPage:
    'The browser does not allow annotating this page. Switch to a regular web page, or use the image canvas',
  pickerFailed: 'Could not start the picker in this tab',

  popoverLabel: 'point2ai annotation',
  parentTitle: 'Select the enclosing component',
  parent: '↑ Parent',
  notePlaceholder: 'Describe the change (Enter to confirm, or leave empty to just reference it)…',
  delete: 'Delete',
  cancel: 'Cancel',
  confirm: 'Confirm (Enter)',
  confirmMove: 'Confirm move (Enter)',
  confirmReference: 'Reference only (Enter)',
  removeReference: 'Remove this component',
  referencedCount: (count) => `${plural(count, 'component')} selected`,
  component: (name) => `Component ${name}`,
  crossOriginFrame: 'Cross-origin iframe: only the whole frame can be selected, not what is inside',

  listLabel: 'Annotations',
  listHint: 'Annotations (click one to edit it)',
  clearAll: 'Clear all',
  deleteItem: 'Delete this annotation',
  movedBy: (direction) => `Move (${direction})`,
  referenceOnly: '(reference only)',
  noteMissing: '(no description yet)',
  listReferences: (count, selector) => `${plural(count, 'component')} · ${selector}`,
  pinMove: (direction) => `Move · ${direction}`,
  pinReference: (target) => `Reference · ${target}`,
  componentCount: (count) => plural(count, 'component'),

  toolbarLabel: 'point2ai toolbar',
  dragToolbar: 'Drag to move the toolbar',
  modeLabel: 'Selection mode',
  modeBox: 'Area',
  modeBoxTitle: 'Drag over an area or click an element (B)',
  modeArrow: 'Arrow',
  modeArrowTitle: 'Drag from an element to its new position (A)',
  modeElement: 'Element',
  modeElementTitle: 'Click an element (P)',
  restoreTitle: 'Bring back the annotations from before the last copy, submit or clear',
  restore: (count) => `Restore last ${count}`,
  itemCount: (count) => `${count} marked ▾`,
  preview: 'Preview',
  submit: 'Submit',
  copy: 'Copy',
  working: 'Working…',
  submitTitle: 'Save to the local service and copy. AI tools can read it over MCP',
  copyTitle: 'Copy the prompt and paste it into your AI tool',
  more: 'More',
  exitTitle: 'Stop annotating (Esc, or double Esc to leave at once)',
  moreLabel: 'More actions',
  screenshotTitle: 'Saved by the local service, without any annotation marks',
  attachScreenshot: 'Attach a page screenshot when submitting',
  copyAndContinue: 'Copy prompt and keep annotating',
  clearAnnotations: 'Clear all annotations',
  moreHint: 'Hold Space to use the page · Double Esc to leave',

  previewTitle: 'Prompt preview',
  previewSubOnline:
    'Copy gives you exactly this text. Submit also adds the screenshot path and batch ID',
  previewSubOffline: 'Copy it and paste it into your AI tool',
  tabPrompt: 'Prompt',
  tabSummary: 'Annotations',
  back: 'Keep annotating',
  copyPrompt: 'Copy prompt',
  previewReferences: (count, selector, size) =>
    `${plural(count, 'component')} · ${selector} · ${size}`,

  dragArrow: (direction) => `Move · ${direction}`,
  dragHits: (count) => plural(count, 'component'),

  pickContextTarget:
    'Click the element you want to annotate. From now on the context menu selects it directly on this page',
  parked: (count) => `${plural(count, 'annotation')} kept. Press the shortcut to continue`,
  arrowTooShort: 'Press on the element to move and drag to where it should go',
  arrowNoSource: 'There is no movable element at the start of the arrow',
  regionEmpty: 'No page element found in that area',
  cleared: 'Annotations cleared',
  undo: 'Undo',
  needItemToPreview: 'Add at least one annotation to preview',
  needItemToCopy: 'Add at least one annotation to copy',
  needItemToSubmit: 'Drag over an area or click an element first',
  copiedItems: (count) => `Copied ${plural(count, 'annotation')}. Paste it into your AI tool`,
  copyBlocked: 'The browser blocked the clipboard. Copy the text from the preview by hand',
  continueEditing: 'Keep editing',
  hubBroken: (error) => `Local service error (${error})`,
  hubGone: 'Local service disconnected',
  submitFailed: (error) => `Submit failed (${error})`,
  submitted: (count, copied) =>
    `Submitted ${plural(count, 'annotation')}${copied ? ' and copied the prompt' : ''}`,
  screenshotFailed: ' (page screenshot failed and was left out)',
  afterProblem: (problem, outcome) => `${problem}. ${outcome}`,

  aiKind: {
    changed: 'AI changed this',
    question: 'AI needs your answer',
    warning: 'AI warning',
    highlight: 'AI highlight',
    info: 'AI note',
  },
  aiOverlayTitle: 'Marks from AI',
  aiOverlayCount: (matched, total) => `${matched}/${total} found`,
  aiNext: 'Next',
  aiClear: 'Clear',
  replyPlaceholder: 'Reply to the agent…',
  replySend: 'Send',
  replySending: 'Sending…',
  replySent: 'Sent',
  replyRetry: 'Retry',
  replyNote: (label, text) => `[Reply to AI mark "${label}"] ${text}`,
  replyDelivered: (id) => `✓ Sent to the agent (${id})`,
  replyCopied: '✓ Local service is not running. Reply copied, paste it into your AI tool',
  replyFailed: 'Could not send the reply or copy it',
};

function browserLocale(): Locale {
  return resolveLocale(
    typeof chrome !== 'undefined' && chrome.i18n
      ? chrome.i18n.getUILanguage()
      : globalThis.navigator?.language,
  );
}

export let locale: Locale = browserLocale();
export let t: Messages = locale === 'zh' ? zh : en;

export function setLocale(next: Locale): void {
  locale = next;
  t = next === 'zh' ? zh : en;
}

/** Applies the language picked in the popup, or the browser's when none was picked. */
export async function loadLocale(): Promise<void> {
  const stored = await chrome.storage.local
    .get(STORAGE_KEYS.locale)
    .catch(() => ({}) as Record<string, unknown>);
  const picked = stored[STORAGE_KEYS.locale];
  setLocale(isLocale(picked) ? picked : browserLocale());
}
