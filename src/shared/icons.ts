/**
 * All 48 curated iCodexHost (reMU) project & conversation icons across 6 categories,
 * with crisp dual-layer inline SVG vector geometry, 4 coloring modes
 * (monochrome / duotone / gradient / multicolor), and offline semantic matching.
 */
import {
  COLOR_TAG_MAP,
  getColorMeta,
  getComplementaryColor,
  hexToRgba,
  type ColorTagId,
  type IconColorMode,
} from "./palette.js";

import { LINE_ICONS } from "./line-icons.js";

export type TaskIconCategoryId =
  | "engineering"
  | "opsInfra"
  | "aiData"
  | "designApps"
  | "productDocs"
  | "workflowLife";

export type TaskIconPresetId =
  | `line-${string}`
  // Engineering & Code
  | "terminal" | "code" | "branch" | "bugfix" | "hotfix" | "refactor" | "build" | "testing"
  // Ops & Infrastructure
  | "network" | "cloud" | "server" | "database" | "security" | "auth" | "release" | "config"
  // AI & Data
  | "aiBrain" | "performance" | "analytics" | "chartLine" | "voice" | "vision" | "experiment" | "automation"
  // Design & Platforms
  | "uiDesign" | "palette" | "mobile" | "watch" | "desktop" | "webGlobe" | "game" | "media"
  // Product & Collaboration
  | "docs" | "notebook" | "council" | "planning" | "research" | "roadmap" | "chat" | "team"
  // Workflow & Highlights
  | "feature" | "rocket" | "flame" | "star" | "bookmark" | "trophy" | "calendar" | "compass";

export interface CustomIconStyle {
  preset: TaskIconPresetId;
  color: ColorTagId;
  secondaryColor?: ColorTagId;
  colorMode: IconColorMode;
  source?: "manual" | "smartLocal";
}

export interface TaskIconCategoryMeta {
  readonly id: TaskIconCategoryId;
  readonly name: { readonly en: string; readonly "zh-CN": string };
}

export const ICON_CATEGORIES: readonly TaskIconCategoryMeta[] = [
  { id: "engineering", name: { en: "Engineering", "zh-CN": "开发与代码" } },
  { id: "opsInfra", name: { en: "Ops & Infra", "zh-CN": "系统与运维" } },
  { id: "aiData", name: { en: "AI & Data", "zh-CN": "AI 与数据" } },
  { id: "designApps", name: { en: "Design & Apps", "zh-CN": "设计与多端" } },
  { id: "productDocs", name: { en: "Product & Docs", "zh-CN": "产品与协作" } },
  { id: "workflowLife", name: { en: "Workflow", "zh-CN": "效率与标记" } },
] as const;

export interface TaskIconMeta {
  readonly id: TaskIconPresetId;
  readonly category: TaskIconCategoryId;
  readonly name: { readonly en: string; readonly "zh-CN": string };
  readonly recommendedColor: ColorTagId;
  /** Primary SVG stroke/fill body (rendered with primary or gradient color). */
  readonly primary: string;
  /** Optional secondary SVG detail (rendered with secondary accent in duotone/multicolor). */
  readonly secondary?: string;
}

export const TASK_ICONS: readonly TaskIconMeta[] = [
  // ── 1. Engineering & Code ──
  {
    id: "terminal", category: "engineering", name: { en: "Terminal", "zh-CN": "脚本运维" }, recommendedColor: "sage",
    primary: '<polyline points="4 17 10 11 4 5"/>',
    secondary: '<line x1="12" y1="19" x2="20" y2="19"/>',
  },
  {
    id: "code", category: "engineering", name: { en: "Code Repo", "zh-CN": "代码仓库" }, recommendedColor: "sage",
    primary: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
    secondary: '<line x1="14" y1="4" x2="10" y2="20"/>',
  },
  {
    id: "branch", category: "engineering", name: { en: "Git Branch", "zh-CN": "分支合并" }, recommendedColor: "aurora",
    primary: '<line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>',
    secondary: '<path d="M18 9a9 9 0 0 1-9 9"/>',
  },
  {
    id: "bugfix", category: "engineering", name: { en: "Bug Fix", "zh-CN": "修 Bug" }, recommendedColor: "rose",
    primary: '<rect x="8" y="6" width="8" height="14" rx="4"/><path d="M19 13h3M2 13h3M19 8l2-2M5 8L3 6M19 18l2 2M5 18l-2 2"/>',
    secondary: '<path d="M9 6a3 3 0 0 1 6 0M12 10v10"/>',
  },
  {
    id: "hotfix", category: "engineering", name: { en: "Hotfix", "zh-CN": "紧急热修" }, recommendedColor: "rose",
    primary: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  },
  {
    id: "refactor", category: "engineering", name: { en: "Refactor", "zh-CN": "重构优化" }, recommendedColor: "sand",
    primary: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z"/>',
  },
  {
    id: "build", category: "engineering", name: { en: "Build", "zh-CN": "编译构建" }, recommendedColor: "sand",
    primary: '<path d="M15 12l-8.5 8.5a2.12 2.12 0 0 1-3-3L12 9"/>',
    secondary: '<path d="M17.64 15L22 10.64M20.91 11.7l-1.25-1.25c-.6-.6-.93-1.4-.93-2.25v-.86L16.01 4.6a5.56 5.56 0 0 0-3.94-1.64H9l.92.82A6.18 6.18 0 0 1 12 8.4v1.56l2 2h2.47l2.26 1.91"/>',
  },
  {
    id: "testing", category: "engineering", name: { en: "Testing", "zh-CN": "测试回归" }, recommendedColor: "sage",
    primary: '<path d="M12 2l2.9 2.2 3.6-.3 1.1 3.5 3.1 1.9-.9 3.5 1.8 3.2-2.7 2.4.1 3.6-3.6.5-2.4 2.7-3-1.4-3 1.4-2.4-2.7-3.6-.5.1-3.6-2.7-2.4 1.8-3.2-.9-3.5 3.1-1.9 1.1-3.5 3.6.3z" opacity="0.25"/><circle cx="12" cy="12" r="9"/>',
    secondary: '<polyline points="8.5 12.5 11 15 16 9.5"/>',
  },

  // ── 2. Ops & Infrastructure ──
  {
    id: "network", category: "opsInfra", name: { en: "Network", "zh-CN": "网络同步" }, recommendedColor: "sky",
    primary: '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="18" r="2.5"/>',
    secondary: '<path d="M10.7 7.2L6.3 15.8M13.3 7.2l4.4 8.6M7.5 18h9"/>',
  },
  {
    id: "cloud", category: "opsInfra", name: { en: "Cloud", "zh-CN": "云端服务" }, recommendedColor: "sky",
    primary: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z"/>',
  },
  {
    id: "server", category: "opsInfra", name: { en: "Server", "zh-CN": "主机集群" }, recommendedColor: "sage",
    primary: '<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/>',
    secondary: '<circle cx="7" cy="7" r="1" fill="currentColor"/><circle cx="7" cy="17" r="1" fill="currentColor"/><line x1="12" y1="7" x2="17" y2="7"/><line x1="12" y1="17" x2="17" y2="17"/>',
  },
  {
    id: "database", category: "opsInfra", name: { en: "Database", "zh-CN": "数据存储" }, recommendedColor: "sage",
    primary: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/>',
    secondary: '<path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>',
  },
  {
    id: "security", category: "opsInfra", name: { en: "Security", "zh-CN": "安全审计" }, recommendedColor: "terracotta",
    primary: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    secondary: '<path d="M12 2v20"/>',
  },
  {
    id: "auth", category: "opsInfra", name: { en: "Auth & Keys", "zh-CN": "认证权限" }, recommendedColor: "terracotta",
    primary: '<circle cx="7.5" cy="15.5" r="4.5"/>',
    secondary: '<path d="M11 12l9-9M17 6l3 3M14.5 8.5l2 2"/>',
  },
  {
    id: "release", category: "opsInfra", name: { en: "Release", "zh-CN": "发版部署" }, recommendedColor: "sky",
    primary: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/>',
    secondary: '<path d="M3.3 7l8.7 5 8.7-5M12 22V12"/>',
  },
  {
    id: "config", category: "opsInfra", name: { en: "Config", "zh-CN": "配置集成" }, recommendedColor: "sand",
    primary: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  },

  // ── 3. AI & Data ──
  {
    id: "aiBrain", category: "aiData", name: { en: "AI Agent", "zh-CN": "智能体" }, recommendedColor: "lavender",
    primary: '<path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 4.44-1.54z"/>',
    secondary: '<path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-4.44-1.54z"/>',
  },
  {
    id: "performance", category: "aiData", name: { en: "Performance", "zh-CN": "性能调优" }, recommendedColor: "mint",
    primary: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/>',
    secondary: '<path d="M9 1v4M15 1v4M9 19v4M15 19v4M20 9h3M20 14h3M1 9h3M1 14h3"/>',
  },
  {
    id: "analytics", category: "aiData", name: { en: "Analytics", "zh-CN": "数据分析" }, recommendedColor: "sky",
    primary: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/>',
    secondary: '<line x1="6" y1="20" x2="6" y2="14"/><line x1="3" y1="20" x2="21" y2="20"/>',
  },
  {
    id: "chartLine", category: "aiData", name: { en: "Metrics", "zh-CN": "指标监控" }, recommendedColor: "emerald",
    primary: '<path d="M3 3v18h18"/>',
    secondary: '<polyline points="7 14 11 10 14 13 20 7"/>',
  },
  {
    id: "voice", category: "aiData", name: { en: "Voice & Audio", "zh-CN": "语音多模态" }, recommendedColor: "mint",
    primary: '<path d="M12 3v18M8 7v10M16 7v10"/>',
    secondary: '<path d="M4 10v4M20 10v4"/>',
  },
  {
    id: "vision", category: "aiData", name: { en: "Vision", "zh-CN": "视觉理解" }, recommendedColor: "blossom",
    primary: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/>',
    secondary: '<circle cx="12" cy="12" r="3"/>',
  },
  {
    id: "experiment", category: "aiData", name: { en: "Lab / Model", "zh-CN": "实验模型" }, recommendedColor: "aurora",
    primary: '<path d="M9 3h6M10 3v6.2L4.6 18.4A2 2 0 0 0 6.3 21h11.4a2 2 0 0 0 1.7-2.6L14 9.2V3"/>',
    secondary: '<path d="M7.5 15h9"/>',
  },
  {
    id: "automation", category: "aiData", name: { en: "Automation", "zh-CN": "自动化流" }, recommendedColor: "lavender",
    primary: '<path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8L19 13M17.8 6.2L19 5M12.2 6.2L11 5"/>',
    secondary: '<path d="M3 21l9-9"/>',
  },

  // ── 4. Design & Platforms ──
  {
    id: "uiDesign", category: "designApps", name: { en: "UI Design", "zh-CN": "界面设计" }, recommendedColor: "lavender",
    primary: '<path d="M18.37 2.63L14 7l-1.59-1.59a2 2 0 0 0-2.82 0L8 7l9 9 1.59-1.59a2 2 0 0 0 0-2.82L17 10l4.37-4.37a2.12 2.12 0 1 0-3-3z"/>',
    secondary: '<path d="M9 8c-2 3-4 3.5-7 4l8 10c2-1 6-5 6-7"/>',
  },
  {
    id: "palette", category: "designApps", name: { en: "Palette", "zh-CN": "视觉配色" }, recommendedColor: "lavender",
    primary: '<path d="M12 2a10 10 0 0 0 0 20 2.5 2.5 0 0 0 2.5-2.5c0-.66-.25-1.26-.66-1.71-.41-.46-.66-1.06-.66-1.72A2.5 2.5 0 0 1 15.68 13.5H18a4 4 0 0 0 4-4c0-4.14-4.48-7.5-10-7.5z"/>',
    secondary: '<circle cx="7.5" cy="11.5" r="1.2" fill="currentColor"/><circle cx="10.5" cy="7.5" r="1.2" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor"/>',
  },
  {
    id: "mobile", category: "designApps", name: { en: "Mobile App", "zh-CN": "移动适配" }, recommendedColor: "mint",
    primary: '<rect x="6" y="2" width="12" height="20" rx="2.5"/>',
    secondary: '<line x1="10" y1="18" x2="14" y2="18"/>',
  },
  {
    id: "watch", category: "designApps", name: { en: "Watch App", "zh-CN": "手表应用" }, recommendedColor: "ocean",
    primary: '<rect x="6" y="6" width="12" height="12" rx="3"/>',
    secondary: '<path d="M9 6V2h6v4M9 18v4h6v-4"/>',
  },
  {
    id: "desktop", category: "designApps", name: { en: "Multi-Device", "zh-CN": "多端协同" }, recommendedColor: "sky",
    primary: '<rect x="2" y="4" width="20" height="13" rx="2"/>',
    secondary: '<path d="M8 21h8M12 17v4"/>',
  },
  {
    id: "webGlobe", category: "designApps", name: { en: "Web App", "zh-CN": "Web 应用" }, recommendedColor: "sky",
    primary: '<circle cx="12" cy="12" r="9"/>',
    secondary: '<ellipse cx="12" cy="12" rx="4" ry="9"/><line x1="3" y1="12" x2="21" y2="12"/>',
  },
  {
    id: "game", category: "designApps", name: { en: "Interactive", "zh-CN": "互动体验" }, recommendedColor: "rose",
    primary: '<rect x="2" y="6" width="20" height="12" rx="5"/>',
    secondary: '<path d="M6 12h4M8 10v4"/><circle cx="15.5" cy="11" r="1" fill="currentColor"/><circle cx="17.5" cy="13" r="1" fill="currentColor"/>',
  },
  {
    id: "media", category: "designApps", name: { en: "Media", "zh-CN": "影音媒体" }, recommendedColor: "coral",
    primary: '<rect x="3" y="4" width="18" height="16" rx="2.5"/>',
    secondary: '<polygon points="10 9 16 12 10 15 10 9" fill="currentColor"/>',
  },

  // ── 5. Product & Collaboration ──
  {
    id: "docs", category: "productDocs", name: { en: "Docs & Spec", "zh-CN": "文档方案" }, recommendedColor: "mint",
    primary: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
    secondary: '<line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
  },
  {
    id: "notebook", category: "productDocs", name: { en: "Knowledge", "zh-CN": "知识典册" }, recommendedColor: "indigo",
    primary: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    secondary: '<line x1="9" y1="7" x2="16" y2="7"/>',
  },
  {
    id: "council", category: "productDocs", name: { en: "Council", "zh-CN": "议事评审" }, recommendedColor: "lavender",
    primary: '<polygon points="12 2 3 7 21 7 12 2"/><line x1="3" y1="21" x2="21" y2="21"/>',
    secondary: '<line x1="6" y1="10" x2="6" y2="18"/><line x1="12" y1="10" x2="12" y2="18"/><line x1="18" y1="10" x2="18" y2="18"/>',
  },
  {
    id: "planning", category: "productDocs", name: { en: "Planning", "zh-CN": "需求规划" }, recommendedColor: "amber",
    primary: '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V16a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-1.3A7 7 0 0 0 12 2z"/>',
  },
  {
    id: "research", category: "productDocs", name: { en: "Research", "zh-CN": "调研排查" }, recommendedColor: "mint",
    primary: '<circle cx="11" cy="11" r="7"/>',
    secondary: '<line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  },
  {
    id: "roadmap", category: "productDocs", name: { en: "Roadmap", "zh-CN": "路线规划" }, recommendedColor: "emerald",
    primary: '<polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21 3 6"/>',
    secondary: '<line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/>',
  },
  {
    id: "chat", category: "productDocs", name: { en: "Discussion", "zh-CN": "讨论沟通" }, recommendedColor: "ocean",
    primary: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
  },
  {
    id: "team", category: "productDocs", name: { en: "Team", "zh-CN": "团队协作" }, recommendedColor: "indigo",
    primary: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>',
    secondary: '<path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  },

  // ── 6. Workflow & Highlights ──
  {
    id: "feature", category: "workflowLife", name: { en: "Feature", "zh-CN": "新功能" }, recommendedColor: "amber",
    primary: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
    secondary: '<path d="M19 3l.8 2.2L22 6l-2.2.8L19 9l-.8-2.2L16 6l2.2-.8z"/>',
  },
  {
    id: "rocket", category: "workflowLife", name: { en: "Launch", "zh-CN": "冲刺发布" }, recommendedColor: "coral",
    primary: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>',
    secondary: '<circle cx="15.5" cy="8.5" r="1.5"/>',
  },
  {
    id: "flame", category: "workflowLife", name: { en: "Hot Topic", "zh-CN": "重点热项" }, recommendedColor: "rose",
    primary: '<path d="M12 22c4.4 0 7-3.1 7-7 0-4.2-3.2-7.4-5.5-10.5-.4 2.2-1.9 3.6-3.2 4.3-.2-1.8-.9-3.6-2.3-4.8C6.3 6.5 5 9.8 5 15c0 3.9 2.6 7 7 7z"/>',
  },
  {
    id: "star", category: "workflowLife", name: { en: "Starred", "zh-CN": "星标精选" }, recommendedColor: "amber",
    primary: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  },
  {
    id: "bookmark", category: "workflowLife", name: { en: "Bookmark", "zh-CN": "长期收藏" }, recommendedColor: "terracotta",
    primary: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  },
  {
    id: "trophy", category: "workflowLife", name: { en: "Milestone", "zh-CN": "里程碑" }, recommendedColor: "amber",
    primary: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/>',
    secondary: '<path d="M18 2H6v7a6 6 0 0 0 12 0V2z"/>',
  },
  {
    id: "calendar", category: "workflowLife", name: { en: "Schedule", "zh-CN": "排期日程" }, recommendedColor: "sand",
    primary: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/>',
    secondary: '<line x1="3" y1="10" x2="21" y2="10"/>',
  },
  {
    id: "compass", category: "workflowLife", name: { en: "Explore", "zh-CN": "探索方向" }, recommendedColor: "sky",
    primary: '<circle cx="12" cy="12" r="9"/>',
    secondary: '<polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
  },
  ...LINE_ICONS,
] as const;

export const TASK_ICON_MAP: Readonly<Record<TaskIconPresetId, TaskIconMeta>> = Object.fromEntries(
  TASK_ICONS.map((item) => [item.id, item]),
) as Record<TaskIconPresetId, TaskIconMeta>;

export function isTaskIconPresetId(value: unknown): value is TaskIconPresetId {
  return typeof value === "string" && Object.hasOwn(TASK_ICON_MAP, value);
}

export function presetsInCategory(category: TaskIconCategoryId): readonly TaskIconMeta[] {
  return TASK_ICONS.filter((item) => item.category === category);
}

const SUGGESTION_RULES: ReadonlyArray<readonly [TaskIconPresetId, readonly string[]]> = [
  ["security", ["安全", "审计", "漏洞", "tls", "ssl", "证书", "吊销", "竞态", "security", "audit", "cve", "cert"]],
  ["auth", ["token", "oauth", "login", "auth", "cookie", "令牌", "登录", "鉴权", "权限", "keychain"]],
  ["hotfix", ["紧急", "热修", "崩溃", "crash", "hotfix", "p0", "incident", "回滚"]],
  ["bugfix", ["修复", "修", "bug", "fix", "报错", "异常", "闪退", "失败"]],
  ["watch", ["watch", "watchos", "手表", "表盘", "滚轮"]],
  ["voice", ["语音", "麦克风", "录音", "听写", "音频", "voice", "audio", "speech", "whisper", "museion"]],
  ["aiBrain", ["agent", "llm", "ai", "智能体", "模型", "prompt", "mcp", "claude", "gemini"]],
  ["network", ["websocket", "ws", "relay", "wifi", "wi-fi", "重连", "断线", "同步", "网络", "中转", "rpc", "http", "sse"]],
  ["cloud", ["cloud", "cloudflare", "aws", "azure", "云端", "serverless", "worker"]],
  ["server", ["server", "cluster", "k8s", "kubernetes", "主机", "集群", "节点"]],
  ["uiDesign", ["ui", "界面", "布局", "主题", "样式", "图标", "配色", "动画", "键盘", "截图", "css", "tailwind", "swiftui", "studio", "美化"]],
  ["mobile", ["ios", "ipad", "iphone", "duo", "折叠屏", "移动端", "手机", "testflight", "app store", "xcode", "icodex"]],
  ["webGlobe", ["web", "frontend", "react", "next", "浏览器", "网页", "站点"]],
  ["testing", ["测试", "单测", "回归", "test", "vitest", "xctest", "ci", "验证", "压测"]],
  ["release", ["发布", "发版", "上线", "上架", "部署", "打包", "release", "deploy", "archive", "npm"]],
  ["database", ["数据库", "缓存", "存储", "sql", "sqlite", "redis", "cache", "kv", "migration", "持久化"]],
  ["performance", ["性能", "优化", "延迟", "帧率", "抖动", "内存", "cpu", "gpu", "perf", "latency", "benchmark"]],
  ["council", ["议事", "会议", "辩论", "评审", "althing", "council", "review", "pull request"]],
  ["notebook", ["典册", "folio", "kibisis", "笔记", "知识库", "wiki", "收藏"]],
  ["docs", ["文档", "说明", "指南", "报告", "readme", "markdown", "pdf", "doc", "spec"]],
  ["planning", ["规划", "方案", "设计", "架构", "plan", "proposal", "roadmap", "探讨"]],
  ["refactor", ["重构", "清理", "拆分", "迁移", "refactor", "cleanup", "migrate"]],
  ["build", ["编译", "构建", "打包", "cargo", "tsc", "build", "compile", "bundle"]],
  ["branch", ["git", "gitlab", "github", "branch", "merge", "rebase", "分支", "合并"]],
  ["terminal", ["脚本", "shell", "bash", "cli", "ssh", "docker", "linux", "运维", "codex-host", "codexhost"]],
  ["analytics", ["统计", "指标", "遥测", "分析", "token", "费用", "chart", "metric", "analytics", "dashboard"]],
  ["config", ["配置", "设置", "插件", "扩展", "config", "setting", "env"]],
  ["research", ["调研", "对比", "排查", "检查", "随手问", "research", "investigate", "compare"]],
  ["code", ["code", "repo", "sdk", "api", "代码", "仓库"]],
];

/** Ported from iCodexHost SessionModels.swift: deterministic offline semantic icon matcher. */
export function suggestIconLocally(
  title: string,
  preview?: string,
  workspace?: string,
): CustomIconStyle {
  const joined = `${title} ${preview ?? ""} ${workspace ?? ""}`.toLowerCase();
  for (const [preset, keywords] of SUGGESTION_RULES) {
    if (keywords.some((kw) => joined.includes(kw))) {
      const color = TASK_ICON_MAP[preset].recommendedColor;
      return {
        preset,
        color,
        secondaryColor: getComplementaryColor(color),
        colorMode: "duotone",
        source: "smartLocal",
      };
    }
  }
  const fallbackColor = TASK_ICON_MAP.feature.recommendedColor;
  return {
    preset: "feature",
    color: fallbackColor,
    secondaryColor: getComplementaryColor(fallbackColor),
    colorMode: "duotone",
    source: "smartLocal",
  };
}

/** Suggests a Project icon from its title, optional path, and sample conversation titles. */
export function suggestProjectIcon(
  title: string,
  pathHint?: string,
  sampleThreadTitles: readonly string[] = [],
): CustomIconStyle {
  // On Windows/POSIX duplicate folder names, CodexHost falls back to full paths (e.g. `C:\Users\...\app`).
  // Inspect the leaf folder name first so drive letters or parent directories never skew icon matching.
  const leafTitle = /[\\/]/u.test(title)
    ? title.split(/[\\/]/u).filter(Boolean).at(-1) ?? title
    : title;
  const direct = suggestIconLocally(leafTitle);
  if (direct.preset !== "feature") return direct;
  if (leafTitle !== title) {
    const fullDirect = suggestIconLocally(title);
    if (fullDirect.preset !== "feature") return fullDirect;
  }
  if (pathHint) {
    const leaf = pathHint.split(/[\\/]/u).filter(Boolean).at(-1) ?? "";
    if (leaf) {
      const folderPick = suggestIconLocally(leaf);
      if (folderPick.preset !== "feature") return folderPick;
    }
  }
  if (sampleThreadTitles.length > 0) {
    return suggestIconLocally(leafTitle, sampleThreadTitles.slice(0, 5).join(" "), pathHint);
  }
  // Deterministic non-generic icon color/preset variety based on title hash for unnamed repos
  let hash = 0;
  for (let i = 0; i < leafTitle.length; i += 1) hash = (hash * 31 + leafTitle.charCodeAt(i)) >>> 0;
  const fallbackPresets: readonly TaskIconPresetId[] = [
    "code", "terminal", "branch", "notebook", "desktop", "compass", "rocket", "feature",
  ];
  const preset = fallbackPresets[hash % fallbackPresets.length] ?? "code";
  const color = TASK_ICON_MAP[preset].recommendedColor;
  return {
    preset,
    color,
    secondaryColor: getComplementaryColor(color),
    colorMode: "duotone",
    source: "smartLocal",
  };
}

export type IconPackStyle = "studio3d" | "vector";

let activeIconPackStyle: IconPackStyle = "studio3d";
const studioIconUrlCache = new Map<TaskIconPresetId, string | null>();

export function setActiveIconPackStyle(style: IconPackStyle): void {
  activeIconPackStyle = style;
}

export function getActiveIconPackStyle(): IconPackStyle {
  return activeIconPackStyle;
}

/**
 * Resolve same-origin URL for a bundled Nano Banana 3D studio icon (`assets/icons/<preset>.png`).
 * Works identically from `web/index.mjs` and `page/index.mjs` under Desktop Shell, Web, LAN, and Relay.
 */
export function resolveStudioIconUrl(preset: TaskIconPresetId): string | null {
  if (preset.startsWith("line-")) return null;
  const cached = studioIconUrlCache.get(preset);
  if (cached !== undefined) return cached;
  try {
    const resolved = new URL(`../assets/icons/${preset}.png`, import.meta.url).href;
    studioIconUrlCache.set(preset, resolved);
    return resolved;
  } catch {
    studioIconUrlCache.set(preset, null);
    return null;
  }
}

function buildVectorGlyphMarkup(
  meta: TaskIconMeta,
  glyphPx: number,
  mode: IconColorMode,
  primaryHex: string,
  secondaryHex: string,
  tertiaryHex: string,
  isDark: boolean,
): string {
  let primaryStroke = "#FFFFFF";
  let secondaryStroke = "rgba(255,255,255,0.82)";

  if (mode === "duotone") {
    primaryStroke = primaryHex;
    secondaryStroke = secondaryHex;
  } else if (mode === "multicolor") {
    primaryStroke = primaryHex;
    secondaryStroke = tertiaryHex;
  } else if (mode === "monochrome") {
    primaryStroke = `color-mix(in srgb, ${primaryHex} 68%, ${isDark ? "white" : "black"})`;
    secondaryStroke = primaryStroke;
  }

  const secondaryGroup = meta.secondary
    ? `<g stroke="${secondaryStroke}" color="${secondaryStroke}">${meta.secondary}</g>`
    : "";

  return (
    `<svg width="${glyphPx}" height="${glyphPx}" viewBox="0 0 24 24" fill="none" ` +
    `stroke="${primaryStroke}" color="${primaryStroke}" stroke-width="2" ` +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
    `<g stroke="${primaryStroke}" color="${primaryStroke}">${meta.primary}</g>${secondaryGroup}</svg>`
  );
}

/**
 * Render an iCodexHost Project (rounded-square) or Thread (circular) icon tile as a DOM element.
 * Supports both Nano Banana 3D Studio Models (`studio3d`, default) and classic dual-layer inline
 * SVG vectors (`vector`), across all 4 color modes and Light/Dark themes.
 */
export function createIconTileElement(
  style: CustomIconStyle,
  options: {
    readonly size: number;
    readonly shape: "squircle" | "circle";
    readonly isDark: boolean;
    readonly className?: string;
    readonly iconPackStyle?: IconPackStyle;
  },
): HTMLSpanElement {
  const { size, shape, isDark, className } = options;
  const packStyle: IconPackStyle = options.iconPackStyle ?? activeIconPackStyle;
  const meta = TASK_ICON_MAP[style.preset] ?? TASK_ICON_MAP.feature;
  const primaryHex = getColorMeta(style.color).swatch;
  const secondaryId = style.secondaryColor ?? getComplementaryColor(style.color);
  const secondaryHex = getColorMeta(secondaryId).swatch;
  const tertiaryId = getComplementaryColor(secondaryId);
  const tertiaryHex = COLOR_TAG_MAP[tertiaryId]?.swatch ?? "#06B6D4";
  const mode = style.colorMode ?? "duotone";

  const el = document.createElement("span");
  el.className = className ? `remu-icon-tile ${className}` : "remu-icon-tile";
  el.setAttribute("aria-hidden", "true");
  el.dataset.remuIconPreset = style.preset;
  el.dataset.remuIconMode = mode;
  el.dataset.remuShape = shape;

  const radius = shape === "circle" ? "50%" : `${Math.max(5, Math.round(size * 0.27))}px`;
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.style.borderRadius = radius;
  if (shape === "circle") {
    el.style.overflow = "hidden";
    el.style.setProperty("corner-shape", "round");
  }

  const lineIcon = meta.id.startsWith("line-");
  const glyphPx = Math.max(10, Math.round(size * (lineIcon ? 0.8 : 0.56)));
  if (lineIcon && mode === "monochrome") {
    el.dataset.remuIconPack = "line";
    el.innerHTML = buildVectorGlyphMarkup(meta, glyphPx, mode, primaryHex, secondaryHex, tertiaryHex, isDark);
    return el;
  }
  const applyVectorVisual = (): void => {
    el.classList.remove("is-studio3d");
    el.dataset.remuIconPack = "vector";
    if (mode === "monochrome") {
      el.style.background = hexToRgba(primaryHex, isDark ? 0.2 : 0.12);
      el.style.border = `1px solid ${hexToRgba(primaryHex, isDark ? 0.42 : 0.32)}`;
      el.style.boxShadow = "none";
    } else if (mode === "gradient") {
      el.style.background = `linear-gradient(135deg, ${primaryHex}, ${secondaryHex})`;
      el.style.border = `1px solid rgba(255,255,255,${isDark ? 0.22 : 0.34})`;
      el.style.boxShadow = `0 1px 4px ${hexToRgba(primaryHex, isDark ? 0.34 : 0.22)}`;
    } else if (mode === "multicolor") {
      el.style.background = isDark
        ? `linear-gradient(135deg, #1E222D, ${hexToRgba(tertiaryHex, 0.22)})`
        : `linear-gradient(135deg, #FFFFFF, ${hexToRgba(tertiaryHex, 0.14)})`;
      el.style.border = `1px solid ${hexToRgba(primaryHex, 0.62)}`;
      el.style.boxShadow = `0 1px 3px ${hexToRgba(secondaryHex, isDark ? 0.32 : 0.2)}`;
    } else {
      el.style.background = `linear-gradient(135deg, ${hexToRgba(primaryHex, isDark ? 0.28 : 0.16)}, ${hexToRgba(secondaryHex, isDark ? 0.22 : 0.13)})`;
      el.style.border = `1px solid ${hexToRgba(primaryHex, isDark ? 0.52 : 0.44)}`;
      el.style.boxShadow = "";
    }
    el.innerHTML = buildVectorGlyphMarkup(meta, glyphPx, mode, primaryHex, secondaryHex, tertiaryHex, isDark);
  };

  const studioUrl = packStyle === "studio3d" ? resolveStudioIconUrl(meta.id) : null;
  if (packStyle === "studio3d" && studioUrl) {
    el.classList.add("is-studio3d");
    el.dataset.remuIconPack = "studio3d";
    const topSheen = isDark ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.68)";
    const baseDrop = isDark ? "rgba(0,0,0,0.28)" : "rgba(15,23,42,0.08)";

    if (mode === "monochrome") {
      el.style.background = `linear-gradient(145deg, ${hexToRgba(primaryHex, isDark ? 0.38 : 0.22)}, ${hexToRgba(primaryHex, isDark ? 0.2 : 0.11)})`;
      el.style.border = `1px solid ${hexToRgba(primaryHex, isDark ? 0.54 : 0.38)}`;
      el.style.boxShadow = `inset 0 1px 0 ${topSheen}, 0 1px 3px ${hexToRgba(primaryHex, isDark ? 0.26 : 0.14)}`;
    } else if (mode === "gradient") {
      el.style.background = `linear-gradient(140deg, ${hexToRgba(primaryHex, isDark ? 0.44 : 0.28)}, ${hexToRgba(secondaryHex, isDark ? 0.32 : 0.19)})`;
      el.style.border = `1px solid ${hexToRgba(primaryHex, isDark ? 0.52 : 0.36)}`;
      el.style.boxShadow = `inset 0 1px 0 ${topSheen}, 0 1px 4px ${hexToRgba(primaryHex, isDark ? 0.28 : 0.16)}`;
    } else if (mode === "multicolor") {
      el.style.background = isDark
        ? `linear-gradient(145deg, #212636, ${hexToRgba(tertiaryHex, 0.24)})`
        : `linear-gradient(145deg, #FFFFFF, ${hexToRgba(tertiaryHex, 0.15)})`;
      el.style.border = `1px solid ${hexToRgba(primaryHex, isDark ? 0.56 : 0.42)}`;
      el.style.boxShadow = `inset 0 1px 0 ${topSheen}, 0 1px 3px ${baseDrop}`;
    } else {
      // duotone: refined translucent studio glass plinth that lets the 3D icon breathe
      el.style.background = isDark
        ? `linear-gradient(145deg, ${hexToRgba(primaryHex, 0.24)}, ${hexToRgba(secondaryHex, 0.14)})`
        : `linear-gradient(145deg, rgba(255,255,255,0.92), ${hexToRgba(primaryHex, 0.14)})`;
      el.style.border = `1px solid ${hexToRgba(primaryHex, isDark ? 0.42 : 0.28)}`;
      el.style.boxShadow = `inset 0 1px 0 ${topSheen}, 0 1px 2px ${baseDrop}`;
    }

    const img = document.createElement("img");
    img.className = "remu-icon-3d-img";
    img.src = studioUrl;
    img.alt = "";
    img.draggable = false;
    img.decoding = "async";
    img.loading = "eager";
    img.addEventListener(
      "error",
      () => {
        applyVectorVisual();
      },
      { once: true },
    );
    el.append(img);
    return el;
  }

  applyVectorVisual();
  return el;
}
