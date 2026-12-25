# Contributing to point2ai

欢迎参与 `point2ai` 的开发与改进！Issues and pull requests in English are welcome too.

## 开发环境要求

- Node.js `>= 20`（DeepSeek Harness 插件与 CI 使用 Node 22+）
- npm `>= 10`

## 工作区结构

```text
packages/
├── protocol/       # 共享判别联合类型、请求校验、图像几何计算与文本优先 Markdown 格式化
├── web-extension/  # Chrome / Edge MV3 Shadow DOM 元素级拾取扩展
├── dsh/            # DeepSeek Harness 原生图片编辑器插件（dsh-plugin-point2ai）
├── hub/            # 本地 HTTP Hub (127.0.0.1:4242)、工作台、原子存储、HTTP 工具与无字 PNG 裁剪
├── annotator/      # 非 Web 独立图像批注画布（Google Material 3）
├── mcp/            # 零外部依赖 MCP stdio Server
├── macos-hotkey/   # macOS 原生 Swift 全局截屏热键（⌥⇧A）与状态栏助手
└── cli/            # point2ai 命令行工具 (setup / start / stop / capture / hotkey / latest / list / resolve)
integrations/       # MCP 客户端配置示例
scripts/verify.mjs  # 仓库发布清单、跨包边界与洁净校验脚本
```

## 本地开发与验证

```bash
# 1. 安装依赖
npm install

# 2. 一键完成构建、全工作区类型检查、单元测试与发布清单校验
POINT2AI_NO_CLIPBOARD=1 npm run check

# 3. 在真实 Chromium 中回归扩展的主要流程（需先构建）
#    找不到浏览器时：npx playwright install chromium，或用 CHROMIUM_PATH 指定
npm run test:e2e

# 4. 打包验证
npm pack -w dsh-plugin-point2ai --dry-run
npm run pack -w @point2ai/web-extension
```

若仅针对单个工作区迭代，可通过 `--workspace` 加快验证：

```bash
npm run build --workspace=@point2ai/hub --workspace=@point2ai/cli
npm run typecheck --workspace=@point2ai/hub --workspace=@point2ai/cli
POINT2AI_NO_CLIPBOARD=1 npm run test --workspace=@point2ai/hub
POINT2AI_NO_CLIPBOARD=1 npm run test --workspace=@point2ai/cli
```

## 设计约定

1. **零像素污染**：所有保存的原图（`original.png`）与局部切片（`crops/item-N.png`）绝不烧录任何框线、序号或文字。
2. **原子写入与路径安全**：批注数据落盘于 `POINT2AI_HOME`（默认 `~/.point2ai`），HTTP 静态资产与批次读取必须严格校验标识符/文件名以防路径穿越。
3. **跨包显式依赖**：跨工作区复用代码必须通过 `@point2ai/*` 工作区包名引入（禁止 `../../` 相对路径越包引用）。
4. **Google Material 3 一致性**：UI（工作台、图像画布、DSH 插件、浏览器扩展浮层）遵循统一的 M3 语义色彩 Token 与 Light/Dark 自适应规范。
5. **Hub 请求来源校验**：Hub 的 HTTP 接口统一经过 `packages/hub/src/request-guard.ts`，新增路由不要绕过它；挂在宿主应用里的路由使用其中的 `rejectCrossSiteRequest`。
6. **批次文件是唯一数据源**：多个进程会同时读写同一个 `POINT2AI_HOME`，列表一律从 `batches/*.json` 得出，`index.json` 与 `latest.json` 只写不读。
7. **网页坐标统一**：扩展里读取页面元素的位置请用 `dom-tree.ts` 的 `getViewportRect`，不要直接调用 `getBoundingClientRect`，否则 iframe 内的坐标会错位。
8. **中英双语**：扩展的界面文案集中在 `packages/web-extension/src/i18n.ts`，提示词文案在 `packages/protocol/src/format-messages.ts`，其他包用 `tr('中文', 'English')` 把两种写法放在一起。新增文案两种语言都要写。
9. **不泄露敏感信息**：写进提示词的 HTML、属性和网址必须先经过 `packages/protocol/src/redact.ts`。
10. **提交前检查**：请确保 `POINT2AI_NO_CLIPBOARD=1 npm run check` 全部通过，且文档中不包含个人本地绝对路径。
