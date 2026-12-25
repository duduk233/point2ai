# dsh-plugin-point2ai

> **English:** An image editor for DeepSeek Harness. Open an image in a conversation, choose **Annotate**, mark areas, arrows, or points, and write what to change. The plugin puts exact pixel coordinates and your words into the message box and leaves the original image untouched. Install it with `dsh plugin --profile web add dsh-plugin-point2ai`. The interface follows your browser's language. See the [project README](https://github.com/duduk233/point2ai#readme) for more.

DeepSeek Harness（`dsh`）原生图片编辑器插件：在看图灯箱与左侧「批注记录」面板中原地框选批注界面截图，零涂鸦保留原图与切片，将精确像素坐标与纯文本修改意见一键填入当前会话，或直接复制提示词产物粘贴到任意 Agent 软件使用。

> 完整的双入口设计（Web 浏览器扩展元素级拾取 + DeepSeek Harness 图片编辑器）与项目结构请参见仓库的 [中文说明](https://github.com/duduk233/point2ai/blob/main/README.zh-CN.md)。

## 安装与卸载

需要 **Node.js 22+** 和已安装的 `dsh`。

### 通过 npm 安装（推荐）

```sh
dsh plugin --profile web add dsh-plugin-point2ai
dsh --profile web
```

> Desktop 版可在应用的插件管理页直接搜索或输入 `dsh-plugin-point2ai` 安装（或填写本地 `./packages/dsh` 目录）。

### 从源码构建安装

```sh
# 在 point2ai 仓库根目录安装依赖并构建全部工作区
npm ci
npm run build

# 安装到 dsh Web 并启动
dsh plugin --profile web add ./packages/dsh
dsh --profile web
```

卸载：

```sh
dsh plugin --profile web remove dsh-plugin-point2ai
```

## 宿主入口与特性

- **看图灯箱原地批注**：在会话中点开任意图片大图时，底部居中自动出现 M3 Extended FAB **「框选批注」**（已有草稿时显示 **「继续批注 (N)」**），亦可按 `B` / `P` 直接切入；拖框或点选输入修改意见按 `Enter` 自动收起，支持提交前 **预览提示词**、**复制** 与 **填入输入框 / 发送**。
- **左侧导航「批注记录」面板**：完全不向对话输入栏添加多余按钮，在左侧导航栏提供原生 **「批注记录」** 全页视图，支持 `全部 / 待处理 / 已完成` 筛选、无字原图/切片预览、对历史图片 **继续编辑**、**标记已完成**、一键 **预览 / 复制** 提示词粘贴到任意 Agent 软件，以及 **填入输入框** 并自动切回当前会话（未选中会话时自动写入剪贴板）。
- **零像素污染与文本优先**：`original.png` 与 `crops/item-N.png` 绝不烧录框线、角标或文字；仅传递纯文本像素/归一化坐标与原话批注，并向宿主注册 `point2ai_get_latest`、`point2ai_list_batches`、`point2ai_get_batch`、`point2ai_resolve_batch` 原生工具按需查询历史批次（`point2ai_get_latest` 默认只返回待处理的批注）。
- **内置本地 Hub 与存储**：插件启用后自动在后台复用或拉起本地 Hub（`127.0.0.1:4242`，内置 `/annotate` 图像画布），批注记录与切片统一存放在 `$POINT2AI_HOME`（默认 `~/.point2ai/`）。

## 可选环境变量

| 变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `POINT2AI_HOME` | `~/.point2ai` | 批注 JSON、无字原图与局部切片存储目录 |
| `POINT2AI_PORT` | `4242` | 本地 Hub 监听端口 |
| `POINT2AI_LANG` | 系统语言 | 工具说明与返回内容的语言，`zh` 或 `en`；界面跟随浏览器语言 |
| `POINT2AI_NO_CLIPBOARD` | 未设置 | 设为 `1` 时禁用自动写入系统剪贴板 |

## 本地开发

```sh
npm run dev -w dsh-plugin-point2ai
npm test -w dsh-plugin-point2ai
npm pack -w dsh-plugin-point2ai
```

## License

[MIT](./LICENSE)
