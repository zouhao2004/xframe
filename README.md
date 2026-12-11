<div align="center">

# XFrame · X 视频截帧

**从 X 视频里，截下那一帧。**

打开 X / Twitter 视频链接，满屏播放，拖动时间轴逐帧定位，以**视频原始分辨率**保存无损 PNG 截图。

[![在线使用](https://img.shields.io/badge/在线使用-GitHub%20Pages-ff7a45?style=for-the-badge&logo=github&logoColor=white)](https://zouhao2004.github.io/xframe/)
[![本地版](https://img.shields.io/badge/本地版-Node.js%2024%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](#本地版)

</div>

![XFrame 界面](preview.png)

## 简介

XFrame 是一个专门为 X（Twitter）视频设计的截帧工具。它不做转码，也不截图整个浏览器窗口：解析帖子后自动选择最高画质的 MP4 版本，在满屏播放器里定位到目标画面，再按视频解码分辨率导出 PNG。

提供两种使用方式：

| | 在线版（GitHub Pages） | 本地版（Node.js） |
| --- | --- | --- |
| 打开方式 | [zouhao2004.github.io/xframe](https://zouhao2004.github.io/xframe/) | 双击 `启动 XFrame.bat` |
| 视频来源 | 浏览器直连 X 媒体 CDN | 本机 Node 代理，自动走系统代理 |
| 适合网络 | 浏览器能访问 `video.twimg.com` | X 被墙、需要代理的网络 |
| 安装 | 无需安装 | 需要 Node.js 24+ |
| 截图画质 | 原始分辨率 PNG | 原始分辨率 PNG |

> GitHub Pages 只能托管静态页面，不能运行 Node 服务。在线版通过 FxTwitter 解析帖子，并让浏览器用 CORS 直连 X 的 MP4；如果所在网络无法访问 X 媒体 CDN，请使用本地版。

## 功能

- **打开 X / Twitter 视频帖子**：支持 `x.com`、`twitter.com`、`mobile.twitter.com`、`/i/status/` 等链接，也支持 `video.twimg.com/...mp4` 直链。
- **最高画质**：读取全部 MP4 变体，按「分辨率 → 码率」选择最高版本，不转码、不压缩。
- **满屏播放**：视频铺满窗口；播放时顶部信息和底部控制栏自动淡出，移动鼠标恢复。
- **滑动定位**：时间轴精度 0.01 秒，拖动时画面实时跟随。
- **单帧微调**：`,` / `.` 前后移动约 1/30 秒，补足关键帧之间的精度。
- **无损截图**：按 `videoWidth × videoHeight` 原始像素绘制 Canvas，导出 PNG，不受窗口大小影响。
- **复制当前帧**：一键把当前帧 PNG 写入剪贴板。
- **下载原片**：保存当前视频的最高画质 MP4。
- **多视频帖子**：自动显示「视频 1 / 视频 2」切换。
- **全屏 / 快捷键**：`S` 截图、`F` 全屏、`Space` 播放暂停。

## 在线版

打开 **<https://zouhao2004.github.io/xframe/>**，粘贴 X 视频链接即可。

在线版是纯静态页面，工作方式：

1. 通过 [FxTwitter](https://github.com/FxTwitter) 公开 API 获取帖子与视频变体（CORS）；
2. 自动选择最高分辨率 / 码率的 MP4；
3. 给 `<video>` 设置 `crossorigin="anonymous"`，直接向 `video.twimg.com` 请求视频（X 的 CDN 支持 CORS）；
4. 用同源 Canvas 导出 PNG（视频需允许 CORS，否则 Canvas 会被污染）。

如果视频一直缓冲，通常是浏览器网络无法访问 `video.twimg.com`，开启代理后重试，或改用下面的本地版。

## 本地版

需要 **Node.js 24 或更高版本**（自动使用系统代理需要 Node 24 的 `NODE_USE_ENV_PROXY` 支持）。

### 双击启动（推荐）

双击 **`启动 XFrame.bat`**。脚本会：

1. 自动寻找可用的 Node.js（优先 Node 24+，也会寻找 DeepSeek Harness 自带运行时）；
2. 读取 Windows 系统代理并注入 `HTTPS_PROXY`；
3. 启动本地服务并打开 <http://127.0.0.1:5180>。

### 命令行

```powershell
cd xframe
$env:NODE_USE_ENV_PROXY = "1"
$env:HTTPS_PROXY = "http://127.0.0.1:7897"   # 改成你的代理端口；不需要代理可省略
node server.mjs
```

然后打开 <http://127.0.0.1:5180>。默认只监听 `127.0.0.1`，不会暴露到局域网。

## 使用

1. 粘贴 X 视频帖子链接，回车或点「打开视频」。
2. 点击画面中央播放，或直接拖动底部时间轴定位。
3. 点击「截取画面」（或按 `S`）保存 PNG；点击复制图标可复制当前帧。
4. 需要原片时点右上角「下载原片」。

### 快捷键

| 按键 | 功能 |
| --- | --- |
| `Space` | 播放 / 暂停 |
| `←` / `→` | 后退 / 前进 1 秒 |
| `Shift` + `←` / `→` | 后退 / 前进 5 秒 |
| `,` / `.` | 上一帧 / 下一帧（约 1/30 秒） |
| `S` | 保存无损 PNG |
| `F` | 全屏 / 退出全屏 |
| `M` | 静音 / 取消静音 |
| `Home` / `End` | 跳到开头 / 结尾 |

## 关于画质

- 解析器读取帖子里的全部 MP4 变体，选择像素面积最大的版本；同分辨率下选码率更高的版本。
- 截图使用 `canvas.drawImage(video, …)`，输出尺寸等于视频解码分辨率，例如 `1288×720` 或 `1920×1080`，不是当前窗口尺寸。
- 如果帖子只有 HLS（`.m3u8`）而没有 MP4 变体，当前版本会提示没有可截取的视频；X 的普通视频帖子通常都带 MP4 变体。
- 网页上显示的画面可能被浏览器缩放，但截图始终是原始像素。

## 网络 / 代理

在部分网络（例如中国大陆）中，`x.com`、`pbs.twimg.com`、`video.twimg.com` 不可直接访问。

- **在线版**：浏览器必须能访问 `api.fxtwitter.com` 和 `video.twimg.com`；否则用本地版。
- **本地版**：Node 服务代理视频和图片请求，启动脚本会自动读取 Windows「Internet 选项」里的 HTTP/HTTPS 代理（如 Clash / Vortex 的 `127.0.0.1:7897`）。
- 如果自动识别失败，可以手动设置 `HTTPS_PROXY` 环境变量后启动。
- 代理必须覆盖 `video.twimg.com` 和 `pbs.twimg.com`；只代理网页、不代理视频 CDN 会导致视频加载失败或一直缓冲。

## 常见问题

**在线版打开后一直显示「正在解析帖子…」**
检查浏览器能否访问 `api.fxtwitter.com`。如果 X 整体被墙，请使用本地版。

**在线版能解析出作者和封面，但视频一直缓冲 / 加载失败**
浏览器无法访问 `video.twimg.com`。开启代理，或使用本地版。X 视频 CDN 会拒绝来自 `localhost` 的 Referer，因此播放器使用 `referrerpolicy="no-referrer"`。

**本地版提示端口 5180 被占用**
关闭旧实例，或设置环境变量 `PORT` 后启动：

```powershell
$env:PORT = "5199"
node server.mjs
```

**截图尺寸和视频标注的 1080p 不一样**
X 的帖子元数据可能标注源尺寸，但实际提供的最高 MP4 变体是 720p。XFrame 以实际加载的 MP4 变体为准，截图尺寸就是该变体的解码尺寸。

**Node 版本较低**
需要 Node.js 24+；启动脚本会优先寻找 24+ 的 Node。Node 20/22 不支持自动代理能力。

## 隐私

- 不要求 X 账号、Cookie 或 API Key。
- 解析、截图都在浏览器 / 本机完成，不上传视频或截图。
- 在线版只请求 FxTwitter 和 X 的媒体 CDN；本地版只监听 `127.0.0.1`，外部设备无法访问。

## 文件结构

```
xframe/
├─ public/                 # 本地版前端
│  ├─ index.html
│  ├─ styles.css
│  ├─ app.js
│  ├─ static-resolver.js   # 在线版解析器（FxTwitter + 直连 CDN）
│  └─ favicon.svg
├─ docs/                   # GitHub Pages 构建产物（由 scripts/build-pages.mjs 生成）
├─ scripts/
│  └─ build-pages.mjs
├─ server.mjs              # 本地 Node 服务：解析、代理、Range 流式传输
├─ start.ps1
├─ 启动 XFrame.bat
├─ package.json
└─ README.md
```

## 实现要点

- 本地版把 X 视频以支持 `Range` 的方式流式转发给浏览器，拖动进度条时按需请求片段，不需要先下载完整视频。
- 本地版媒体和封面都走同源代理，Canvas 不会被跨域污染，因此能直接导出截图。
- 在线版给视频设置 `crossorigin="anonymous"`，利用 X CDN 的 CORS 响应保持 Canvas 可读。
- 帖子解析结果在本地版缓存 5 分钟；视频请求使用浏览器 HTTP 缓存，重复拖动不会重复解析帖子。

## 构建 GitHub Pages

修改 `public/` 后，重新生成 `docs/`：

```bash
npm run build:pages
```

Pages 设置：**Source → Deploy from a branch → `main` / `docs`**。
