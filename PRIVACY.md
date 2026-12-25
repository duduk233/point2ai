# Privacy policy of the point2ai extension

Last updated: December 24, 2026 · [中文](#隐私政策)

This policy covers the point2ai extension for Microsoft Edge. The same code and the same policy apply when you run it in another Chromium-based browser.

**In short:** point2ai has no servers, accounts, analytics, or ads. What you annotate stays on your computer unless you paste it somewhere yourself.

## What the extension reads

Only after you start annotating a page, and only for the elements you select:

- the page address and title, and the size of the window
- the element's selector, position, visible text, a shortened HTML snippet, and computed styles
- in development builds, the source file and line of the component. To work this out, the extension may load the page's own scripts and source maps, from the addresses the page itself uses
- the change you type

Before this becomes a prompt, the extension removes input values and anything that looks like a password, token, or key from HTML and addresses. Detection relies on common names and formats and can miss things, so check the preview before you share a prompt.

On pages served from your own computer (`127.0.0.1` and `localhost`), a small script also remembers the last element you right-clicked, so that "Annotate this element" selects the right one. It keeps this in memory and sends it nowhere.

## Where the data goes

- **Clipboard.** Copy and Submit put the prompt on your clipboard.
- **Local service, optional.** If you run the point2ai Hub on your computer, Submit sends the annotation to `127.0.0.1`, with a page screenshot unless you turn that off. The Hub stores it in `~/.point2ai` on your computer. AI tools that you connect to the Hub can read it there, and their own privacy terms apply to what they do with it. The extension also asks the Hub for marks that your AI tool wants to show on a page.
- **Pages you open, off by default.** If you turn on the experimental WebMCP option, scripts of the page can read your annotations on that page.

Nothing is sent to the developer. Nothing is sold, used for advertising, or shared with third parties.

## What is stored

The browser's extension storage holds your settings: the local service port, the language, and the WebMCP option. Annotations in progress live in the memory of the page and disappear when you close or reload it. Removing the extension deletes the settings. Data saved by the Hub stays in `~/.point2ai` until you delete it or newer annotations replace it.

## Changes and contact

Changes to this policy are published in this file, and its history is public. For questions, open an issue at <https://github.com/duduk233/point2ai/issues>.

---

## 隐私政策

更新日期：2026 年 12 月 24 日

本政策适用于 Microsoft Edge 上的 point2ai 扩展；在其他 Chromium 内核浏览器中使用时，代码与政策相同。

**概括：** point2ai 没有服务器、账号、统计或广告。你的批注只留在你的电脑上，除非你自己把它粘贴到别处。

**读取什么。** 只有在你开始批注之后，并且只针对你选中的元素：页面网址与标题、窗口大小；元素的选择器、位置、可见文字、截短的 HTML 与计算样式；开发环境下组件的源码文件与行号（为此可能会从页面自身使用的地址加载它的脚本和 source map）；你写下的修改要求。写进提示词之前，会先去掉输入框内容，以及 HTML 和网址中看起来像密码、令牌或密钥的内容。识别依据是常见命名和格式，可能有遗漏，分享前请看一眼预览。在本机页面（`127.0.0.1` 与 `localhost`）上，还有一小段脚本会记住你最后一次右键点击的元素，用于「批注此元素」；它只存在内存里，不会发送出去。

**发往哪里。** 「复制」和「提交」会把提示词写入剪贴板。如果你在自己电脑上运行了 point2ai Hub，「提交」会把批注发送到 `127.0.0.1`，并附上页面截图（可关闭），保存在本机 `~/.point2ai`；你接入 Hub 的 AI 工具可以读取它们，之后的处理适用那些工具自己的条款。扩展也会向 Hub 获取 AI 想标在页面上的内容。实验性的 WebMCP 选项默认关闭，开启后页面脚本可以读取你在该页面上的批注。不会向开发者发送任何数据，也不会出售、用于广告或与第三方共享。

**保存什么。** 浏览器的扩展存储里只有设置：本地服务端口、语言、WebMCP 选项。未提交的批注只在页面内存中，关闭或刷新页面即消失。卸载扩展会删除设置；Hub 保存的数据会留在 `~/.point2ai`，直到你删除或被更新的批注替换。

**变更与联系。** 政策变更会更新在本文件中，历史记录公开可查。有问题请在 <https://github.com/duduk233/point2ai/issues> 提出。
