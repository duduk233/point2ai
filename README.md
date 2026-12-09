# point2ai

跨技术栈原地 UI 批注工具——**「指哪打哪，图文解耦，多 AI 工具共享」**。

- **Web 采集端（Chrome / Edge MV3 扩展）**：不绑定 React/Vue/原生 HTML，Shadow DOM 隔离的 Google Material 3 浮层，点选多元素原地写批注，自动提取 Selector、祖先路径、计算样式、局部 DOM 与可选源码线索（React Fiber / Vue / Svelte / Astro / `data-source`），默认附带隐藏浮层后的干净视口参考图路径（可随时取消勾选）。
- **非 Web 采集端（桌面端 / 游戏 / 静态图）**：支持 macOS 系统截图（`screencapture`）、`Cmd+V` 贴图、拖拽本地图片进入轻量 M3 批注画布；支持多框选区与点选、原地输入批注、拖拽调整框体；**原图与局部切片像素零污染**（绝不把框线或文字烧录进图片像素）。
- **本地统一分发中心 & 多 AI 无缝接入**：
  - 数据统一落盘 `~/.point2ai/`（默认保留最近 50 批，原子写入，只读共享不冲突）。
  - 提供 **MCP Server（stdio）**、**CLI（`point2ai`）** 与 **剪贴板 Markdown 自动同步兜底**，开箱兼容 Antigravity、OpenCode、DeepSeek Harness 等纯文本与多模态模型。

---

## 目录结构

```text
packages/
├── protocol/       # 共享协议类型、校验与纯文本优先 Markdown 渲染器
├── hub/            # 本地 HTTP Hub (127.0.0.1:4242)、原子存储、无字 PNG 裁剪、剪贴板同步
├── mcp/            # 零外部依赖 MCP stdio Server
├── cli/            # point2ai CLI (start / capture / annotate / latest / list / resolve / mcp)
├── web-extension/  # Chrome / Edge MV3 Shadow DOM 拾取扩展
└── annotator/      # 非 Web 干净多框批注画布（Google M3 Design）
integrations/
├── mcp-config.example.json
└── point2ai-skill/SKILL.md
```

---

## 快速开始

### 1. 构建与测试

```bash
npm install
npm run typecheck
npm run build
npm test
```

### 2. 启动本地 Hub 服务

```bash
node packages/cli/dist/index.js start
# 或挂载为全局命令：
npm link --workspace=@point2ai/cli
point2ai start
```

Hub 默认监听 `http://127.0.0.1:4242`：
- 健康检查：`GET http://127.0.0.1:4242/api/health`
- 非 Web 画布：`http://127.0.0.1:4242/annotate`

---

## 采集端使用方式

### A. Web 采集端（Chrome / Edge 扩展）

1. 打开 `chrome://extensions/`（或 `edge://extensions/`），开启右上角 **开发者模式**。
2. 点击 **加载已解压的扩展程序**，选择目录：`packages/web-extension/dist`。
3. 在任意网页按 `Alt+Shift+P`（或点击扩展图标 → **开启页面拾取**）：
   - 悬停高亮目标元素，点击放置 `#1`、`#2` 序号标记并原地输入修改指令（`⌘↵` 确认）。
   - 底部悬浮栏默认勾选 **附带干净截图**（提交前自动隐藏浮层截取无标记网页图，只传路径；敏感页面可取消勾选）。
   - 点击 **提交 (⌘↵)** 发送至本地 Hub 并同步写入剪贴板；即使 Hub 未启动，也会自动复制纯文本结构化批注到剪贴板兜底。

### B. 非 Web 采集端（桌面应用 / 游戏画面 / 静态图片）

- **系统区域截图并自动打开画布**（macOS）：
  ```bash
  point2ai capture
  ```
- **直接批注本地图片**：
  ```bash
  point2ai annotate ./screenshot.png
  ```
- **直接打开画布贴图 / 拖图**：浏览器访问 `http://127.0.0.1:4242/annotate`，直接 `Cmd+V` 粘贴剪贴板截图或拖入图片，支持**框选（Box）**与**点选（Point）**多目标原地批注，提交后自动保存无字原图与无字局部切片。

---

## 多 AI 工具接入

### 1. MCP Server（Antigravity / OpenCode / Claude Code / Cursor）

参考 [integrations/mcp-config.example.json](integrations/mcp-config.example.json) 添加 MCP Server：

```json
{
  "mcpServers": {
    "point2ai": {
      "command": "node",
      "args": ["/Users/duduk/codes/point2ai/packages/cli/dist/index.js", "mcp"]
    }
  }
}
```

暴露工具：
- `point2ai_get_latest`：非破坏性只读获取最新批注 Markdown（纯文本优先）
- `point2ai_list_batches`：列出历史批注批次
- `point2ai_get_batch`：按 ID 获取指定批次详情
- `point2ai_get_image`：按需为多模态客户端返回干净原图或无字切片
- `point2ai_resolve_batch`：处理完成后标记批次为 `resolved`

### 2. CLI（DeepSeek Harness / 终端 Agent）

```bash
point2ai latest --only-open   # 输出最新未处理批注 Markdown
point2ai list --limit 10      # 查看批注列表
point2ai show <batchId>       # 查看指定批次
point2ai resolve [batchId]    # 标记已处理
```

### 3. 剪贴板兜底（零配置任意聊天框）

每次提交批注会自动同步结构化 Markdown 到系统剪贴板，未接入 MCP 或 CLI 的工具直接 `Cmd+V` 粘贴即可。

### 环境变量

| 变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `POINT2AI_HOME` | `~/.point2ai` | 批注 JSON、干净原图与切片存储目录 |
| `POINT2AI_PORT` | `4242` | 本地 Hub 服务端口 |
| `POINT2AI_MAX_BATCHES` | `50` | 自动保留的最近批注批次数 |
| `POINT2AI_NO_CLIPBOARD` | 未设置 | 设为 `1` 时禁用自动写入系统剪贴板 |
