/*! Lucide Static 1.91.0 · https://lucide.dev
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import type { TaskIconMeta } from "./icons.js";

export const LINE_ICONS = [
  {
    id: "line-terminal", category: "engineering", recommendedColor: "sky",
    name: { en: "Terminal", "zh-CN": "终端" },
    primary: '<path d="M12 19h8" />',
    secondary: '<path d="m4 17 6-6-6-6" />',
  },
  {
    id: "line-code-xml", category: "engineering", recommendedColor: "sky",
    name: { en: "Code Xml", "zh-CN": "代码" },
    primary: '<path d="m18 16 4-4-4-4" /><path d="m6 8-4 4 4 4" />',
    secondary: '<path d="m14.5 4-5 16" />',
  },
  {
    id: "line-git-branch", category: "engineering", recommendedColor: "sky",
    name: { en: "Git Branch", "zh-CN": "分支" },
    primary: '<path d="M15 6a9 9 0 0 0-9 9V3" /><circle cx="18" cy="6" r="3" />',
    secondary: '<circle cx="6" cy="18" r="3" />',
  },
  {
    id: "line-git-merge", category: "engineering", recommendedColor: "sky",
    name: { en: "Git Merge", "zh-CN": "合并" },
    primary: '<circle cx="18" cy="18" r="3" /><circle cx="6" cy="6" r="3" />',
    secondary: '<path d="M6 21V9a9 9 0 0 0 9 9" />',
  },
  {
    id: "line-binary", category: "engineering", recommendedColor: "sky",
    name: { en: "Binary", "zh-CN": "二进制" },
    primary: '<rect x="14" y="14" width="4" height="6" rx="2" /><rect x="6" y="4" width="4" height="6" rx="2" /><path d="M6 20h4" /><path d="M14 10h4" /><path d="M6 14h2v6" />',
    secondary: '<path d="M14 4h2v6" />',
  },
  {
    id: "line-braces", category: "engineering", recommendedColor: "sky",
    name: { en: "Braces", "zh-CN": "编程" },
    primary: '<path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1" />',
    secondary: '<path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" />',
  },
  {
    id: "line-file-code", category: "engineering", recommendedColor: "sky",
    name: { en: "File Code", "zh-CN": "源码" },
    primary: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /><path d="M14 2v5a1 1 0 0 0 1 1h5" /><path d="M10 12.5 8 15l2 2.5" />',
    secondary: '<path d="m14 12.5 2 2.5-2 2.5" />',
  },
  {
    id: "line-blocks", category: "engineering", recommendedColor: "sky",
    name: { en: "Blocks", "zh-CN": "模块" },
    primary: '<path d="M10 22V7a1 1 0 0 0-1-1H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5a1 1 0 0 0-1-1H2" />',
    secondary: '<rect x="14" y="2" width="8" height="8" rx="1" />',
  },
  {
    id: "line-package", category: "engineering", recommendedColor: "sky",
    name: { en: "Package", "zh-CN": "软件包" },
    primary: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z" /><path d="M12 22V12" /><polyline points="3.29 7 12 12 20.71 7" />',
    secondary: '<path d="m7.5 4.27 9 5.15" />',
  },
  {
    id: "line-puzzle", category: "engineering", recommendedColor: "sky",
    name: { en: "Puzzle", "zh-CN": "插件" },
    primary: '<path d="M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z" />',
  },
  {
    id: "line-wrench", category: "engineering", recommendedColor: "sky",
    name: { en: "Wrench", "zh-CN": "扳手" },
    primary: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z" />',
  },
  {
    id: "line-hammer", category: "engineering", recommendedColor: "sky",
    name: { en: "Hammer", "zh-CN": "构建" },
    primary: '<path d="m15 12-9.373 9.373a1 1 0 0 1-3.001-3L12 9" /><path d="m18 15 4-4" />',
    secondary: '<path d="m21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172v-.344a2 2 0 0 0-.586-1.414l-1.657-1.657A6 6 0 0 0 12.516 3H9l1.243 1.243A6 6 0 0 1 12 8.485V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5" />',
  },
  {
    id: "line-bug", category: "engineering", recommendedColor: "sky",
    name: { en: "Bug", "zh-CN": "调试" },
    primary: '<path d="M12 20v-9" /><path d="M14 7a4 4 0 0 1 4 4v3a6 6 0 0 1-12 0v-3a4 4 0 0 1 4-4z" /><path d="M14.12 3.88 16 2" /><path d="M21 21a4 4 0 0 0-3.81-4" /><path d="M21 5a4 4 0 0 1-3.55 3.97" /><path d="M22 13h-4" /><path d="M3 21a4 4 0 0 1 3.81-4" /><path d="M3 5a4 4 0 0 0 3.55 3.97" /><path d="M6 13H2" /><path d="m8 2 1.88 1.88" />',
    secondary: '<path d="M9 7.13V6a3 3 0 1 1 6 0v1.13" />',
  },
  {
    id: "line-test-tube", category: "engineering", recommendedColor: "sky",
    name: { en: "Test Tube", "zh-CN": "测试" },
    primary: '<path d="M14.5 2v17.5c0 1.4-1.1 2.5-2.5 2.5s-2.5-1.1-2.5-2.5V2" /><path d="M8.5 2h7" />',
    secondary: '<path d="M14.5 16h-5" />',
  },
  {
    id: "line-cpu", category: "engineering", recommendedColor: "sky",
    name: { en: "Cpu", "zh-CN": "处理器" },
    primary: '<path d="M12 20v2" /><path d="M12 2v2" /><path d="M17 20v2" /><path d="M17 2v2" /><path d="M2 12h2" /><path d="M2 17h2" /><path d="M2 7h2" /><path d="M20 12h2" /><path d="M20 17h2" /><path d="M20 7h2" /><path d="M7 20v2" /><path d="M7 2v2" /><rect x="4" y="4" width="16" height="16" rx="2" />',
    secondary: '<rect x="8" y="8" width="8" height="8" rx="1" />',
  },
  {
    id: "line-microchip", category: "engineering", recommendedColor: "sky",
    name: { en: "Microchip", "zh-CN": "芯片" },
    primary: '<path d="M10 12h4" /><path d="M10 17h4" /><path d="M10 7h4" /><path d="M18 12h2" /><path d="M18 18h2" /><path d="M18 6h2" /><path d="M4 12h2" /><path d="M4 18h2" /><path d="M4 6h2" />',
    secondary: '<rect x="6" y="2" width="12" height="20" rx="2" />',
  },
  {
    id: "line-server", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Server", "zh-CN": "服务器" },
    primary: '<rect width="20" height="8" x="2" y="2" rx="2" ry="2" /><rect width="20" height="8" x="2" y="14" rx="2" ry="2" /><line x1="6" x2="6.01" y1="6" y2="6" />',
    secondary: '<line x1="6" x2="6.01" y1="18" y2="18" />',
  },
  {
    id: "line-hard-drive", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Hard Drive", "zh-CN": "硬盘" },
    primary: '<path d="M10 16h.01" /><path d="M2.212 11.577a2 2 0 0 0-.212.896V18a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5.527a2 2 0 0 0-.212-.896L18.55 5.11A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /><path d="M21.946 12.013H2.054" />',
    secondary: '<path d="M6 16h.01" />',
  },
  {
    id: "line-network", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Network", "zh-CN": "网络" },
    primary: '<rect x="16" y="16" width="6" height="6" rx="1" /><rect x="2" y="16" width="6" height="6" rx="1" /><rect x="9" y="2" width="6" height="6" rx="1" /><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3" />',
    secondary: '<path d="M12 12V8" />',
  },
  {
    id: "line-database", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Database", "zh-CN": "数据库" },
    primary: '<ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v14a9 3 0 0 0 18 0V5" />',
    secondary: '<path d="M3 12a9 3 0 0 0 18 0" />',
  },
  {
    id: "line-cloud", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Cloud", "zh-CN": "云端" },
    primary: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9" />',
  },
  {
    id: "line-cloud-upload", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Cloud Upload", "zh-CN": "上传" },
    primary: '<path d="M12 13v8" /><path d="M5 16.75A7 7 0 1 1 15.71 9h1.79a4.5 4.5 0 0 1 1.5 8.742" />',
    secondary: '<path d="m9 16 3-3 3 3" />',
  },
  {
    id: "line-router", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Router", "zh-CN": "路由器" },
    primary: '<rect width="20" height="8" x="2" y="14" rx="2" /><path d="M6.01 18H6" /><path d="M10.01 18H10" /><path d="M15 10v4" /><path d="M17.84 7.17a4 4 0 0 0-5.66 0" />',
    secondary: '<path d="M20.66 4.34a8 8 0 0 0-11.31 0" />',
  },
  {
    id: "line-wifi", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Wifi", "zh-CN": "无线网" },
    primary: '<path d="M12 20h.01" /><path d="M2 8.82a15 15 0 0 1 20 0" /><path d="M5 12.859a10 10 0 0 1 14 0" />',
    secondary: '<path d="M8.5 16.429a5 5 0 0 1 7 0" />',
  },
  {
    id: "line-cable", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Cable", "zh-CN": "连接线" },
    primary: '<path d="M17 19a1 1 0 0 1-1-1v-2a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2a1 1 0 0 1-1 1z" /><path d="M17 21v-2" /><path d="M19 14V6.5a1 1 0 0 0-7 0v11a1 1 0 0 1-7 0V10" /><path d="M21 21v-2" /><path d="M3 5V3" /><path d="M4 10a2 2 0 0 1-2-2V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2a2 2 0 0 1-2 2z" />',
    secondary: '<path d="M7 5V3" />',
  },
  {
    id: "line-globe", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Globe", "zh-CN": "地球" },
    primary: '<circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />',
    secondary: '<path d="M2 12h20" />',
  },
  {
    id: "line-shield-check", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Shield Check", "zh-CN": "安全" },
    primary: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />',
    secondary: '<path d="m9 12 2 2 4-4" />',
  },
  {
    id: "line-key-round", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Key Round", "zh-CN": "密钥" },
    primary: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" />',
    secondary: '<circle cx="16.5" cy="7.5" r=".5" fill="currentColor" />',
  },
  {
    id: "line-lock-keyhole", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Lock Keyhole", "zh-CN": "锁" },
    primary: '<circle cx="12" cy="16" r="1" /><rect x="3" y="10" width="18" height="12" rx="2" />',
    secondary: '<path d="M7 10V7a5 5 0 0 1 10 0v3" />',
  },
  {
    id: "line-settings", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Settings", "zh-CN": "设置" },
    primary: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" />',
    secondary: '<circle cx="12" cy="12" r="3" />',
  },
  {
    id: "line-container", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Container", "zh-CN": "容器" },
    primary: '<path d="M22 7.7c0-.6-.4-1.2-.8-1.5l-6.3-3.9a1.72 1.72 0 0 0-1.7 0l-10.3 6c-.5.2-.9.8-.9 1.4v6.6c0 .5.4 1.2.8 1.5l6.3 3.9a1.72 1.72 0 0 0 1.7 0l10.3-6c.5-.3.9-1 .9-1.5Z" /><path d="M10 21.9V14L2.1 9.1" /><path d="m10 14 11.9-6.9" /><path d="M14 19.8v-8.1" />',
    secondary: '<path d="M18 17.5V9.4" />',
  },
  {
    id: "line-ethernet-port", category: "opsInfra", recommendedColor: "sky",
    name: { en: "Ethernet Port", "zh-CN": "网口" },
    primary: '<path d="M10 8v1" /><path d="M14 8v1" /><path d="M18 8v1" /><path d="M19 17a2 2 0 0 0-1.765 1.059l-.47.882A2 2 0 0 1 15 20H9a2 2 0 0 1-1.765-1.059l-.47-.882A2 2 0 0 0 5 17H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2z" />',
    secondary: '<path d="M6 8v1" />',
  },
  {
    id: "line-bot", category: "aiData", recommendedColor: "sky",
    name: { en: "Bot", "zh-CN": "机器人" },
    primary: '<path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2" /><path d="M20 14h2" /><path d="M15 13v2" />',
    secondary: '<path d="M9 13v2" />',
  },
  {
    id: "line-bot-message-square", category: "aiData", recommendedColor: "sky",
    name: { en: "Bot Message Square", "zh-CN": "智能助手" },
    primary: '<path d="M12 6V2H8" /><path d="M15 11v2" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="M20 16a2 2 0 0 1-2 2H8.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 4 20.286V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z" />',
    secondary: '<path d="M9 11v2" />',
  },
  {
    id: "line-brain-circuit", category: "aiData", recommendedColor: "sky",
    name: { en: "Brain Circuit", "zh-CN": "人工智能" },
    primary: '<path d="M12 13h4" /><path d="M12 18h6a2 2 0 0 1 2 2v1" /><path d="M12 8h8" /><path d="M12 9a4.17 4.17 0 0 1-3 4" /><path d="M16 8V5a2 2 0 0 1 2-2" /><path d="M6 18a4 4 0 0 1-2-7.465" /><path d="M6.004 5.125a4 4 0 0 0-2.526 5.77" /><path d="M6.294 6.294A3 3 0 1 1 12 5v13a4 4 0 1 1-7.967-.518" /><circle cx="16" cy="13" r=".5" fill="currentColor" /><circle cx="18" cy="3" r=".5" fill="currentColor" /><circle cx="20" cy="21" r=".5" fill="currentColor" />',
    secondary: '<circle cx="20" cy="8" r=".5" fill="currentColor" />',
  },
  {
    id: "line-hand", category: "aiData", recommendedColor: "sky",
    name: { en: "Hand", "zh-CN": "灵巧手" },
    primary: '<path d="M18 11V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2" /><path d="M14 10V4a2 2 0 0 0-2-2 2 2 0 0 0-2 2v2" /><path d="M10 10.5V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2v8" />',
    secondary: '<path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />',
  },
  {
    id: "line-scan-eye", category: "aiData", recommendedColor: "sky",
    name: { en: "Scan Eye", "zh-CN": "视觉" },
    primary: '<path d="M3 7V5a2 2 0 0 1 2-2h2" /><path d="M17 3h2a2 2 0 0 1 2 2v2" /><path d="M21 17v2a2 2 0 0 1-2 2h-2" /><path d="M7 21H5a2 2 0 0 1-2-2v-2" /><circle cx="12" cy="12" r="1" />',
    secondary: '<path d="M18.944 12.33a1 1 0 0 0 0-.66 7.5 7.5 0 0 0-13.888 0 1 1 0 0 0 0 .66 7.5 7.5 0 0 0 13.888 0" />',
  },
  {
    id: "line-camera", category: "aiData", recommendedColor: "sky",
    name: { en: "Camera", "zh-CN": "相机" },
    primary: '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z" />',
    secondary: '<circle cx="12" cy="13" r="3" />',
  },
  {
    id: "line-aperture", category: "aiData", recommendedColor: "sky",
    name: { en: "Aperture", "zh-CN": "光圈" },
    primary: '<circle cx="12" cy="12" r="10" /><path d="m14.31 8 5.74 9.94" /><path d="M9.69 8h11.48" /><path d="m7.38 12 5.74-9.94" /><path d="M9.69 16 3.95 6.06" /><path d="M14.31 16H2.83" />',
    secondary: '<path d="m16.62 12-5.74 9.94" />',
  },
  {
    id: "line-orbit", category: "aiData", recommendedColor: "sky",
    name: { en: "Orbit", "zh-CN": "轨道" },
    primary: '<path d="M20.341 6.484A10 10 0 0 1 10.266 21.85" /><path d="M3.659 17.516A10 10 0 0 1 13.74 2.152" /><circle cx="12" cy="12" r="3" /><circle cx="19" cy="5" r="2" />',
    secondary: '<circle cx="5" cy="19" r="2" />',
  },
  {
    id: "line-atom", category: "aiData", recommendedColor: "sky",
    name: { en: "Atom", "zh-CN": "科学" },
    primary: '<circle cx="12" cy="12" r="1" /><path d="M20.2 20.2c2.04-2.03.02-7.36-4.5-11.9-4.54-4.52-9.87-6.54-11.9-4.5-2.04 2.03-.02 7.36 4.5 11.9 4.54 4.52 9.87 6.54 11.9 4.5" />',
    secondary: '<path d="M15.7 15.7c4.52-4.54 6.54-9.87 4.5-11.9-2.03-2.04-7.36-.02-11.9 4.5-4.52 4.54-6.54 9.87-4.5 11.9 2.03 2.04 7.36.02 11.9-4.5" />',
  },
  {
    id: "line-flask-conical", category: "aiData", recommendedColor: "sky",
    name: { en: "Flask Conical", "zh-CN": "实验" },
    primary: '<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2" /><path d="M6.453 15h11.094" />',
    secondary: '<path d="M8.5 2h7" />',
  },
  {
    id: "line-microscope", category: "aiData", recommendedColor: "sky",
    name: { en: "Microscope", "zh-CN": "研究" },
    primary: '<path d="M6 18h8" /><path d="M3 22h18" /><path d="M14 22a7 7 0 1 0 0-14h-1" /><path d="M9 14h2" /><path d="M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2Z" />',
    secondary: '<path d="M12 6V3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v3" />',
  },
  {
    id: "line-chart-no-axes-combined", category: "aiData", recommendedColor: "sky",
    name: { en: "Chart No Axes Combined", "zh-CN": "趋势" },
    primary: '<path d="M12 16v5" /><path d="M16 14.639V21" /><path d="M20 10.656V21" /><path d="m22 3-8.646 8.646a.5.5 0 0 1-.708 0L9.354 8.354a.5.5 0 0 0-.707 0L2 15" /><path d="M4 18.463V21" />',
    secondary: '<path d="M8 14.656V21" />',
  },
  {
    id: "line-chart-pie", category: "aiData", recommendedColor: "sky",
    name: { en: "Chart Pie", "zh-CN": "饼图" },
    primary: '<path d="M21 12c.552 0 1.005-.449.95-.998a10 10 0 0 0-8.953-8.951c-.55-.055-.998.398-.998.95v8a1 1 0 0 0 1 1z" />',
    secondary: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83" />',
  },
  {
    id: "line-table", category: "aiData", recommendedColor: "sky",
    name: { en: "Table", "zh-CN": "数据表" },
    primary: '<path d="M12 3v18" /><rect width="18" height="18" x="3" y="3" rx="2" /><path d="M3 9h18" />',
    secondary: '<path d="M3 15h18" />',
  },
  {
    id: "line-activity", category: "aiData", recommendedColor: "sky",
    name: { en: "Activity", "zh-CN": "波形" },
    primary: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" />',
  },
  {
    id: "line-workflow", category: "aiData", recommendedColor: "sky",
    name: { en: "Workflow", "zh-CN": "工作流" },
    primary: '<rect width="8" height="8" x="3" y="3" rx="2" /><path d="M7 11v4a2 2 0 0 0 2 2h4" />',
    secondary: '<rect width="8" height="8" x="13" y="13" rx="2" />',
  },
  {
    id: "line-laptop", category: "designApps", recommendedColor: "sky",
    name: { en: "Laptop", "zh-CN": "笔记本电脑" },
    primary: '<path d="M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z" />',
    secondary: '<path d="M20.054 15.987H3.946" />',
  },
  {
    id: "line-monitor", category: "designApps", recommendedColor: "sky",
    name: { en: "Monitor", "zh-CN": "显示器" },
    primary: '<rect width="20" height="14" x="2" y="3" rx="2" /><line x1="8" x2="16" y1="21" y2="21" />',
    secondary: '<line x1="12" x2="12" y1="17" y2="21" />',
  },
  {
    id: "line-smartphone", category: "designApps", recommendedColor: "sky",
    name: { en: "Smartphone", "zh-CN": "手机" },
    primary: '<rect x="6" y="2" width="12" height="20" rx="2" ry="2" />',
    secondary: '<path d="M12 18h.01" />',
  },
  {
    id: "line-tablet", category: "designApps", recommendedColor: "sky",
    name: { en: "Tablet", "zh-CN": "平板电脑" },
    primary: '<rect width="16" height="20" x="4" y="2" rx="2" ry="2" />',
    secondary: '<line x1="12" x2="12.01" y1="18" y2="18" />',
  },
  {
    id: "line-watch", category: "designApps", recommendedColor: "sky",
    name: { en: "Watch", "zh-CN": "手表" },
    primary: '<path d="M12 10v2.2l1.6 1" /><path d="m16.13 7.66-.81-4.05a2 2 0 0 0-2-1.61h-2.68a2 2 0 0 0-2 1.61l-.78 4.05" /><path d="m7.88 16.36.8 4a2 2 0 0 0 2 1.61h2.72a2 2 0 0 0 2-1.61l.81-4.05" />',
    secondary: '<circle cx="12" cy="12" r="6" />',
  },
  {
    id: "line-headphones", category: "designApps", recommendedColor: "sky",
    name: { en: "Headphones", "zh-CN": "耳机" },
    primary: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3" />',
  },
  {
    id: "line-gamepad-2", category: "designApps", recommendedColor: "sky",
    name: { en: "Gamepad 2", "zh-CN": "游戏手柄" },
    primary: '<line x1="6" x2="10" y1="11" y2="11" /><line x1="8" x2="8" y1="9" y2="13" /><line x1="15" x2="15.01" y1="12" y2="12" /><line x1="18" x2="18.01" y1="10" y2="10" />',
    secondary: '<path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59l-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258q-.01-.075-.017-.151A4 4 0 0 0 17.32 5" />',
  },
  {
    id: "line-paintbrush", category: "designApps", recommendedColor: "sky",
    name: { en: "Paintbrush", "zh-CN": "画笔" },
    primary: '<path d="m14.622 17.897-10.68-2.913" /><path d="M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0z" />',
    secondary: '<path d="M9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15" />',
  },
  {
    id: "line-palette", category: "designApps", recommendedColor: "sky",
    name: { en: "Palette", "zh-CN": "调色板" },
    primary: '<path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z" /><circle cx="13.5" cy="6.5" r=".5" fill="currentColor" /><circle cx="17.5" cy="10.5" r=".5" fill="currentColor" /><circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />',
    secondary: '<circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />',
  },
  {
    id: "line-pen-tool", category: "designApps", recommendedColor: "sky",
    name: { en: "Pen Tool", "zh-CN": "钢笔" },
    primary: '<path d="m18 13-.654-4.736a4 4 0 0 0-2.756-3.266l-9.163-2.9a2 2 0 0 0-2.017.493l-.82.819a2 2 0 0 0-.492 2.017l2.9 9.163a4 4 0 0 0 3.266 2.756L13 18" /><path d="M18.648 12.352a1.205 1.205 0 0 1 1.704 0l1.296 1.296a1.205 1.205 0 0 1 0 1.704l-6.296 6.296a1.205 1.205 0 0 1-1.704 0l-1.296-1.296a1.205 1.205 0 0 1 0-1.704z" /><path d="m3 3 6.586 6.586" />',
    secondary: '<circle cx="11" cy="11" r="2" />',
  },
  {
    id: "line-layers", category: "designApps", recommendedColor: "sky",
    name: { en: "Layers", "zh-CN": "图层" },
    primary: '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" /><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" />',
    secondary: '<path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" />',
  },
  {
    id: "line-box", category: "designApps", recommendedColor: "sky",
    name: { en: "Box", "zh-CN": "立方体" },
    primary: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" /><path d="m3.3 7 8.7 5 8.7-5" />',
    secondary: '<path d="M12 22V12" />',
  },
  {
    id: "line-shapes", category: "designApps", recommendedColor: "sky",
    name: { en: "Shapes", "zh-CN": "形状" },
    primary: '<path d="M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z" /><rect x="3" y="14" width="7" height="7" rx="1" />',
    secondary: '<circle cx="17.5" cy="17.5" r="3.5" />',
  },
  {
    id: "line-image", category: "designApps", recommendedColor: "sky",
    name: { en: "Image", "zh-CN": "图片" },
    primary: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2" /><circle cx="9" cy="9" r="2" />',
    secondary: '<path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />',
  },
  {
    id: "line-video", category: "designApps", recommendedColor: "sky",
    name: { en: "Video", "zh-CN": "视频" },
    primary: '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" />',
    secondary: '<rect x="2" y="6" width="14" height="12" rx="2" />',
  },
  {
    id: "line-music", category: "designApps", recommendedColor: "sky",
    name: { en: "Music", "zh-CN": "音乐" },
    primary: '<path d="M21 16V3a1 1 0 0 0-1.28-.96l-10 2.917a1 1 0 0 0-.72.96V19" /><circle cx="18" cy="16" r="3" />',
    secondary: '<circle cx="6" cy="19" r="3" />',
  },
  {
    id: "line-folder", category: "productDocs", recommendedColor: "sky",
    name: { en: "Folder", "zh-CN": "文件夹" },
    primary: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />',
  },
  {
    id: "line-folder-git-2", category: "productDocs", recommendedColor: "sky",
    name: { en: "Folder Git 2", "zh-CN": "代码目录" },
    primary: '<path d="M18 19a5 5 0 0 1-5-5v8" /><path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5" /><circle cx="13" cy="12" r="2" />',
    secondary: '<circle cx="20" cy="19" r="2" />',
  },
  {
    id: "line-folders", category: "productDocs", recommendedColor: "sky",
    name: { en: "Folders", "zh-CN": "目录" },
    primary: '<path d="M20 5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h2.5a1.5 1.5 0 0 1 1.2.6l.6.8a1.5 1.5 0 0 0 1.2.6z" />',
    secondary: '<path d="M3 8.268a2 2 0 0 0-1 1.738V19a2 2 0 0 0 2 2h11a2 2 0 0 0 1.732-1" />',
  },
  {
    id: "line-book-open", category: "productDocs", recommendedColor: "sky",
    name: { en: "Book Open", "zh-CN": "阅读" },
    primary: '<path d="M12 5v16" />',
    secondary: '<path d="M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z" />',
  },
  {
    id: "line-notebook", category: "productDocs", recommendedColor: "sky",
    name: { en: "Notebook", "zh-CN": "笔记" },
    primary: '<path d="M2 6h4" /><path d="M2 10h4" /><path d="M2 14h4" /><path d="M2 18h4" /><rect width="16" height="20" x="4" y="2" rx="2" />',
    secondary: '<path d="M16 2v20" />',
  },
  {
    id: "line-library", category: "productDocs", recommendedColor: "sky",
    name: { en: "Library", "zh-CN": "资料库" },
    primary: '<path d="m16 6 4 14" /><path d="M12 6v14" /><path d="M8 8v12" />',
    secondary: '<path d="M4 4v16" />',
  },
  {
    id: "line-file-text", category: "productDocs", recommendedColor: "sky",
    name: { en: "File Text", "zh-CN": "文档" },
    primary: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /><path d="M14 2v5a1 1 0 0 0 1 1h5" /><path d="M10 9H8" /><path d="M16 13H8" />',
    secondary: '<path d="M16 17H8" />',
  },
  {
    id: "line-clipboard-list", category: "productDocs", recommendedColor: "sky",
    name: { en: "Clipboard List", "zh-CN": "清单" },
    primary: '<rect width="8" height="4" x="8" y="2" rx="1" ry="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M12 11h4" /><path d="M12 16h4" /><path d="M8 11h.01" />',
    secondary: '<path d="M8 16h.01" />',
  },
  {
    id: "line-calendar-days", category: "productDocs", recommendedColor: "sky",
    name: { en: "Calendar Days", "zh-CN": "日历" },
    primary: '<path d="M8 2v3" /><path d="M16 2v3" /><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18" /><path d="M8 13h.01" /><path d="M12 13h.01" /><path d="M16 13h.01" /><path d="M8 17h.01" /><path d="M12 17h.01" />',
    secondary: '<path d="M16 17h.01" />',
  },
  {
    id: "line-mail", category: "productDocs", recommendedColor: "sky",
    name: { en: "Mail", "zh-CN": "邮件" },
    primary: '<path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7" />',
    secondary: '<rect x="2" y="4" width="20" height="16" rx="2" />',
  },
  {
    id: "line-messages-square", category: "productDocs", recommendedColor: "sky",
    name: { en: "Messages Square", "zh-CN": "对话" },
    primary: '<path d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />',
    secondary: '<path d="M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1" />',
  },
  {
    id: "line-users", category: "productDocs", recommendedColor: "sky",
    name: { en: "Users", "zh-CN": "团队" },
    primary: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><path d="M16 3.128a4 4 0 0 1 0 7.744" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" />',
    secondary: '<circle cx="9" cy="7" r="4" />',
  },
  {
    id: "line-briefcase", category: "productDocs", recommendedColor: "sky",
    name: { en: "Briefcase", "zh-CN": "工作" },
    primary: '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />',
    secondary: '<rect width="20" height="14" x="2" y="6" rx="2" />',
  },
  {
    id: "line-presentation", category: "productDocs", recommendedColor: "sky",
    name: { en: "Presentation", "zh-CN": "演示" },
    primary: '<path d="M2 3h20" /><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3" />',
    secondary: '<path d="m7 21 5-5 5 5" />',
  },
  {
    id: "line-graduation-cap", category: "productDocs", recommendedColor: "sky",
    name: { en: "Graduation Cap", "zh-CN": "学习" },
    primary: '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z" /><path d="M22 10v6" />',
    secondary: '<path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5" />',
  },
  {
    id: "line-languages", category: "productDocs", recommendedColor: "sky",
    name: { en: "Languages", "zh-CN": "翻译" },
    primary: '<path d="m5 8 6 6" /><path d="m4 14 6-6 2-3" /><path d="M2 5h12" /><path d="M7 2h1" /><path d="m22 22-5-10-5 10" />',
    secondary: '<path d="M14 18h6" />',
  },
  {
    id: "line-sparkles", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Sparkles", "zh-CN": "灵感" },
    primary: '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" /><path d="M20 2v4" /><path d="M22 4h-4" />',
    secondary: '<circle cx="4" cy="20" r="2" />',
  },
  {
    id: "line-star", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Star", "zh-CN": "星标" },
    primary: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z" />',
  },
  {
    id: "line-heart", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Heart", "zh-CN": "喜欢" },
    primary: '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5" />',
  },
  {
    id: "line-bookmark", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Bookmark", "zh-CN": "收藏" },
    primary: '<path d="M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z" />',
  },
  {
    id: "line-rocket", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Rocket", "zh-CN": "火箭" },
    primary: '<path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" /><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09" /><path d="M9 12a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.4 22.4 0 0 1-4 2z" />',
    secondary: '<path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 .05 5 .05" />',
  },
  {
    id: "line-zap", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Zap", "zh-CN": "闪电" },
    primary: '<path d="M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z" />',
  },
  {
    id: "line-flame", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Flame", "zh-CN": "火焰" },
    primary: '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4" />',
  },
  {
    id: "line-compass", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Compass", "zh-CN": "指南针" },
    primary: '<circle cx="12" cy="12" r="10" />',
    secondary: '<path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z" />',
  },
  {
    id: "line-mountain", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Mountain", "zh-CN": "山峰" },
    primary: '<path d="M9.895 2.553a1 1 0 0 0-1.777-.021l-.061.135-6 17A1 1 0 0 0 3 21h18a1 1 0 0 0 .942-1.336l-5-14a1 1 0 0 0-1.717-.296l-1.208 1.993a1 1 0 0 1-1.752-.067z" />',
  },
  {
    id: "line-moon", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Moon", "zh-CN": "月亮" },
    primary: '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401" />',
  },
  {
    id: "line-sun", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Sun", "zh-CN": "太阳" },
    primary: '<circle cx="12" cy="12" r="4" /><path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" />',
    secondary: '<path d="m19.07 4.93-1.41 1.41" />',
  },
  {
    id: "line-leaf", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Leaf", "zh-CN": "树叶" },
    primary: '<path d="M11 20a10 10 0 0 0 10-10 25.9 25.9 0 0 0-1.04-7.281 1 1 0 0 0-1.755-.325C15.833 5.5 13 5.5 9.8 6.1A7 7 0 0 0 11 20" />',
    secondary: '<path d="M2 21a5 5 0 0 1 2.911-4.544C7.613 15.212 8.351 15.24 11 13" />',
  },
  {
    id: "line-coffee", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Coffee", "zh-CN": "咖啡" },
    primary: '<path d="M10 2v2" /><path d="M14 2v2" /><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1" />',
    secondary: '<path d="M6 2v2" />',
  },
  {
    id: "line-cat", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Cat", "zh-CN": "猫" },
    primary: '<path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7s4.72.23 6.5 2.23A9 9 0 0 1 12 5" /><path d="M8 14v.5" /><path d="M16 14v.5" />',
    secondary: '<path d="M11.25 16.25h1.5L12 17z" />',
  },
  {
    id: "line-dog", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Dog", "zh-CN": "狗" },
    primary: '<path d="M11.25 16.25h1.5L12 17z" /><path d="M16 14v.5" /><path d="M4.42 11.247A13.2 13.2 0 0 0 4 14.556C4 18.728 7.582 21 12 21s8-2.272 8-6.444a11.7 11.7 0 0 0-.493-3.309" /><path d="M8 14v.5" />',
    secondary: '<path d="M8.5 8.5c-.384 1.05-1.083 2.028-2.344 2.5-1.931.722-3.576-.297-3.656-1-.113-.994 1.177-6.53 4-7 1.923-.321 3.651.845 3.651 2.235A7.5 7.5 0 0 1 14 5.277c0-1.39 1.844-2.598 3.767-2.277 2.823.47 4.113 6.006 4 7-.08.703-1.725 1.722-3.656 1-1.261-.472-1.855-1.45-2.239-2.5" />',
  },
  {
    id: "line-flower-2", category: "workflowLife", recommendedColor: "sky",
    name: { en: "Flower 2", "zh-CN": "花朵" },
    primary: '<path d="M12 5a3 3 0 1 1 3 3m-3-3a3 3 0 1 0-3 3m3-3v1M9 8a3 3 0 1 0 3 3M9 8h1m5 0a3 3 0 1 1-3 3m3-3h-1m-2 3v-1" /><circle cx="12" cy="8" r="2" /><path d="M12 10v12" /><path d="M12 22c4.2 0 7-1.667 7-5-4.2 0-7 1.667-7 5" />',
    secondary: '<path d="M12 22c-4.2 0-7-1.667-7-5 4.2 0 7 1.667 7 5" />',
  },
] as const satisfies readonly TaskIconMeta[];
