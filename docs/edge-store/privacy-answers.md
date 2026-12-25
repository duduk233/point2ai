# Privacy page answers

## Single purpose description

```text
point2ai lets a user select elements on a web page, describe a change to them, and turn that into a text prompt for an AI coding tool.
```

## Permission justification

| Permission | Text |
| --- | --- |
| `activeTab` | Gives access to the current page only after the user starts annotating it from the popup, the context menu, or the keyboard shortcut. Also used for the optional screenshot when the user submits. |
| `scripting` | Adds the annotation interface to the page the user chose to annotate, and reads the source location of the selected component. |
| `storage` | Saves the user's settings on the device: local service port, language, and the WebMCP option. |
| `clipboardWrite` | Copies the finished prompt to the clipboard when the user chooses Copy or Submit. |
| `contextMenus` | Adds "Annotate this page" and "Annotate this element" to the context menu. |
| `alarms` | Checks once a minute whether the optional service on the user's own computer is running, so that notes from the user's AI tool can appear on the page. |
| Host permissions `http://127.0.0.1/*`, `*://*.localhost/*` | Connects to the optional open-source point2ai service on the user's own computer, and supports pages under development that are served from that computer. No remote hosts are requested. |

## Are you using remote code?

**No.** All code is in the package. The extension may read a page's own scripts and source maps as text to find a source line; it never runs them.

## Data usage

The extension reads **website content** (selected elements, page address, and title) to build the prompt the user asked for. It is processed on the user's device and is not sent to the developer or third parties. If the form asks about data that is *collected*, tick **Website content** to be on the safe side, and confirm the statements that data is not sold, not used for unrelated purposes, and not used for creditworthiness.

## Privacy policy URL

```text
https://github.com/duduk233/point2ai/blob/main/PRIVACY.md
```
