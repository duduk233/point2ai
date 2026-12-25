<div align="center">

# point2ai

**Point at the UI, say what to change, and your AI coding tool knows which code to edit**

English · [简体中文](README.zh-CN.md)

[![CI](https://github.com/duduk233/point2ai/actions/workflows/ci.yml/badge.svg)](https://github.com/duduk233/point2ai/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-plugin-point2ai?label=dsh-plugin-point2ai)](https://www.npmjs.com/package/dsh-plugin-point2ai)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

<img src="docs/assets/demo.gif" width="860" alt="Dragging over two buttons to ask for a wider gap, clicking the order total, then previewing and copying the generated prompt">

[Why](#why) · [Features](#features) · [Quick start](#quick-start) · [Architecture](#architecture)

</div>

---

## Why

"Move the second blue button in the top right down a bit" is slow to write and easy to misread. Drawing on a screenshot is not much better: the marks cover the details, the model has to guess positions from pixels, and text-only models cannot use it at all.

With **point2ai** you select the element or area on the screen and type the change right there. You get a structured text prompt with your words, plus what an agent needs to find the code: source file and line when available, selector, DOM snippet, computed styles, and spacing. Paste it into Claude Code, Cursor, Codex, OpenCode, DeepSeek Harness, or any other AI tool.

## Features

**Web pages: a Chrome / Edge extension**

- Start from the context menu or with `Alt+Shift+P` (`⌥⇧P` on macOS). It works on its own, with no server to run: annotate, copy, paste.
- **Area (`B`)** collects up to 32 components at once, **Arrow (`A`)** describes a move with its exact offset, and **Element (`P`)** picks a single element, with **↑ Parent** to widen the selection.
- In development builds the prompt names the component's source file and line, for React (React 19 through source maps), Vue, Svelte, Astro, and `data-source` attributes. Production builds usually offer only selectors and DOM hints.
- The parent's layout styles and the gaps between selected elements are included, which helps with requests like "make this gap 16px".
- Elements inside same-origin iframes and Shadow DOM can be selected. For cross-origin iframes only the whole frame can.
- Passwords, tokens, input values, and sensitive URL parameters are removed before they reach the prompt. This goes by common names and formats, so a look at the preview is still worthwhile.

**Images: an editor for DeepSeek Harness (`dsh-plugin-point2ai`)**

- Open any image in a conversation and choose **Annotate** to mark areas, arrows, and points in place.
- The original image and the crops stay free of marks. A separate index image shows the numbered regions.
- A history view in the sidebar lets you reopen, edit, copy, or insert earlier annotations.

**Optional local services**

- A local Hub (`127.0.0.1:4242`) adds page screenshots, history, and a workbench. A stdio MCP server lets AI tools read annotations directly. There is also a CLI and a macOS screenshot hotkey (`⌥⇧A`).

> [!NOTE]
> Image annotations carry pixel coordinates, not code hints. That suits image editing and design files. If the thing you want to change is a web page, use the extension.

## Quick start

You need **Node.js 20+** (22+ for the DeepSeek Harness plugin) and **npm 10+**.

### Browser extension

```sh
git clone https://github.com/duduk233/point2ai.git
cd point2ai
npm ci
npm run build
```

1. Open `chrome://extensions/` or `edge://extensions/` and turn on **Developer mode**.
2. Choose **Load unpacked** and select `packages/web-extension/dist`.
3. Open a page, press `Alt+Shift+P`, drag over something, and describe the change.

After each rebuild, reload the extension on the extensions page and refresh open tabs.

### DeepSeek Harness plugin

```sh
dsh plugin --profile web add dsh-plugin-point2ai
dsh --profile web
```

In the desktop app, search for `dsh-plugin-point2ai` on the plugin page. See [packages/dsh/README.md](packages/dsh/README.md) (Chinese) for more.

<details>
<summary><b>Optional: local Hub, MCP, and CLI</b></summary>

```sh
npm link --workspace=@point2ai/cli
point2ai setup
point2ai start --daemon
```

- **MCP**: follow the output of `point2ai setup` or [integrations/mcp-config.example.json](integrations/mcp-config.example.json). The tools are `point2ai_get_latest`, `point2ai_list_batches`, `point2ai_get_batch`, `point2ai_get_image`, and `point2ai_resolve_batch`. `point2ai_get_latest` returns only open annotations by default, so finished work is not repeated.
- **Access**: the Hub listens on your machine only and rejects browser requests from other websites. Pages served from `localhost` or `127.0.0.1` count as trusted.
- **Marks from AI (experimental)**: an agent can place notes and questions on the page through the Hub. They appear on local development pages that match `urlPattern`; on other sites, only after you have started annotating there.
- **WebMCP (experimental, off by default)**: turn it on under **Advanced** in the popup. Scripts of the pages you open can then read your annotations too, so use it only on pages you trust.
- **macOS hotkey**: `point2ai hotkey start` enables `⌥⇧A` to capture and annotate the screen. The image canvas is also at `http://127.0.0.1:4242/annotate`.

</details>

### Settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `POINT2AI_LANG` | system language | `en` or `zh` for the CLI, MCP tools, and macOS menu |
| `POINT2AI_HOME` | `~/.point2ai` | Where annotations and images are stored |
| `POINT2AI_PORT` | `4242` | Hub port |
| `POINT2AI_MAX_BATCHES` | `50` | How many batches are kept |
| `POINT2AI_NO_CLIPBOARD` | unset | `1` disables writing to the system clipboard |

The extension follows the browser's language; you can change it under **Advanced** in the popup. Prompts use the language of the interface you annotated in.

The extension sends nothing to the developer or any third-party server. See [PRIVACY.md](PRIVACY.md).

## Architecture

```text
packages/
├── protocol/       Shared types, validation, redaction, and the Markdown prompt format
├── web-extension/  Chrome / Edge MV3 extension
├── dsh/            Image editor plugin for DeepSeek Harness (dsh-plugin-point2ai)
├── hub/            Local HTTP Hub, workbench, storage, and image crops
├── annotator/      Image annotation canvas
├── mcp/            stdio MCP server
├── macos-hotkey/   Swift hotkey and menu bar helper
└── cli/            The point2ai command
```

```sh
npm run check                             # build, typecheck, unit tests, release checks
npm run test:e2e                          # after a build: the extension in a real Chromium
npm run pack -w @point2ai/web-extension   # extension .zip in packages/web-extension/release/
```

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) (mostly Chinese) covers module boundaries and conventions; issues and pull requests in English or Chinese are both fine. Licensed under [MIT](LICENSE).
