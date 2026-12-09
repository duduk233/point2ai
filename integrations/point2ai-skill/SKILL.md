---
name: point2ai
description: >-
  读取用户通过 point2ai 在网页或桌面/游戏截图上原地标记的最新 UI 批注。
  当用户说「看下最新批注」「按 point2ai 的批注改」「读取我刚标的 UI 问题」或需要拉取最近一次定位坐标/元素批注时使用。
---

# point2ai 跨技术栈 UI 批注读取指南

`point2ai` 将**目标定位（CSS 选择器 / DOM / 样式 / 源码线索 或 精确像素坐标）**与**纯文本修改指令**解耦存储于 `~/.point2ai/`（或 `$POINT2AI_HOME`），所有 AI 工具共享只读、互不冲突。

> 提示：在项目根目录运行 `node packages/cli/dist/index.js setup`（或 `point2ai setup`）即可自动打印当前机器的真实绝对路径与 MCP 配置。

## 1. 读取最新批注（纯文本优先，不消耗多余图片 Token）

### 方式 A：通过 MCP 工具（Antigravity / OpenCode / Claude Code / Cursor 等）
1. 调用 `point2ai_get_latest`（建议传 `onlyOpen: true`）获取最新未处理批注的结构化 Markdown。
2. 若需查看历史列表，调用 `point2ai_list_batches`。
3. **仅在多模态模型且批注涉及纯视觉判断（如配色、对齐细节）时**，按文本中给出的 `干净参考图` / `无字局部切片` 路径直接读取本地 PNG，或调用 `point2ai_get_image`。
4. 修改完成后，调用 `point2ai_resolve_batch` 将该批次标记为 `resolved`。

### 方式 B：通过 CLI（DeepSeek Harness / 终端 Agent）
```bash
# 读取最新未处理批注（纯文本 Markdown）
node <POINT2AI_REPO>/packages/cli/dist/index.js latest --only-open

# 列出最近批注
node <POINT2AI_REPO>/packages/cli/dist/index.js list --limit 10

# 完成后标记已处理
node <POINT2AI_REPO>/packages/cli/dist/index.js resolve
```

## 2. 处理原则
- **Web 批注**：优先根据 `定位（selector / breadcrumb）`、`源码线索` 和 `局部 DOM` 定位源码文件并修改，不要猜测坐标。
- **图像框选批注**：结合 `像素框 px(x,y,w,h)`、`归一化坐标` 与对应的无字局部切片路径定位目标区域；原图与切片始终无任何烧录框线或文字。
