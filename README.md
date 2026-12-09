<div align="center">

<img src="assets/icon.png" width="84" height="84" alt="reMU Studio UI icon" />

# reMU Studio UI (`remu-studio`)

**源自 iCodexHost (reMU) 的 CodexHost 界面美学与高效多任务工作台扩展**  
*An iCodexHost (reMU)-inspired visual studio, multi-pane tab workspace, offline EmbedPDF viewer, and inline file editor for **CodexHost** (Desktop Shell & Web).*

[![Version](https://img.shields.io/badge/version-v0.3.12-7aa2f7?style=flat-square)](https://github.com/mythezone/codexhost-ext-remu-studio/releases)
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
- **浏览器外翻式三层联动标签**：第一层「项目标签」→ 第二层「对话标签」→ 第三层「子对话标签」，顶部标签栏全宽横跨，打开右侧预览/终端栏时仅在对话内部切分，不挤压顶部标签布局。
- **自由分屏与拖拽**：支持单窗、左右、上下、三列、左一右二、四宫格预设，支持拖拽标签页调整顺序、跨窗移动以及拖拽至边缘自动拆分，窗格间距可自由拖拽调整。
- **全层级右键菜单**：项目标签可快速列出并添加项目对话到下级标签；对话标签可添加子对话到次级标签、调用原生重命名（中文 IME 输入安全）、自定义样式、浮出或分屏。
- **紧凑型服务器栏**：左侧多主机标签采用紧凑外翻标签样式，支持鼠标滚轮横向滚动、按住拖拽平移以及自定义主机别名/图标/颜色，并准确归类远程服务器项目与对话。

### 4. 侧栏项目任务包（`任务包`）与子对话浮窗
- **项目任务包**：右键项目可新建任务包文件夹（支持自定义图标、配色与重命名），直接拖拽本项目对话进出任务包，或右键任务包直接在包内新建对话。包内对话与外部保持 100% 一致的运行动效、子对话展开、重命名和右键菜单。
- **智能子对话折叠与可置顶浮窗**：子对话默认折叠为右侧紧凑数字徽章；点击已在标签页打开的子对话时直接聚焦对应标签，否则弹出可自由拖拽/缩放的悬浮窗口；顶部支持 **Pin 置顶**（跨对话常驻）与 **跨应用画中画置顶**。

### 5. 离线 EmbedPDF 预览、文本在线编辑保存与用量球停靠
- **离线 EmbedPDF v3（PDFium WASM）**：完整离线打包在扩展内部，零外部网络请求、不误跳系统浏览器，支持全文检索、缩略图、目录大纲、批注高亮、签名、表单与深浅色主题同步，也可一键切回原生预览。
- **文档在线编辑保存**：在右侧文本 / 代码 / Markdown 预览栏增加「编辑」按钮（快捷键 `Ctrl/⌘+E`），支持行号、查找替换、`Ctrl/⌘+S` 原子写入以及并发修改冲突检测（防止覆盖 Agent 刚刚改写的文件）。
- **悬浮配额球水平停靠**：将新版 CodexHost 右侧边缘的悬浮用量球水平收纳至对话底部状态栏（与 GitLab 仓库等插件同行排列），点击依然完整弹出各 Harness 用量详情。
- **便捷导航**：`reMU 界面工坊` 设置页左上角新增「← 返回对话」按钮，无需手动点选侧栏对话即可一键回到上次会话。

---

## 安装方式 / Installation

### 方式一：通过 CodexHost 插件市场安装（推荐）
在 CodexHost 中打开左侧 **插件中心（Plugins）**，搜索 **reMU Studio UI**（或 `remu-studio`），点击 **安装** 并启用即可。

### 方式二：通过 GitHub Release ZIP 安装
1. 前往 [GitHub Releases](https://github.com/mythezone/codexhost-ext-remu-studio/releases) 下载最新版本的 `remu-studio.zip`。
2. 在 CodexHost 中打开 **插件 → 安装 → 上传 ZIP**（或直接拖入 `remu-studio.zip`），启用 **reMU Studio UI**。

### 方式三：从源码构建并安装到本机
```bash
git clone https://github.com/mythezone/codexhost-ext-remu-studio.git
cd codexhost-ext-remu-studio
npm install
npm run install:local
```

---

## 常用交互与快捷键 / Quick Tips

| 操作 | 效果 |
| --- | --- |
| `Alt + 点击` 侧栏项目 / 对话 / 主机标签 | 快速打开对应的图标与样式自定义弹窗 |
| 右键项目行 / 顶部项目标签 | 新建任务包、浏览并打开该项目对话、重命名、自定义样式 |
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
