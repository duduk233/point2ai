<div align="center">

# point2ai

**在界面上指一下、写一句，AI 编程工具就知道该改哪段代码**

[English](README.md) · 简体中文

[![CI](https://github.com/duduk233/point2ai/actions/workflows/ci.yml/badge.svg)](https://github.com/duduk233/point2ai/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-plugin-point2ai?label=dsh-plugin-point2ai)](https://www.npmjs.com/package/dsh-plugin-point2ai)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<img src="docs/assets/demo.zh-CN.gif" width="860" alt="框选两个按钮写下间距要求，再点选合计金额，最后预览并复制生成的提示词">

[为什么做](#为什么做) · [核心能力](#核心能力) · [快速开始](#快速开始) · [项目架构](#项目架构)

</div>

---

## 为什么做

与 AI 协作修改 UI 时，靠文字描述「右上角第二个蓝色按钮往下一点」不仅繁琐，还极易词不达意；而传统截图标注把红框和文字烧录进图片像素，既挡住局部细节，又迫使模型靠视觉猜位置、靠 OCR 认字，既损失精度，也不兼容纯文本编码模型。

**point2ai** 让「指哪」与「改什么」在原地一次完成——人在画面上直接点选或拖框并敲出修改指令，模型直接拿到精准代码线索 / 像素坐标与纯文本需求，不再反复猜位置。Web 端走**浏览器元素级拾取**，图片 / 非 Web 端走 **DeepSeek Harness 图片编辑器**。直接点选组件或拖框圈出界面区域、**就地写下修改指令**。

生成的结构化提示词产物可一键复制粘贴到任意 Agent / AI 软件（OpenCode、Claude Code、Cursor、Codex、DeepSeek Harness 等）使用。

## 核心能力

- **Web 端：浏览器元素级拾取（Chrome / Edge 扩展）** — 支持网页任意位置右键（**「框选 / 批注当前页面」** / **「批注此元素」**）或 `⌥⇧P` / `Alt+Shift+P` 唤起；默认 **框选（`B`）** 拖拽即可过滤冗余包装层、一次提取最多 **32** 个组件引用（带编号角标、双向悬停聚光与虚线外框），**箭头（`A`）** 支持从目标元素直接拖拽至新位置标注位移向量（`起点 → 终点`、`Δx/Δy` 与终点参考元素），**点选（`P`）** 支持 **`↑ 父级`** 预览；输入可留空直接 **「仅引用 / 确认移位」**，气泡支持四向避让与顶部拖拽，底栏可 **预览提示词**，清空、复制或提交后都能一键找回。**无需启动后端即可使用**：没有本地服务时，主按钮就是 **「复制」**，粘贴给任意 Agent 即可；启动本地 Hub 后变为 **「提交」**，并附带页面截图。
  - 可以选中同源 iframe 与 Shadow DOM 内部的元素，提示词会写明所在边界；跨域 iframe 只能选中整个框。
  - 开发环境下给出组件的源码文件与行号，React 19 通过 source map 还原；生产构建通常只有选择器与 DOM 线索。
  - 密码、令牌、输入框内容与网址里的敏感参数会先隐去，再写进提示词（按常见命名和格式识别，发送前仍建议看一眼预览）。
  - 同时附上父容器的布局样式，框选多个元素时还会给出相邻间距，便于处理「间距改成 16px」这类要求。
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
2. 点击 **加载已解压的扩展程序**，选择仓库内的 `packages/web-extension/dist` 目录（每次重新构建后，在扩展页点一次刷新，并刷新已打开的网页）。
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

- **MCP Server（Antigravity / OpenCode / Claude Code / Cursor）**：参考 `point2ai setup` 输出或 [integrations/mcp-config.example.json](integrations/mcp-config.example.json)（暴露 `point2ai_get_latest`、`point2ai_list_batches`、`point2ai_get_batch`、`point2ai_get_image`、`point2ai_resolve_batch`）。`point2ai_get_latest` 默认只返回待处理的批注，避免重复执行已完成的任务。
- **访问限制**：Hub 只监听本机，并拒绝外部网站经浏览器发来的请求。运行在 `localhost` / `127.0.0.1` 上的页面属于受信任来源，不受此限制。
- **AI 标注推送（实验性）**：AI 可通过 Hub 把改动说明、提问直接标在网页上。扩展会把它显示在 `urlPattern` 匹配的本地开发页面，其他网站需先在该页面开启过拾取。
- **WebMCP 桥接（实验性，默认关闭）**：可在扩展弹窗的「高级设置」中开启。开启后，网页自身的脚本也能读到批注内容，请只在信任的页面使用。
- **macOS 全局截屏与独立画布**：运行 `point2ai hotkey start` 可用 `⌥⇧A` 随时截屏进入批注窗口，或直接访问 `http://127.0.0.1:4242/annotate`。

</details>

## 项目架构

采用 npm Workspaces 组织，围绕**「协议解耦 + 双主入口采集 + 本地可选 Hub 分发」**构建：

```text
point2ai/
├── packages/
│   ├── protocol/       共享判别联合类型、请求校验与文本优先 Markdown 格式化
│   ├── web-extension/  Chrome / Edge MV3 浏览器元素级拾取扩展（框选 / 箭头 / 点选、源码定位、复制与提交双模式）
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
npm run test:e2e                                # 构建之后，在真实 Chromium 中回归扩展的主要流程
npm run clean                                   # 清理 dist/、dist-test/ 与 tsbuildinfo
```

环境变量支持 `POINT2AI_HOME`（默认 `~/.point2ai`）、`POINT2AI_PORT`（默认 `4242`）、`POINT2AI_MAX_BATCHES`（默认 `50`）与 `POINT2AI_NO_CLIPBOARD=1`。

**界面语言**：支持中文与英文。扩展跟随浏览器语言，也可在弹窗的「高级设置」中指定；图片画布与工作台跟随浏览器语言；命令行、MCP 与截屏热键跟随系统语言，可用 `POINT2AI_LANG=zh` 或 `en` 指定。提示词使用批注时的界面语言。

**隐私**：扩展不向开发者或任何第三方服务器发送数据，详见 [PRIVACY.md](PRIVACY.md)。

欢迎阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 了解模块边界与提交流程。本项目基于 [MIT License](LICENSE) 开源。
