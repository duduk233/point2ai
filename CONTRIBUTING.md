# Contributing to point2ai

欢迎参与 `point2ai` 的开发与改进！

## 开发环境要求

- Node.js `>= 20`（CI 使用 Node 22）
- npm `>= 10`

## 工作区结构

```text
packages/
├── protocol/       # 共享数据协议、请求校验与 Markdown 格式化
├── hub/            # 本地 HTTP Hub (127.0.0.1:4242)、工作台、原子存储与无字 PNG 裁剪
├── mcp/            # 零外部依赖 MCP stdio Server
├── cli/            # point2ai 命令行工具 (setup / start / stop / capture / latest / list / resolve)
├── web-extension/  # Chrome / Edge MV3 Shadow DOM 拾取扩展
└── annotator/      # 非 Web 图像批注画布（Google Material 3）
```

## 本地开发与验证

```bash
# 1. 安装依赖
npm install

# 2. 类型检查
npm run typecheck

# 3. 构建全部工作区包
npm run build

# 4. 运行测试（在无桌面剪贴板环境或 CI 中建议设置 POINT2AI_NO_CLIPBOARD=1）
POINT2AI_NO_CLIPBOARD=1 npm test
```

若仅针对单个工作区迭代，可通过 `--workspace` 加快验证：

```bash
npm run typecheck --workspace=@point2ai/hub --workspace=@point2ai/cli
npm run build --workspace=@point2ai/hub --workspace=@point2ai/cli
POINT2AI_NO_CLIPBOARD=1 npm run test --workspace=@point2ai/hub
POINT2AI_NO_CLIPBOARD=1 npm run test --workspace=@point2ai/cli
```

## 设计约定

1. **零像素污染**：所有保存的原图（`original.png`）与局部切片（`crops/item-N.png`）绝不烧录任何框线、序号或文字。
2. **原子写入与路径安全**：批注数据落盘于 `POINT2AI_HOME`（默认 `~/.point2ai`），HTTP 静态资产与批次读取必须严格校验证书/文件名以防路径穿越。
3. **Google Material 3 一致性**：UI（工作台、图像画布、浏览器扩展浮层）遵循统一的 M3 语义色彩 Token 与 Light/Dark 自适应规范。
4. **提交前检查**：请确保 `npm run typecheck`、`npm run build` 和 `POINT2AI_NO_CLIPBOARD=1 npm test` 全部通过，且文档中不包含个人本地绝对路径。
