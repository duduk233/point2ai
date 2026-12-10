# point2ai

跨技术栈原地 UI 批注工具——**「指哪打哪，图文解耦，多 AI 工具共享」**。

- **统一本地工作台（`http://127.0.0.1:4242/`）**：Google Material 3 自适应深浅色工作台，提供 Web / 非 Web 双入口引导、最近批注时间线、无字原图与局部切片缩略图预览（可视化校验零烧录）、一键复制 Markdown 与一键标记完成。
- **Web 采集端（Chrome / Edge MV3 扩展）**：不绑定 React / Vue / 原生 HTML，Shadow DOM 隔离的 M3 浮层，点选多元素原地写批注，自动提取 Selector、祖先路径、计算样式、局部 DOM 与可选源码线索（React Fiber / Vue / Svelte / Astro / `data-source`），默认附带隐藏浮层后的干净视口参考图（可随时取消勾选）。
- **非 Web 采集端（桌面端 / 游戏 / 静态图）**：支持 macOS 系统截图（`point2ai capture`）、`Cmd+V` / `Ctrl+V` 贴图、拖拽本地图片进入轻量 M3 批注画布（`http://127.0.0.1:4242/annotate`）；支持多框选区与点选、原地输入批注、拖拽调整框体；**原图与局部切片像素零污染**（绝不把框线或文字烧录进图片像素）。
- **本地统一分发中心 & 多 AI 无缝接入**：
  - 数据统一落盘 `~/.point2ai/`（默认保留最近 50 批，原子写入，只读共享不冲突）。
  - 提供 **MCP Server（stdio）**、**CLI（`point2ai`）** 与 **剪贴板 Markdown 自动同步兜底**，开箱兼容 Antigravity、OpenCode、Claude Code、Cursor、DeepSeek Harness 等纯文本与多模态模型。

---

## 架构概览

```text
packages/
├── protocol/       # 共享协议类型、请求校验与纯文本优先 Markdown 渲染器
├── hub/            # 本地 HTTP Hub (127.0.0.1:4242)：M3 工作台 /、资产服务、原子存储、无字 PNG 裁剪
├── mcp/            # 零外部依赖 MCP stdio Server
├── cli/            # point2ai CLI (setup / start / stop / status / capture / annotate / latest / list / resolve / mcp)
├── web-extension/  # Chrome / Edge MV3 Shadow DOM 拾取扩展
├── annotator/      # 非 Web 干净多框批注画布（Google Material 3）
├── macos-hotkey/   # macOS 原生 Swift 全局热键与状态栏小助手
└── dsh/            # DeepSeek Harness 原生插件（内置工具 + 运行时 Skill + 输入框快捷入口）
integrations/
├── mcp-config.example.json
└── point2ai-skill/SKILL.md
```

---

## 3 步快速开始

### 1. 安装并构建全部工作区

```bash
npm install
npm run build
```

### 2. 运行环境检查并生成本机接入配置

```bash
node packages/cli/dist/index.js setup
```

`setup`（别名 `doctor`）会自动检查各包构建产物、`POINT2AI_HOME` 目录与 Hub 状态，并打印**当前机器真实路径**对应的 MCP JSON 配置、Chrome/Edge 扩展加载目录与快捷键。

> 可选：将 CLI 挂载为全局命令：
> ```bash
> npm link --workspace=@point2ai/cli
> ```

### 3. 后台启动本地 Hub 服务

```bash
node packages/cli/dist/index.js start --daemon
# 或全局安装后：
point2ai start --daemon
```

- 统一工作台：`http://127.0.0.1:4242/`
- 图像批注画布：`http://127.0.0.1:4242/annotate`
- 查看运行状态：`point2ai status`
- 停止后台服务：`point2ai stop`

---

## 采集端使用方式

### A. Web 采集端（Chrome / Edge 扩展）

1. 打开 `chrome://extensions/`（或 `edge://extensions/`），开启右上角 **开发者模式**。
2. 点击 **加载已解压的扩展程序**，选择目录：`packages/web-extension/dist`（可通过 `point2ai setup` 复制绝对路径）。
3. 在任意网页按快捷键（macOS 为 `Option+Shift+P`，Windows / Linux 为 `Alt+Shift+P`）或点击扩展图标 → **开启页面拾取**：
   - 悬停高亮目标元素，点击放置 `#1`、`#2` 序号标记并原地输入修改指令（`⌘↵` / `Ctrl+Enter` 确认）。
   - 底部悬浮栏默认勾选 **附带干净截图**（提交前自动隐藏浮层截取无标记网页图，敏感页面可取消勾选）。
   - 点击 **提交** 发送至本地 Hub 并同步写入剪贴板；即使 Hub 未启动，也会自动复制纯文本结构化批注到剪贴板兜底。

### B. 非 Web 采集端（桌面应用 / 游戏画面 / 静态图片）

- **macOS 全局快捷键随时触发（推荐，任意前台应用/游戏无需切窗口）**：
  ```bash
  point2ai hotkey start           # 默认热键 Option+Shift+A (⌥⇧A)，带顶部状态栏图标
  # 自定义热键示例：point2ai hotkey start --hotkey cmd+shift+s
  point2ai hotkey status          # 查看运行状态
  point2ai hotkey stop            # 停止全局热键
  ```
  在任意桌面应用或游戏画面直接按 **`Option+Shift+A`（`⌥⇧A`）** → 框选截屏后自动弹出独立精简批注窗口 → 写完 `⌘↵` 提交后自动写入 `~/.point2ai/` 与剪贴板并自动收起窗口回到原应用。
- **macOS 终端手动截屏并打开独立批注窗口**：
  ```bash
  point2ai capture
  ```
- **直接批注本地图片**：
  ```bash
  point2ai annotate ./screenshot.png
  ```
- **直接在画布贴图 / 拖图**：访问工作台 `http://127.0.0.1:4242/` 或画布页 `http://127.0.0.1:4242/annotate`，直接 `Cmd+V` / `Ctrl+V` 粘贴截图或拖入图片，支持**框选（Box）**与**点选（Point）**多目标原地批注，提交后自动保存无字原图与无字局部切片。

---

## 多 AI 工具接入

### 1. MCP Server（Antigravity / OpenCode / Claude Code / Cursor）

先运行 `node packages/cli/dist/index.js setup` 获取带本机真实路径的配置并粘贴，或参考 [integrations/mcp-config.example.json](integrations/mcp-config.example.json) 将 `<POINT2AI_REPO>` 替换为你的本地仓库绝对路径：

```json
{
  "mcpServers": {
    "point2ai": {
      "command": "node",
      "args": ["<POINT2AI_REPO>/packages/cli/dist/index.js", "mcp"]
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
point2ai list --limit 10      # 以对齐表格查看批注列表
point2ai show <batchId>       # 查看指定批次详情
point2ai resolve [batchId]    # 标记已处理
```

### 3. DeepSeek Harness 原生插件（`dsh-plugin-point2ai`）

```bash
# 安装到 dsh web profile 并启动
dsh plugin --profile web add <POINT2AI_REPO>/packages/dsh
dsh --profile web
```

安装后提供：
- **输入栏快捷入口「UI 批注」**：查看待处理批注与无字原图/切片缩略图，支持一键**截屏并批注**、**填入输入框**、**填入并发送**及**标记已完成**。
- **自动启用全局热键与本地服务**：在 macOS 上打开 DeepSeek Harness 时自动在后台拉起本地 Hub (`127.0.0.1:4242`) 与全局截屏热键 (`⌥⇧A`)，可在「UI 批注」弹窗顶部随时切换启停。
- **原生 Agent 工具与运行时 Skill**：自动向 Agent 注册 `point2ai_get_latest`、`point2ai_list_batches`、`point2ai_get_batch`、`point2ai_resolve_batch` 与 `point2ai` Skill。

### 4. Agent Skill 与剪贴板兜底

- 可将 [integrations/point2ai-skill/SKILL.md](integrations/point2ai-skill/SKILL.md) 接入支持 Agent Skills 的客户端。
- 每次提交批注也会自动同步结构化 Markdown 到系统剪贴板，未接入 MCP 或 CLI 的工具直接粘贴即可。

---

## 环境变量

| 变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `POINT2AI_HOME` | `~/.point2ai` | 批注 JSON、干净原图、切片与 `hub.pid` 存储目录 |
| `POINT2AI_PORT` | `4242` | 本地 Hub 服务端口 |
| `POINT2AI_MAX_BATCHES` | `50` | 自动保留的最近批注批次数 |
| `POINT2AI_NO_CLIPBOARD` | 未设置 | 设为 `1` 时禁用自动写入系统剪贴板 |

---

## 开源许可

本项目基于 [MIT License](LICENSE) 开源。欢迎通过 [CONTRIBUTING.md](CONTRIBUTING.md) 了解开发与贡献方式。
