import type { Context } from '@deepseek-ai/cordis';

export const name = 'point2ai-skill';
export const inject = ['skills'];

export const SKILL_NAME = 'point2ai';

export const SKILL_DESCRIPTION =
  '读取用户通过 point2ai 在网页元素或桌面/游戏截图上原地标记的最新 UI 批注。当用户提到 UI 批注、point2ai、看下我标的修改意见或需要获取精确元素定位/像素坐标时使用。';

export const SKILL_CONTENT = `# point2ai 原地 UI 批注使用指南

\`point2ai\` 将**目标定位（CSS 选择器 / 局部 DOM / 计算样式 / 源码线索 或 精确像素框坐标）**与**纯文本修改指令**解耦存储，与浏览器扩展及本地桌面画布共享。

## 可用工具

1. \`point2ai_get_latest\`：获取最新一批 UI 批注的结构化 Markdown（默认建议传 \`onlyOpen: true\`）。
2. \`point2ai_list_batches\`：查看最近的批注批次列表（支持按 \`status\` / \`mode\` 过滤）。
3. \`point2ai_get_batch\`：按 \`id\` 读取指定批次的完整批注详情。
4. \`point2ai_resolve_batch\`：完成修改后将批次标记为 \`resolved\`，避免后续重复读取。

## 执行原则

- **纯文本优先**：直接依据工具返回的选择器、局部 DOM、源码线索或像素坐标修改代码；若需查看视觉细节，再读取返回文本中的无字原图或局部切片 PNG 路径。
- **Web 批注**：优先按 \`源码线索\`（如文件行号/组件名）与 \`定位 selector\` 精准定位源码。
- **图像批注**：结合 \`像素框 px(x,y,w,h)\`、归一化坐标与无字切片定位界面区域。
- **处理闭环**：完成修改后调用 \`point2ai_resolve_batch\` 标记已解决。
`;

export function apply(ctx: Context): void {
  ctx.skills.register({
    name: SKILL_NAME,
    description: SKILL_DESCRIPTION,
    source: 'runtime',
    content: SKILL_CONTENT,
  });
}
