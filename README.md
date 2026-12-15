<div align="center">

# point2ai

**更 AI Native 的 UI 批注工具**

[为什么做](#为什么做) · [核心能力](#核心能力) · [快速开始](#快速开始) · [项目架构](#项目架构)

</div>

---

## 为什么做

与 AI 协作修改 UI 时，靠文字描述「右上角第二个蓝色按钮往下一点」不仅繁琐，还极易词不达意；而传统截图标注把红框和文字烧录进图片像素，既挡住局部细节，又迫使模型靠视觉猜位置、靠 OCR 认字，既损失精度，也不兼容纯文本编码模型。

**point2ai** 让「指哪」与「改什么」在原地一次完成——人在画面上直接点选或拖框并敲出修改指令，模型直接拿到精准代码线索 / 像素坐标与纯文本需求，不再反复猜位置。Web 端走**浏览器元素级拾取**，图片 / 非 Web 端走 **DeepSeek Harness 图片编辑器**。直接点选组件或拖框圈出界面区域、**就地写下修改指令**。

生成的结构化提示词产物可一键复制粘贴到任意 Agent / AI 软件（OpenCode、Claude Code、Cursor、Codex、DeepSeek Harness 等）使用。

## 核心能力

- **Web 端：浏览器元素级拾取（Chrome / Edge 扩展）** — 支持网页任意位置右键（**「框选 / 批注当前页面」** / **「批注此元素」**）或 `⌥⇧P` / `Alt+Shift+P` 唤起；默认 **框选（`B`）** 拖拽即可过滤冗余包装层、一次提取最多 **32** 个组件引用（带编号角标、双向悬停聚光与虚线外框），**箭头（`A`）** 支持从目标元素直接拖拽至新位置标注位移向量（`起点 → 终点`、`Δx/Δy` 与终点参考元素），**点选（`P`）** 支持 **`↑ 父级`** 预览；输入可留空直接 **「仅引用 / 确认移位」**，气泡支持四向避让与顶部拖拽，底栏直出 **清空** 与 **预览提示词**；**无需启动后端即可离线使用**，一键复制结构化提示词贴给任意 Agent。
- **图片 / 非 Web 端：DeepSeek Harness 图片编辑器（`dsh-plugin-point2ai`）** — 在会话中点击任意图片打开灯箱时，底部自动出现 M3 浮标 **「框选批注」**（快捷键 `B` / `A` / `P`），直接原地画框、拖箭头移位置或点选写意见、按 `Enter` 自动收起；左侧导航栏提供原生 **「批注记录」** 全页视图（**对话输入栏零入侵**），支持查看历史、继续编辑、一键 **填入输入框** 并自动切回当前会话，也支持 **预览与复制提示词** 贴给其他 Agent 软件。
- **原图零涂鸦 · 视觉分层解耦** — 原图（`original.png`）与含周边上下文的局部切片（`crops/item-N.png`，覆盖框选、箭头起止跨度与点选）像素均 100% 干净，图片模式同时额外生成带 `#1…#N` 编号框/箭头的独立全局索引图（`index.png`）；Web 输出源码线索（React / Vue / Svelte / Astro / `data-source`）、选择器、局部 DOM 与计算样式，图片按「全局索引图 → 局部切片 → `[x1, y1, x2, y2]` / `起点 → 终点` 坐标」分层组织。所有端输出统一的 Markdown 产物，**复制即可直接粘贴进任意 Agent / 编码工具使用**。
- **可选本地扩展生态** — 除开箱即用的浏览器扩展与 DSH 图片编辑器外，仓库亦提供本地 Hub（`127.0.0.1:4242`）、stdio MCP Server、CLI 与 macOS 全局截屏热键（`⌥⇧A`），供跨 AI 客户端共享批注的高级场景按需启用。

> [!NOTE]
> **图片标注模式的定位局限**：对于由代码渲染生成的页面，图片模式给出的是原图像素坐标，而非「下面那个蓝色按钮」这类语义描述——两者哪种更利于 AI 找到对应代码**并无定论**。像素坐标精确、与内容无关，适合修图、改设计稿等「位置即全部」的任务；但图片本身不含代码信息，AI 仍需自行看图（局部切片）再去代码库中搜索匹配。若修改目标是网页，**优先使用 Web 端元素级拾取**，可直接拿到源码线索、选择器与局部 DOM，定位更确定。

## 快速开始

环境要求：**Node.js 20+**（DeepSeek Harness 插件与 CI 建议 **22+**）、**npm 10+**，按你的使用场景选择入口：

| 使用场景                      | 接入载体与触发方式                                          | 说明                                               |
| ------------------------- | -------------------------------------------------- | ------------------------------------------------ |
| **Web 页面（任意前端框架）**        | Chrome / Edge 扩展 · 右键菜单或 `⌥⇧P` / `Alt+Shift+P`     | 加载 `packages/web-extension/dist`（可离线直接使用）        |
| **图片 / 非 Web（DSH 图片编辑器）** | DeepSeek Harness · 看图灯箱 **「框选批注」** / 左侧 **「批注记录」** | [packages/dsh/README.md](packages/dsh/README.md) |

<details>

<summary>**1. DeepSeek Harness 图片编辑器（dsh-plugin-point2ai）**</summary>

**方式一：通过 npm 包直接安装（推荐）**

```sh
dsh plugin --profile web add dsh-plugin-point2ai
dsh --profile web
```

> Desktop 版可在应用的插件管理页直接搜索或输入 `dsh-plugin-point2ai` 安装（或填写本地 `./packages/dsh` 目录）。

**方式二：从源码本地构建安装**

```sh
git clone https://github.com/duduk233/point2ai.git
cd point2ai
npm ci
npm run build
dsh plugin --profile web add ./packages/dsh
dsh --profile web
```

</details>

<details>

<summary>**2. Chrome / Edge 浏览器扩展（Web 元素级拾取）**</summary>

```sh
git clone https://github.com/duduk233/point2ai.git
cd point2ai
npm ci
npm run build
```

1. 打开 `chrome://extensions/` 或 `edge://extensions/`，开启右上角 **开发者模式**。
2. 点击 **加载已解压的扩展程序**，选择仓库内的 `packages/web-extension/dist` 目录（每次重构建后点击一次刷新即可）。
3. 如需打成标准 `.zip` 发布包，可运行 `npm run pack -w @point2ai/web-extension`（输出至 `packages/web-extension/release/`）。

</details>

<details>

<summary>**可选：本地 Hub、MCP 与 CLI（多 AI 客户端共享）**</summary>

```sh
# 挂载全局 `point2ai` 命令、查看本机接入配置并启动本地 Hub
npm link --workspace=@point2ai/cli
point2ai setup
point2ai start --daemon
```

- **MCP Server（Antigravity / OpenCode / Claude Code / Cursor）**：参考 `point2ai setup` 输出或 [integrations/mcp-config.example.json](integrations/mcp-config.example.json)（暴露 `point2ai_get_latest`、`point2ai_list_batches`、`point2ai_get_batch`、`point2ai_get_image`、`point2ai_resolve_batch`）。
- **macOS 全局截屏与独立画布**：运行 `point2ai hotkey start` 可用 `⌥⇧A` 随时截屏进入批注窗口，或直接访问 `http://127.0.0.1:4242/annotate`。

</details>

## 项目架构

采用 npm Workspaces 组织，围&#x7ED5;**「协议解耦 + 双主入口采集 + 本地可选 Hub 分发」**&#x6784;建：

```text
point2ai/
├── packages/
│   ├── protocol/       共享判别联合类型、请求校验与文本优先 Markdown 格式化
│   ├── web-extension/  Chrome / Edge MV3 浏览器元素级拾取扩展（Shadow DOM、框选/点选、离线双模）
│   ├── dsh/            DeepSeek Harness 原生图片编辑器插件（dsh-plugin-point2ai）
│   ├── hub/            本地 HTTP Hub (127.0.0.1:4242)、工作台、原子存储与无字 PNG 裁剪
│   ├── annotator/      独立图像批注画布（/annotate）
│   ├── mcp/            零外部依赖 stdio MCP Server
│   ├── macos-hotkey/   macOS 原生 Swift 全局热键（⌥⇧A）与状态栏助手
│   └── cli/            point2ai 命令行工具与守护进程管理
├── integrations/       MCP 客户端配置示例
└── scripts/            仓库发布清单与洁净校验（verify.mjs）
```

常用开发与发布校验命令：

```sh
npm run check                                   # 全工作区构建、类型检查、单元测试与发布清单校验
npm run dev -w dsh-plugin-point2ai              # 监听构建 DeepSeek Harness 插件
npm run pack -w @point2ai/web-extension         # 打包 Chrome / Edge 扩展 release .zip
npm run clean                                   # 清理 dist/、dist-test/ 与 tsbuildinfo
```

环境变量支持 `POINT2AI_HOME`（默认 `~/.point2ai`）、`POINT2AI_PORT`（默认 `4242`）、`POINT2AI_MAX_BATCHES`（默认 `50`）与 `POINT2AI_NO_CLIPBOARD=1`。

欢迎阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 了解模块边界与提交流程。本项目基于 [MIT License](LICENSE) 开源。
