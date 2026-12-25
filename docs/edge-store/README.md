# 发布到 Microsoft Edge 加载项商店

上架要填的内容都在这个目录里，按下面的顺序复制即可。流程依据微软官方文档（2026 年 12 月查阅）：[注册开发者账号](https://learn.microsoft.com/microsoft-edge/extensions/publish/create-dev-account)、[发布扩展](https://learn.microsoft.com/microsoft-edge/extensions/publish/publish-extension)、[开发者政策](https://learn.microsoft.com/legal/microsoft-edge/extensions/developer-policies)。

## 1. 注册开发者账号（只需一次）

打开 <https://partner.microsoft.com/dashboard/microsoftedge/public/login>，用个人 Microsoft 账号登录，不支持工作或学校账号。注册免费。

- **账号类型**选「个人」（Individual），验证较快；「公司」需要几天到几周。类型和国家/地区注册后不能改。
- **发布者名称**会公开显示在商店里，最多 50 个字符，不能与他人重复。
- 开发者协议需要你本人阅读并接受。

## 2. 准备安装包

```sh
npm ci
npm run build
npm run pack -w @point2ai/web-extension
```

得到 `packages/web-extension/release/` 下的 `.zip`。每次更新都要先提高 `packages/web-extension` 里 `package.json` 和 `manifest.json` 的版本号。

## 3. 新建扩展并填写

在仪表板点 **Create new extension**，依次完成：

| 页面 | 填写内容 |
| --- | --- |
| **Packages** | 上传上一步的 `.zip`，等待校验通过后继续 |
| **Availability** | Visibility 选 **Public**；Markets 保持全部 |
| **Properties** | Category 选 **Developer tools**（以页面实际选项为准）；Website 填 `https://github.com/duduk233/point2ai`；Support contact 填 `https://github.com/duduk233/point2ai/issues`；不含成人内容 |
| **Privacy** | 见 [privacy-answers.md](privacy-answers.md) |
| **Store listings** | 英文见 [listing.en.md](listing.en.md)，中文见 [listing.zh-CN.md](listing.zh-CN.md) |

点 **Publish** 后，把 [certification-notes.md](certification-notes.md) 的内容贴进 **Notes for certification**，再确认提交。审核最长 7 个工作日。

提交前请确认隐私政策链接 <https://github.com/duduk233/point2ai/blob/main/PRIVACY.md> 能公开打开，也就是 `PRIVACY.md` 已经在 `main` 分支上。

## 4. 图片

都在 [images](images) 目录，文件名带 `en` 的用于英文页面，带 `zh-CN` 的用于中文页面。

| 商店字段 | 文件 |
| --- | --- |
| Extension logo（必填） | `logo-300.png` |
| Small promotional tile | `tile-small-440x280.*.png` |
| Large promotional tile | `tile-large-1400x560.*.png` |
| Screenshots | `screenshot-1-area.*.png`、`screenshot-2-element.*.png`、`screenshot-3-prompt.*.png` |

## 上架之后

拿到商店链接后，更新仓库的 `README.md` 和 `README.zh-CN.md`，把「从源码加载」改为「从商店安装」。
