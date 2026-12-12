<div align="center">

<img src="assets/icon.png" width="84" height="84" alt="reMU Studio UI icon" />

# reMU Studio UI (`remu-studio`)

**源自 iCodexHost (reMU) 的 CodexHost 界面美学与高效多任务工作台扩展**  
*An iCodexHost (reMU)-inspired visual studio, multi-pane tab workspace, offline EmbedPDF viewer, and inline file editor for **CodexHost** (Desktop Shell & Web).*

[![Version](https://img.shields.io/badge/version-v0.5.6-7aa2f7?style=flat-square)](https://github.com/mythezone/codexhost-ext-remu-studio/releases)
[![CodexHost](https://img.shields.io/badge/CodexHost-Extension%20v2-52c496?style=flat-square)](https://github.com/BytePioneer-AI/codex-host)
[![License: MIT](https://img.shields.io/badge/license-MIT-e2b05c?style=flat-square)](LICENSE)

</div>

---

## 界面预览 / Screenshots

### 夜间工作台 · 东京午夜主题（三层联动标签 + 任务包 + 正圆形 SVG 流光环）
![reMU Studio Dark Workspace — Tokyo Midnight](assets/screenshot-workspace-dark.png)

### reMU 界面工坊设置页（9 套主题画廊 + 8 款正圆形运行动效 + 一键返回对话）
![reMU Studio Settings Page — 9 Themes & 8 Circular Working Rings](assets/screenshot-studio-dark.png)

### 浅色阅读模式 · Editorial Studio（暖白纸墨）
![reMU Studio Light Workspace — Editorial Studio](assets/screenshot-workspace-light.png)

### 深色原生无缝适配 & 顶部快捷主题切换器
![CodexHost Native Dark Mode & 9-Theme Quick Switcher](assets/screenshot-native-dark-themes.png)

---

## 核心特性 / Features

### 1. 9 套视觉主题引擎（浅色 & 深色全适配）
| 主题名称 | 风格定位 | 深色推荐 |
| --- | --- | :---: |
| **Editorial Studio** | 暖白纸墨 / 浓缩咖啡深色，阅读优先 | — |
| **Ambient Fluid** | Grok × Liquid Glass 光感流体与柔光氛围 | — |
| **Tactical Instrument** | 高对比度工业精密仪表控制台 | — |
| **东京午夜 (Tokyo Midnight)** | 深邃靛蓝夜幕，高对比代码聚焦 | 🌙 夜间配色 |
| **北欧极夜 (Nordic Aurora)** | 极地青灰与冰川蓝，久看不累低视觉疲劳 | 🌙 夜间配色 |
| **暮色丝绒 (Rosé Velvet)** | 暗梅绒夜与玫瑰金，柔和暮光质感 | 🌙 夜间配色 |
| **深夜苔林 (Forest Matcha)** | 幽林松炭与翡翠绿，沉静专注氛围 | 🌙 夜间配色 |
| **黑曜流金 (Obsidian Amber)** | 深邃 OLED 黑曜石与暖珀金，低蓝光无眩光 | 🌙 夜间配色 |
| **原生默认配色 (Native)** | 完整融合 CodexHost 原生浅色与深色变量，仅启用增强交互 | — |

### 2. 正圆形对话头像、48 款矢量图标与 8 种圆形 SVG 运行动效
- **全自研内嵌矢量图标**：内置 6 大分类 **48 款项目/对话图标**、12 款主机图标与常用 Harness 兜底图标，完全脱离系统字体/Emoji 依赖，在 macOS 与 Windows 上均无空白方块。
- **清晰几何语义**：项目统一使用圆角矩形（`squircle`），对话头像强制正圆形裁切（`corner-shape: round` + `clip-path: circle(50%)`）。
- **8 种正圆形 SVG 流光环**：彗星流光、日冕光晕、棱镜极光、声呐涟漪、星轨微光、双弧律动、声波共振、极简流影——全部采用纯 SVG `<circle>` 数学圆环，旋转丝滑不晃动。
- **子代理等待中继态**：当主对话正在等待委派的子对话完成时，头像外圈自动切换为专属的琥珀/紫罗兰双星中继轨道动画。
- **卡片个性装饰**：支持 16 色自适应深浅色填充、4 种图标着色模式（单色/双色/渐变/多彩）、7 种卡片边框（含流光彩虹 `flowingRainbow`）与 20+ 贴纸。
- **iPad 端配置互通**：支持一键导出 / 导入 JSON，主机标签（`hostTagStyles`）、项目与对话样式与 iCodexHost iPad 端保持字段兼容。

### 3. 三层联动标签栏 & VS Code 风格自由分屏
- **项目、对话与子对话**：第一行切换项目并显示任务状态，悬停可查看已打开的会话数。第二行显示对话页签，点击分支图标旁的数字即可查看全部子对话。打开子对话后，第三行保留「主线」入口和已打开的分支，下划线标出当前位置。关闭最后一个分支后，第三行自动收起。
- **并行工作**：在同一窗格切回对话时，恢复上次查看的已打开分支。点击「主线」即可回到主对话。子对话需要处理时，分支入口显示感叹号，相关子对话会排在菜单的主线下方。多个主机的项目同时打开时，远程项目显示主机来源。
- **全宽标签栏**：打开右侧预览或终端时仅在对话内部切分，保持顶部标签栏宽度。
- **自由分屏与拖拽**：支持单窗、左右、上下、三列、左一右二、四宫格预设，支持拖拽标签页调整顺序、跨窗移动以及拖拽至边缘自动拆分，窗格间距可自由拖拽调整。
- **全层级右键菜单**：项目标签可快速列出并添加项目对话到下级标签；对话标签可添加子对话到次级标签、调用原生重命名（中文 IME 输入安全）、自定义样式、浮出或分屏。
- **紧凑型服务器栏**：左侧多主机标签采用紧凑外翻标签样式，支持鼠标滚轮横向滚动、按住拖拽平移以及自定义主机别名/图标/颜色，并准确归类远程服务器项目与对话。

### 4. 侧栏项目任务包（`任务包`）与子对话浮窗
- **项目任务包**：右键项目可新建任务包文件夹（支持自定义图标、配色与重命名），直接拖拽本项目对话进出任务包，或右键任务包直接在包内新建对话。包内对话与外部保持 100% 一致的运行动效、子对话展开、重命名和右键菜单。
- **智能子对话折叠与可置顶浮窗**：子对话默认折叠为右侧紧凑数字徽章；点击已在标签页打开的子对话时直接聚焦对应标签，否则弹出可自由拖拽/缩放的悬浮窗口；顶部支持 **Pin 置顶**（跨对话常驻）与 **跨应用画中画置顶**。

### 5. 离线 EmbedPDF 预览、文本在线编辑保存与用量球停靠
- **离线 EmbedPDF v3（PDFium WASM）**：完整离线打包在扩展内部，零外部网络请求、不误跳系统浏览器，支持全文检索、缩略图、目录大纲、批注高亮、签名、表单与深浅色主题同步，也可一键切回原生预览。
- **文档在线编辑保存**：在右侧文本 / 代码 / Markdown 预览栏增加「编辑」按钮（快捷键 `Ctrl/⌘+E`），支持行号、查找替换、`Ctrl/⌘+S` 原子写入以及并发修改冲突检测（防止覆盖 Agent 刚刚改写的文件）。
- **悬浮配额球水平停靠 + GitHub Copilot 实时用量**：将新版 CodexHost 右侧边缘的悬浮用量球水平收纳至对话底部状态栏（与 GitLab 仓库等插件同行排列），并在原有 Gemini / Codex / Cursor 之外实时接入 **GitHub Copilot** 用量环与弹层详情（套餐徽章、剩余次数、重置倒计时，与原生刷新按钮联动）。
- **便捷导航**：`reMU 界面工坊` 设置页左上角新增「← 返回对话」按钮，无需手动点选侧栏对话即可一键回到上次会话。

### 6. 内置离线 CodeMirror 6 多根目录 IDE & 项目多本地目录
- **开源离线 CodeMirror 6 工作区 IDE**：直接取代 CodexHost 本地只读文件工作区（远程会话保持原生，并保留右上角一键「原生」回退），支持**直接新建文本文档与文件夹**（含一键新建 `notes.md` / `untitled.txt`）、15+ 编程语言高亮、代码折叠、多光标、查找替换、重命名、删除、全项目全文搜索跳转、Markdown 实时预览、图片与 PDF 预览，以及 `Ctrl/⌘+S` 原子防冲突保存。
- **单项目多本地目录（补齐原版 Codex 多目录体验）**：在侧栏项目右键菜单、顶部项目标签右键菜单或 IDE 顶栏点击 **「添加 / 管理本地目录…」**，通过系统原生文件夹选择器（macOS / Windows / Linux）或手动路径即可为同一项目挂接多个本地目录；IDE 自动切换为多根目录资源树（可折叠分组、跨目录重名标签互不冲突、跨全部目录过滤与全文检索），并支持一键将项目全部本地目录路径插入当前对话输入框。

### 7. 跨项目共享 Agent 交互浏览器（持久化 Chrome + 内置 MCP / CDP / CLI）
- **全面接管侧栏浏览器（支持一键切回原生）**：自动接管 CodexHost 桌面端（Tauri WKWebView/WebView2）与 Web 端内置侧栏浏览器，同时在顶部标签栏提供一键快捷展开入口；底层驱动本机 Chrome / Edge / Brave 持久化 Profile（`~/.codexhost/remu-browser/profiles/<name>`），跨项目、跨对话共享登录态与 Cookie，彻底免去每次让 Agent 重新登录的烦恼。
- **人机协同实时画面与内置标准 MCP Server + CDP 端点**：
  - 点「＋」新建标签并聚焦地址栏，直接在地址栏回车则替换当前页。右侧栏的不同浏览器标签可以分别打开同一网址，切回时恢复各自的页面。
  - 仅推送当前标签的画面。本地优先使用回环 WebSocket，无法直连时使用宿主鉴权 RPC。RPC 在输入、滚动和导航时加快取帧，空闲时降低频率，连续输入按序发送。
  - 内置标准 **Streamable HTTP MCP Server**（`http://127.0.0.1:9334/mcp`，18 项语义化 `@eN` 浏览器交互工具）、自动生成 **Stdio MCP 桥接**（`~/.codexhost/remu-browser/remu-browser-mcp.mjs`）与低 Token **独立 CLI**（`remu-browser-cli.mjs`），并同时暴露标准 **CDP 端点**（`http://127.0.0.1:9333`）供 `@playwright/mcp` / `chrome-devtools-mcp` 直接附着复用登录态。
  - 在浏览器 `Agent / MCP` 抽屉或「reMU 界面工坊」设置页，一键点击即可自动写入 **Codex (`~/.codex/config.toml`)**、**Claude Code (`~/.claude.json`)**、**Copilot (`~/.copilot/mcp-config.json`)** 的 MCP 配置（自动留存 `.remu-bak` 备份）。
- **可视化 Cookie 与多 Profile 管理**：支持按域名搜索、查看/新增/删除/清空 Cookie、创建并切换多套持久化 Profile、以及一键导出 / 导入 Playwright 兼容的 `storageState.json` 与 Cookie JSON；亦支持一键「弹出真 Chrome 窗口」以完成扫码或 Passkey 验证。
- **完整弹窗、文件上传与 `~/Downloads` 下载管理**：
  - 完整捕获并可视化交互 JS `alert` / `confirm` / `prompt` / `beforeunload` 弹窗（不再被静默取消），完整保留真实 `window.open` OAuth 弹窗并在关闭后自动切回原标签，支持系统原生文件选择器响应网页上传。
  - 默认自动下载至系统 **`~/Downloads`**（可自定义路径，并可选开启「下载前弹出确认条」改名或取消），底部下载栏实时显示进度与保存路径，提供 **在文件夹显示**、**直接打开** 与 **一键插入路径到对话输入框**。

---

## 安装方式 / Installation

### 方式一：通过 CodexHost 插件市场安装（推荐）
在 CodexHost 中打开左侧 **插件中心（Plugins）**，搜索 **reMU Studio UI**（或 `remu-studio`），点击 **安装** 并启用即可。

### 方式二：通过 GitHub Release ZIP 安装
1. 前往 [GitHub Releases](https://github.com/mythezone/codexhost-ext-remu-studio/releases) 下载最新版本的 `remu-studio.zip`。
2. 在 CodexHost 中打开 **插件 → 安装 → 上传 ZIP**（或直接拖入 `remu-studio.zip`），启用 **reMU Studio UI**。

### 方式三：从源码构建并安装到本机

仅源码构建需要 [Node.js LTS（含 npm）](https://nodejs.org/zh-cn/download) 和 [Git](https://git-scm.com/downloads)。先启动本机 CodexHost，再执行下列命令。若只需要生成 ZIP，将最后一行换成 `npm run pack`。

```bash
git clone https://github.com/mythezone/codexhost-ext-remu-studio.git
cd codexhost-ext-remu-studio
npm ci
npm run install:local
```

### 文件预览需要安装什么？

**通过插件市场或 Release ZIP 安装后，打开项目里的 PDF、文本和图片无需再装命令行工具。** ZIP 已包含 EmbedPDF、PDFium WebAssembly 和 CodeMirror 6。CodexHost 官方桌面安装包会启动扩展后端，无需单独安装 Node.js、Python、Poppler 或 Adobe Acrobat。GitHub 自动生成的 `Source code (zip)` 只含源码，请选择名为 `remu-studio.zip` 的安装包。

| 使用场景 | 需要准备什么 |
| --- | --- |
| 对话中的本地文件链接 | 右键链接，选择「在 CodexHost 中打开」。文件必须在该会话对应的主机上存在且可读。把项目发给别人时，请一起传输文件，并优先使用 `[报告](docs/report.pdf)` 这样的项目相对路径。 |
| 内置 IDE 的 Markdown 预览 | 打开 Markdown 文件，点工具栏的眼睛图标进入预览。链接按该文档所在目录解析，例如 `[报告](../docs/报告%20A.pdf)`。文件须位于同一项目根目录内。 |
| 浏览器或另一台设备连接 CodexHost | 使用支持 WebAssembly、Web Worker 和 gzip 解压的新版浏览器。文件位于运行 CodexHost 的主机上，插件安装包不会复制项目文件。远程会话还需要对端支持工作区文件读取。 |
| 「用默认应用打开」或「打开所在文件夹」 | 桌面系统需有对应文件的默认应用。macOS 可用「预览」，Windows 可用 Edge。Debian / Ubuntu 桌面可执行 `sudo apt install xdg-utils evince`，再用 `xdg-open ./docs/report.pdf` 检查系统关联。 |
| 通过 reMU 的共享浏览器访问网页链接 | 仅此功能需要在运行 CodexHost 的机器上安装受支持的浏览器。可从 [Chrome 官网](https://www.google.com/chrome/) 安装，Windows 也可直接使用 Edge，Debian 可执行 `sudo apt install chromium`。自动探测失败时，在「reMU 界面工坊」的「自定义浏览器路径」填写可执行文件的完整路径。 |

**文件链接打不开时**，先在同一会话中打开项目内一个小的 `.txt`，再试同目录的 PDF。

- 两种文件都打不开时，先核对链接、项目目录和运行 CodexHost 的账号是否有读取权限。另一台机器上的 `/Users/用户名/…`、`C:\Users\用户名\…` 等绝对路径需要换成接收方实际路径。
- 仅 PDF 异常时，在右侧预览栏点击「EmbedPDF」切回原生预览，或在「reMU 界面工坊」关闭「使用 EmbedPDF 取代默认 PDF 预览」。原生正常时，更新 CodexHost 和浏览器并重新导入完整安装包。使用反向代理时，确认同源的扩展静态资源和工作区下载请求能通过。
- 仅内置 IDE 异常时，点右上角「原生」对照。IDE 支持预览最大 64 MiB 的 PDF、4 MiB 的图片和 12 MiB 的文本。关闭 PDF 增强或引擎加载失败时，IDE 的 PDF 标签提供下载按钮。较大文件的读取通过宿主分块传输，局域网客户端无需配置回环端口。大文本写回仍可能依赖主机的本地服务，跨设备编辑前请先确认保存成功。

---

## 常用交互与快捷键 / Quick Tips

| 操作 | 效果 |
| --- | --- |
| `Alt + 点击` 侧栏项目 / 对话 / 主机标签 | 快速打开对应的图标与样式自定义弹窗 |
| 右键项目行 / 顶部项目标签 | 新建任务包、浏览并打开该项目对话、重命名、自定义样式 |
| 点击对话页签的分支数量 | 查看、切换或打开子对话。菜单中的勾选标记表示当前位置，待处理项优先显示 |
| 点击「主线」 / 子标签旁的关闭按钮 | 返回主对话 / 关闭对应子标签。关闭后台子标签时保持当前位置 |
| 右键对话标签 | 浮出为浮动窗口、浮出并置顶、向右侧/下方分屏、展开子对话标签 |
| 拖拽对话行到任务包 | 将对话归入或移出任务包（任务包中仍保留完整子对话与运行状态） |
| 文本预览栏 `Ctrl/⌘ + E` / `Ctrl/⌘ + S` | 切换在线编辑模式 / 原子保存修改到磁盘 |
| 顶部右上角主题按钮 | 一键在 9 套主题间切换，实时同步至所有分屏与浮窗 |

---

## 本地开发 / Development

```bash
npm install
npm run typecheck   # TypeScript 类型检查
npm test            # 运行核心模块单元测试
npm run build       # 构建 dist/（含离线 EmbedPDF 资源）
npm run pack        # 打包发布用 dist-release/remu-studio.zip
```

---

## 更新日志 / Recent Changelog

- **v0.5.6**
  - 在内置 IDE 直接预览 PDF，支持从 Markdown 预览点击项目内的 PDF、图片和文本相对链接。文件名可含中文和空格。
  - 通过 CodexHost 分块读取大文件，避免访问另一台机器时误连到浏览器所在设备，或因图片编码后超过单条消息限制而加载失败。
  - 修复侧栏「新建分区」短暂消失时搜索和筛选按钮左右跳动、加号反复淡入的问题。
  - 补充文件预览所需环境、可选组件安装步骤及跨机器路径排查方法。
- **v0.5.5**
  - 从侧栏项目菜单、顶部项目标签右键菜单或对话标签栏的「＋」打开「项目历史」。按 CH 当前项目归属分页查询，支持搜索已加载的对话标题和加载更早的记录。空白和已归档的对话不在列表中。
  - 侧栏分页、筛选和折叠时保留任务包及置顶关联。仅在另一个可见入口存在时才隐藏重复项，子对话展开按钮不可替换时保留原生入口。
  - 流式正文变化不再触发全界面扫描，单纯的时间戳变化不再重建顺序未变的标签栏。分屏先测量再定位，标签滚动限制在各自的标签栏内。
- **v0.5.4**
  - 修复右侧浏览器忽略新网址、点「＋」后立即回车覆盖原标签、切回侧栏显示错误页面的问题。多标签时可横向滚动，保留弹窗标签的关闭按钮。
  - 修复回车无法换行或提交表单，跟踪单页应用的地址变化，关闭网页弹窗后回到来源标签。
  - 复用 Chrome 当前页的画面流，避免旧页面截图阻塞新画面。按序传递键鼠事件，降低连续输入时的回显延迟。
- **v0.5.3**
  - 将设置移到功能导航下方。点击左上角箭头可一起收起新会话、功能导航和设置，保留项目与会话列表。
  - 在 macOS 上完全隐藏侧栏后，展开侧栏和新建会话按钮在项目标签行内居中，不再压住第二行。
  - 移除桌面端对话区外层的留白、圆角和阴影，让对话内容紧贴标签栏。
- **v0.5.2**
  - 置顶的项目和对话标签拥有独立滚动区域，滚动普通标签时仍可直接切换置顶项。
  - 在工作区 IDE 或文档预览中，保存期间继续输入的内容会保留未保存标记。文件被外部删除后，普通保存会提示冲突，明确选择覆盖后才会重新创建。
- **v0.5.1**
  - **彻底修复添加本地文件夹触发 `Extension backend could not complete the call` 的问题**：
    - 根因：CodexHost 扩展后端强制执行 10 秒单次 RPC 超时，超过 10 秒会直接 `SIGKILL` 整个扩展后端进程；此前在系统文件夹选择器弹窗期间同步阻塞等待导致超时杀进程，且后端抛出校验异常时会被宿主屏蔽为通用报错。
    - 将系统文件夹选择全面改为**非阻塞异步任务（`fs.pickLocalDirStart` / `Poll` / `Cancel`，单次调用 `< 20ms`）**，并在 macOS 上主动置顶弹窗且默认定位至当前项目上级目录，即使浏览选择超过数分钟也永不超时。
    - 新增**弹窗内即时本机文件夹浏览器（`fs.listLocalDirs`）**，支持零权限直接逐级浏览、快速过滤与一键 `+` 添加任意本地目录；并将 `fs.validateDir` 改为结构化返回清晰的中英文错误提示（目录不存在 / 路径不是文件夹）。
    - 同步加固 `quota.copilot` 的并行 Token 发现与 6 秒硬截止保护，防止弱网环境下触发宿主 10 秒超时。
- **v0.5.0**
  - **项目支持添加多个本地目录（补齐原版 Codex 多目录体验）**：
    - 在侧栏项目右键/`⋯` 菜单、顶部项目标签右键菜单与工作区 IDE 顶栏新增 **「添加 / 管理本地目录…」**（支持 macOS / Windows / Linux 系统原生目录选择弹窗、手动路径校验与 `~/` 展开），可将多个本地代码仓库或文档目录挂接到同一个 CodexHost 项目并持久化保存，支持一键将全部目录路径插入当前对话输入框。
    - 内置 IDE 自动升级为 **多根目录工作区（Multi-Root Explorer）**：以可折叠分组展示主目录与所有附加目录（各根目录支持独立新建文件/文件夹与移除）、按绝对路径隔离标签页（多目录同名 `README.md` 可同时打开并自动区分来源），并支持跨全部根目录的文件过滤与全文搜索跳转。
  - **配额悬浮球新增 GitHub Copilot 实时用量**：
    - 后端新增只读 `quota.copilot` RPC，自动发现本机 GitHub Copilot / `gh` 登录态并实时查询 `api.github.com/copilot_internal/user` 配额（零 Token 泄露至前端、3 分钟缓存并支持手动强制刷新）。
    - 在对话底部水平配额胶囊中将 **GitHub Copilot** 作为第 4 枚实时环形用量指示器与 Gemini / Codex / Cursor 并列展示（自动消除冗余 `+1`），点击展开的原生配额弹层中同步注入风格一致的 **GitHub Copilot** 卡片（套餐标识、高级请求剩余百分比与次数、进度条及重置倒计时，点击弹层刷新按钮同步更新）。
  - **内置离线开源 CodeMirror 6 IDE 取代只读文件工作区**：
    - 离线打包 CodeMirror 6 引擎（支持 JS/TS/JSX/TSX、Python、Rust、Go、C/C++、HTML、CSS、JSON、Markdown、YAML、SQL、XML 等 15+ 语言，随宿主自动切换深浅色主题），解决原工作区无法直接新建文本文档的问题，提供一键新建文档/文件夹、行内重命名、删除、全文检索跳转、Markdown 预览、图片查看与 `Ctrl/⌘+S` 原子防冲突保存（保留一键「原生」回退，远程主机自动保持原生树）。
  - **内置 Agent 交互浏览器流畅度与交互全面精修**：
    - 修复浏览器画面卡顿、视口宽高不同步与高 DPI 点击偏移（强制 2× 渲染配合 `deviceScaleFactor: 0` 实现 1:1 坐标点击），采用全局单调 `globalFrameSeq` + 切标签即时首帧推送彻底解决切回旧标签黑屏/不刷新问题。
    - 新增真 `<textarea>` 输入/中文输入法/粘贴承接、页面实时鼠标指针样式同步（`text`/`pointer`/`grab` 等）以及输入框闪动光标定时补帧；启动参数彻底禁用 Chrome 自动更新检测；移除地址栏下方闲置浅蓝条（仅 Agent 活跃操作时浮层提示）；修复 `Agent / MCP` 一键写入响应与抽屉底部日志遮蔽问题。
- **v0.4.0**
  - **跨项目共享 Agent 交互浏览器（全面接管 CodexHost 默认侧栏浏览器）**：
    - 零新增运行时依赖实现 RFC 6455 WebSocket 引擎、Chrome CDP 持久化浏览器管理器与标准 Streamable HTTP MCP Server（18 项工具：`browser_status` / `browser_tabs` / `browser_navigate` / `browser_snapshot` / `browser_click` / `browser_fill` / `browser_type` / `browser_press_key` / `browser_hover` / `browser_scroll` / `browser_screenshot` / `browser_evaluate` / `browser_wait_for` / `browser_handle_dialog` / `browser_console` / `browser_network` / `browser_cookies` / `browser_downloads`）。
    - 自动生成 `~/.codexhost/remu-browser/remu-browser-mcp.mjs`（Stdio MCP 桥接）、`remu-browser-cli.mjs`（Agent CLI）与 `runtime.json`，暴露标准回环 CDP 端口（默认 `http://127.0.0.1:9333`），并支持一键写入 Codex / Claude Code / Copilot MCP 配置。
    - 接管桌面壳 Tauri 原生子 WebView 与 Web 侧栏浏览器（自动收起原生槽位防遮挡，右上角保留「原生」一键回退按钮），并在顶部项目标签栏右侧提供 🌐 一键快捷浏览器抽屉入口；支持实时青色光环显示 Agent 正在操作的标签与点击位置。
    - 新增可视化 **Cookie 与多 Profile 管理器**（域名筛选、增删清空、Playwright `storageState.json` 导出导入、多 Profile 切换、一键弹出真 Chrome 窗口），完整支持 JS 弹窗（`alert`/`confirm`/`prompt`/`beforeunload`）、OAuth 弹窗与原生文件上传选择器。
    - 完整支持 **下载管理**（默认保存至系统 `~/Downloads`，可自定义路径及「下载前确认/重命名」开关），底部下载栏支持 **在文件夹显示**、**直接打开** 与 **一键发路径到当前对话输入框**。
- **v0.3.14**
  - **全新 48 款 Nano Banana 3D 质感图标系统（支持同步至 iCodexHost App）**：使用 Nano Banana 3 统一生成 6 大分类全套 48 款 Apple macOS / visionOS 空间质感 3D 微缩图标（`192×192` 透明底无白边 RGBA PNG，离线随扩展同源打包，深浅色自动适配），并输出独立清单 `assets/icons/index.json` 便于直接同步到 iPad/iOS App 端；在「reMU 界面工坊」可一键在「Nano Banana 3D 质感模型」与「经典双色矢量图标」之间实时切换。
  - **归档对话自动从任务包与标签页清除**：监听 `watchTree` 归档状态、原生侧栏归档操作与已展开项目列表变化，并在本地 `meta-cache` 同步剔除——任何已归档对话自动从所属任务包（同步消除幽灵占位行并更新计数）、第二层对话标签、第三层子对话标签、置顶对话与空项目标签中清除；取消归档时自动恢复。
  - **修复切换标签因已归档对话报错卡住的问题**：切换项目标签、关闭标签或点击「返回对话」前均自动剔除并跳过已归档对话，无缝落到同项目下一个可用对话；即使远程对话在其他端被归档触发宿主「已归档对话暂时无法查看」提示，也会立即拦截并自动清理失效标签、切回可用会话。
- **v0.3.13**
  - **对话框回车仅换行（`⌘+Enter` / `Ctrl+Enter` 快捷发送）**：禁止在主窗口与分屏对话框中直接按回车发送消息，普通回车始终换行（兼容 Chromium / Electron 与 Safari / WKWebView Lexical 编辑器）；快捷发送在 macOS 上使用 `⌘+Enter`，在 Windows/Linux 上使用 `Ctrl+Enter`，并完整保留中文输入法选词与 `/`、`@` 补全菜单高亮回车确认（可在「reMU 界面工坊」随时开关）。
  - **两层标签栏分段状态排序与对话置顶**：在项目标签行与对话标签行分别新增分段排序按钮；开启后标签不再紧贴左对齐，而是按清晰间隔分为四段——**已固定（Pin） → 最新有完成未读 → 小段间隔 → 正在运行 / 待处理 → 小段间隔 → 已完成并已查看**，对话标签同步支持右键「固定对话标签」与完全一致的四段分组排序。
  - **更紧凑的标签设计与双击关闭**：全面收紧三层标签栏高度、内边距与宽度占比，移除所有标签上的 `×` 关闭按钮，改为**双击关闭**（跨 DOM 刷新防丢击，固定标签防误关，右键菜单与中键仍保留关闭入口）。
- **v0.3.12**
  - **修复左右分屏左侧输入框裁切 + 悬浮球单窗显示 + 底部上下文长度展示**：在分屏模式下覆写桌面端 680px 最小内容宽度下限并加固 flex 容器防溢出，彻底解决左右分屏时左侧输入框及底栏被遮挡裁切的问题；全局多 Harness 悬浮配额球仅在主窗（左上角）底部显示，其余分屏窗口仅保留本对话的模型用量、`tok/s` 与上下文长度；新增底部内联「上下文长度」环形胶囊（实时展示已用/上限 Token 与占用百分比，如 `84K/200K · 42%`），避免与原生百分比重复。
  - **精简左上角折叠控制**：隐藏「新会话」行右侧多余的原生展开按钮，仅保留顶部 Logo 行**右对齐**的单一折叠按钮，统一控制「新会话」与功能导航区收起/展开。
  - **标签最小可读宽度、Safari 风格置顶项目标签与状态/数量徽章合并**：为三层标签设置不压缩最小可读宽度（保证至少完整显示首词），标签过多时支持鼠标滚轮顺滑横向滚动并自动记忆位置；项目标签右键新增「置顶标签页 / 取消置顶」（类似 Safari 置顶标签：固定左侧分隔线前、仅显示图标与合并状态/数量角标、屏蔽中键误关）；项目标签与带子对话的对话标签将运行/等待/未读状态直接合并至数量角标中，消除重复状态圆点。
  - **子对话标签按需加入（防过多遮挡）**：第三层「子对话标签」不再自动把所有委派子对话全部塞进标签栏，仅当用户手动点击/打开某条子对话（或从二级对话标签右键菜单选择）时才加入子对话标签，关闭后自动收起。
- **v0.3.11**
  - **全界面通用「返回对话」顶栏**：进入技能鸭等任意第三方插件页，以及默认的角色、插件、导入等非对话界面时，主区域顶部自动挂载清爽的「← 返回对话」导航条并显示将返回的原项目与对话标题，一键回到进入前的对话（且自动避让 macOS 红绿灯与移动端抽屉按钮，不与插件页自身标题栏重叠）。
  - **未读已完成对话 / 子对话 / 项目图标呼吸发光**：当任务完成且尚未阅读时，为侧栏对话与子对话的圆形头像添加正圆形翡翠绿 SVG 呼吸发光环，为含未读子对话的主对话提供柔和虚线光晕，为含未读完成项的项目图标、任务包图标及顶部三层标签同步呈现呼吸发光效果，点开阅读后自动消退（可在「reMU 界面工坊」开关）。
  - **左上角「新会话」与功能导航区支持折叠**：在侧栏左上角 CodexHost 图标与品牌名正后方新增紧凑折叠按钮，一键收起/展开「新会话」与下方功能入口以腾出更多项目与对话空间；侧栏收起为窄 Rail 时自动让位，状态持久化保存。
- **v0.3.10**
  - **主机标签栏支持勾选显示 / 隐藏**：在主机栏右侧筛选漏斗下拉菜单中新增「显示的主机标签」勾选区，取消勾选即可隐藏对应主机标签（隐藏当前选中主机时自动切回「全部」，支持一键「全部显示」并持久化，亦可在「reMU 界面工坊」页管理与随 JSON 配置导入导出）；修复中文宿主下 `本机` 主机键识别。
  - **已归属项目对话与外部「未归类」全面去重**：在侧栏 DOM、`SidebarIndex` 索引与顶部双层标签状态三层同步去重——已进入真实项目（含已折叠项目或项目任务包）的对话不再重复出现在远程「未归类」或外部未分组列表中，空重复分组自动收起；若项目被移除则自动恢复显示，置顶区不受影响。
- **v0.3.9**
  - 修复 Windows 端与远程服务器文件查看/编辑问题：统一规范化远程路径分隔符（`\` → `/`）、保留子路径 / Relay 前缀、失败预览卡片不再误挂编辑按钮或 EmbedPDF 遮罩，并在 EmbedPDF 无法读取远程 PDF 时自动回退至 CodexHost 原生预览。
  - 修复少量本机文件在编辑器中误报「文件不存在」或「二进制文件」的问题：支持 Windows 前导斜杠盘符路径（`/C:/...`）、`file://` URI、UNC/`~/` 路径、`:line:col` 后缀容错、macOS NFC/NFD Unicode 文件名回退、Windows UTF-16 LE/BE 文本读写，以及按会话解析 `cwd` 并在直读失败时自动回退至宿主工作区文件流。
  - 优化预览栏工具按钮挂载方式，避免在 React 管理的 header 节点中间执行 `insertBefore`。
- **v0.3.8**
  - 修复对话头像与外圈工作流光环受宿主 `superellipse` 影响呈圆角矩形的问题，全部升级为真圆形裁切与共享圆形 SVG 动效环。
  - 为「reMU 界面工坊」插件页左上角新增「返回对话」按钮，一键退出回到上次会话。
  - 修复夜间模式下选择「原生默认配色」时顶部标签栏与左侧主机栏发白割裂的问题。
  - 新增 5 套护眼夜间主题：**东京午夜、北欧极夜、暮色丝绒、深夜苔林、黑曜流金**。
  - 全新整理 README 与 4 张中英双语市场预览截图，完善插件市场元数据。
- **v0.3.7**
  - 全面内嵌自研矢量图标，修复 Windows 图标空白与项目标题展示问题。
  - 修复远程连接服务器对话误归入「未分类」的问题，支持远程项目动态重归类。

---

## License

[MIT](LICENSE)
