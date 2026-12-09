/**
 * Exact iCodexHost (reMU) color palettes, 9 visual themes (incl. 5 dark-crafted night themes),
 * 16 HIG color tags, 7 card border styles, 8 working avatar animations, and 20 curated stickers.
 */

export type ThemeId =
  | "editorial-studio"
  | "ambient-fluid"
  | "tactical-instrument"
  | "tokyo-midnight"
  | "nordic-aurora"
  | "rose-velvet"
  | "forest-matcha"
  | "obsidian-amber"
  | "native";

export type ColorTagId =
  | "sand"
  | "sage"
  | "sky"
  | "lavender"
  | "terracotta"
  | "amber"
  | "rose"
  | "mint"
  | "ocean"
  | "indigo"
  | "emerald"
  | "coral"
  | "marigold"
  | "blossom"
  | "slate"
  | "aurora";

export type IconColorMode = "monochrome" | "duotone" | "gradient" | "multicolor";

export type CardBorderStyleId =
  | "standard"
  | "subtle"
  | "thick"
  | "dashed"
  | "doubleLine"
  | "glow"
  | "flowingRainbow";

export type WorkingAnimationId =
  | "orbitalSweep"
  | "eclipseCorona"
  | "prismSpectrum"
  | "sonarRipple"
  | "constellationOrbit"
  | "quantumArcs"
  | "waveformRing"
  | "minimalSheen";

export interface ThemeMeta {
  readonly id: ThemeId;
  readonly name: { readonly en: string; readonly "zh-CN": string };
  readonly subtitle: { readonly en: string; readonly "zh-CN": string };
  /** Highlights palettes crafted specifically for comfortable low-glare Dark Mode use. */
  readonly darkCraft?: boolean;
  readonly previewLight: {
    readonly bg: string;
    readonly sidebar: string;
    readonly card: string;
    readonly accent: string;
    readonly ink: string;
    readonly border: string;
  };
  readonly previewDark: {
    readonly bg: string;
    readonly sidebar: string;
    readonly card: string;
    readonly accent: string;
    readonly ink: string;
    readonly border: string;
  };
}

export const THEMES: readonly ThemeMeta[] = [
  {
    id: "editorial-studio",
    name: { en: "Editorial Studio", "zh-CN": "Editorial Studio" },
    subtitle: { en: "Warm paper & ink · reading-first", "zh-CN": "暖白纸墨 · 温润阅读优先" },
    previewLight: {
      bg: "#FAF8F4",
      sidebar: "#F3EFE8",
      card: "#FFFFFF",
      accent: "#C85A32",
      ink: "#1C1B19",
      border: "#E6E0D5",
    },
    previewDark: {
      bg: "#171614",
      sidebar: "#1E1C19",
      card: "#23211D",
      accent: "#E0744B",
      ink: "#F3EFE8",
      border: "#35312B",
    },
  },
  {
    id: "ambient-fluid",
    name: { en: "Ambient Fluid", "zh-CN": "Ambient Fluid" },
    subtitle: { en: "Luminous liquid glass · soft aura", "zh-CN": "光感流体 · Grok × Liquid Glass" },
    previewLight: {
      bg: "#F4F6FB",
      sidebar: "#EBEEF7",
      card: "#FFFFFF",
      accent: "#2563EB",
      ink: "#0F172A",
      border: "#DCE1F0",
    },
    previewDark: {
      bg: "#090A0F",
      sidebar: "#0E1018",
      card: "#141724",
      accent: "#56CCF2",
      ink: "#F5F7FF",
      border: "#262B3D",
    },
  },
  {
    id: "tactical-instrument",
    name: { en: "Tactical Instrument", "zh-CN": "Tactical Instrument" },
    subtitle: { en: "Precision hairlines · high contrast", "zh-CN": "精密仪表 · 高信噪比工业控制台" },
    previewLight: {
      bg: "#ECEEEF",
      sidebar: "#E3E6E8",
      card: "#F8F9FA",
      accent: "#EA4300",
      ink: "#111214",
      border: "#C8CDD2",
    },
    previewDark: {
      bg: "#0D0E10",
      sidebar: "#121417",
      card: "#16181C",
      accent: "#FF4F00",
      ink: "#F4F4F1",
      border: "#2A2D34",
    },
  },
  {
    id: "tokyo-midnight",
    name: { en: "Tokyo Midnight", "zh-CN": "东京午夜" },
    subtitle: { en: "Deep indigo night · crisp code focus", "zh-CN": "深邃靛蓝夜幕 · 高对比代码聚焦" },
    darkCraft: true,
    previewLight: {
      bg: "#F4F6FC",
      sidebar: "#EAEDF8",
      card: "#FFFFFF",
      accent: "#3B69D8",
      ink: "#1B2238",
      border: "#D3DAEE",
    },
    previewDark: {
      bg: "#131622",
      sidebar: "#181C2B",
      card: "#1F2438",
      accent: "#7AA2F7",
      ink: "#E6ECFF",
      border: "#2B324B",
    },
  },
  {
    id: "nordic-aurora",
    name: { en: "Nordic Aurora", "zh-CN": "北欧极夜" },
    subtitle: { en: "Polar slate & frost cyan · low eye strain", "zh-CN": "极地青灰与冰川蓝 · 久看不累护眼" },
    darkCraft: true,
    previewLight: {
      bg: "#F5F7FA",
      sidebar: "#EAEFF5",
      card: "#FFFFFF",
      accent: "#3B8299",
      ink: "#232A36",
      border: "#D2DBE8",
    },
    previewDark: {
      bg: "#1B2029",
      sidebar: "#222834",
      card: "#2A3140",
      accent: "#88C0D0",
      ink: "#ECEFF4",
      border: "#384154",
    },
  },
  {
    id: "rose-velvet",
    name: { en: "Rosé Velvet", "zh-CN": "暮色丝绒" },
    subtitle: { en: "Plum charcoal & rose gold · calm dusk", "zh-CN": "暗梅绒夜与玫瑰金 · 柔和暮光质感" },
    darkCraft: true,
    previewLight: {
      bg: "#FAF5F6",
      sidebar: "#F3EAEC",
      card: "#FFFFFF",
      accent: "#B4637A",
      ink: "#2D2438",
      border: "#E2D3D8",
    },
    previewDark: {
      bg: "#161421",
      sidebar: "#1D1A2C",
      card: "#252238",
      accent: "#EBBCBA",
      ink: "#F1ECF8",
      border: "#35304D",
    },
  },
  {
    id: "forest-matcha",
    name: { en: "Forest Matcha", "zh-CN": "深夜苔林" },
    subtitle: { en: "Evergreen charcoal & jade · serene night", "zh-CN": "幽林松炭与翡翠绿 · 沉静专注氛围" },
    darkCraft: true,
    previewLight: {
      bg: "#F4F8F5",
      sidebar: "#EAF1EC",
      card: "#FFFFFF",
      accent: "#238760",
      ink: "#17261F",
      border: "#CFE0D5",
    },
    previewDark: {
      bg: "#111815",
      sidebar: "#16201C",
      card: "#1D2924",
      accent: "#52C496",
      ink: "#E7F2EC",
      border: "#2A3B34",
    },
  },
  {
    id: "obsidian-amber",
    name: { en: "Obsidian Amber", "zh-CN": "黑曜流金" },
    subtitle: { en: "OLED obsidian & warm amber · zero glare", "zh-CN": "深邃黑曜与暖珀金 · 低蓝光无眩光" },
    darkCraft: true,
    previewLight: {
      bg: "#FAF8F3",
      sidebar: "#F2EEE5",
      card: "#FFFFFF",
      accent: "#B77B1F",
      ink: "#1C1914",
      border: "#DFD6C5",
    },
    previewDark: {
      bg: "#0C0C0E",
      sidebar: "#131316",
      card: "#1A1A1F",
      accent: "#E2B05C",
      ink: "#F4F1EA",
      border: "#2C2822",
    },
  },
  {
    id: "native",
    name: { en: "CodexHost Native", "zh-CN": "原生默认配色" },
    subtitle: { en: "Keep host colors with Studio UX", "zh-CN": "保留宿主原色，仅启用图标/标签/分屏增强" },
    previewLight: {
      bg: "#FFFFFF",
      sidebar: "#F5F6F7",
      card: "#FFFFFF",
      accent: "#4176E6",
      ink: "#0F1115",
      border: "#E1E5EE",
    },
    previewDark: {
      bg: "#151517",
      sidebar: "#1B1B1C",
      card: "#232324",
      accent: "#5686FE",
      ink: "#F9FAFB",
      border: "#353638",
    },
  },
] as const;

export interface ColorTagMeta {
  readonly id: ColorTagId;
  readonly name: { readonly en: string; readonly "zh-CN": string };
  readonly swatch: string;
  readonly lightTint: string;
  readonly darkTint: string;
  readonly complementary: ColorTagId;
}

export const COLOR_TAGS: readonly ColorTagMeta[] = [
  { id: "sand", name: { en: "Sand", "zh-CN": "暖沙" }, swatch: "#C6AD8C", lightTint: "#F4EDE1", darkTint: "#383126", complementary: "terracotta" },
  { id: "sage", name: { en: "Sage", "zh-CN": "青苔" }, swatch: "#4E9A7E", lightTint: "#E7F3ED", darkTint: "#1E332B", complementary: "sky" },
  { id: "sky", name: { en: "Sky", "zh-CN": "晴蓝" }, swatch: "#4583D6", lightTint: "#E7F0FA", darkTint: "#1C2D40", complementary: "indigo" },
  { id: "lavender", name: { en: "Lavender", "zh-CN": "丁香" }, swatch: "#8B6FD1", lightTint: "#F0EBF9", darkTint: "#2C253E", complementary: "blossom" },
  { id: "terracotta", name: { en: "Terracotta", "zh-CN": "赤陶" }, swatch: "#D26B46", lightTint: "#F9EBE5", darkTint: "#3B241E", complementary: "amber" },
  { id: "amber", name: { en: "Amber", "zh-CN": "琥珀" }, swatch: "#D99A2B", lightTint: "#FAF1DC", darkTint: "#3A301B", complementary: "coral" },
  { id: "rose", name: { en: "Rose", "zh-CN": "玫红" }, swatch: "#D65279", lightTint: "#FBEAEF", darkTint: "#3D202C", complementary: "amber" },
  { id: "mint", name: { en: "Mint", "zh-CN": "薄荷" }, swatch: "#26A69A", lightTint: "#E3F5F2", darkTint: "#1A3432", complementary: "ocean" },
  { id: "ocean", name: { en: "Ocean", "zh-CN": "深海" }, swatch: "#0284C7", lightTint: "#E2F1F8", darkTint: "#162C3B", complementary: "mint" },
  { id: "indigo", name: { en: "Indigo", "zh-CN": "靛青" }, swatch: "#5856D6", lightTint: "#EAEBFA", darkTint: "#222645", complementary: "aurora" },
  { id: "emerald", name: { en: "Emerald", "zh-CN": "翡翠" }, swatch: "#10B981", lightTint: "#E3F5EA", darkTint: "#173527", complementary: "sky" },
  { id: "coral", name: { en: "Coral", "zh-CN": "珊瑚" }, swatch: "#F97066", lightTint: "#FCECE8", darkTint: "#3E2524", complementary: "marigold" },
  { id: "marigold", name: { en: "Marigold", "zh-CN": "金盏" }, swatch: "#EAB308", lightTint: "#FBF3D9", darkTint: "#3B2D17", complementary: "emerald" },
  { id: "blossom", name: { en: "Blossom", "zh-CN": "樱粉" }, swatch: "#EC4899", lightTint: "#FAECF5", darkTint: "#3C2335", complementary: "coral" },
  { id: "slate", name: { en: "Slate", "zh-CN": "石板" }, swatch: "#64748B", lightTint: "#ECEFF3", darkTint: "#272D36", complementary: "sky" },
  { id: "aurora", name: { en: "Aurora", "zh-CN": "极光" }, swatch: "#06B6D4", lightTint: "#E6F4F7", darkTint: "#1A2F3A", complementary: "lavender" },
] as const;

export const COLOR_TAG_MAP: Readonly<Record<ColorTagId, ColorTagMeta>> = Object.fromEntries(
  COLOR_TAGS.map((tag) => [tag.id, tag]),
) as Record<ColorTagId, ColorTagMeta>;

export function isColorTagId(value: unknown): value is ColorTagId {
  return typeof value === "string" && Object.hasOwn(COLOR_TAG_MAP, value);
}

export function getColorMeta(id: ColorTagId | undefined, fallback: ColorTagId = "indigo"): ColorTagMeta {
  return (id && COLOR_TAG_MAP[id]) || COLOR_TAG_MAP[fallback];
}

export function getComplementaryColor(primary: ColorTagId): ColorTagId {
  const comp = COLOR_TAG_MAP[primary]?.complementary ?? "aurora";
  return comp === primary ? "aurora" : comp;
}

export interface IconColorModeMeta {
  readonly id: IconColorMode;
  readonly name: { readonly en: string; readonly "zh-CN": string };
}

export const ICON_COLOR_MODES: readonly IconColorModeMeta[] = [
  { id: "monochrome", name: { en: "Mono", "zh-CN": "单色" } },
  { id: "duotone", name: { en: "Duotone", "zh-CN": "双色" } },
  { id: "gradient", name: { en: "Gradient", "zh-CN": "渐变" } },
  { id: "multicolor", name: { en: "Multi", "zh-CN": "多彩" } },
] as const;

export interface CardBorderStyleMeta {
  readonly id: CardBorderStyleId;
  readonly name: { readonly en: string; readonly "zh-CN": string };
}

export const CARD_BORDER_STYLES: readonly CardBorderStyleMeta[] = [
  { id: "standard", name: { en: "Default", "zh-CN": "默认" } },
  { id: "subtle", name: { en: "Subtle", "zh-CN": "细实线" } },
  { id: "thick", name: { en: "Thick", "zh-CN": "宽实线" } },
  { id: "dashed", name: { en: "Dashed", "zh-CN": "虚线" } },
  { id: "doubleLine", name: { en: "Double", "zh-CN": "双线框" } },
  { id: "glow", name: { en: "Glow", "zh-CN": "柔光晕" } },
  { id: "flowingRainbow", name: { en: "Rainbow", "zh-CN": "流动彩色" } },
] as const;

export interface WorkingAnimationMeta {
  readonly id: WorkingAnimationId;
  readonly name: { readonly en: string; readonly "zh-CN": string };
  readonly subtitle: { readonly en: string; readonly "zh-CN": string };
}

export const WORKING_ANIMATIONS: readonly WorkingAnimationMeta[] = [
  { id: "orbitalSweep", name: { en: "Orbital Sweep", "zh-CN": "彗星流光" }, subtitle: { en: "Comet sweep & specular sheen", "zh-CN": "经典彗星环绕与镜面掠影" } },
  { id: "eclipseCorona", name: { en: "Eclipse Corona", "zh-CN": "日冕光晕" }, subtitle: { en: "Breathing soft corona halo", "zh-CN": "柔和日冕光环呼吸流转" } },
  { id: "prismSpectrum", name: { en: "Prism Spectrum", "zh-CN": "棱镜极光" }, subtitle: { en: "Full-spectrum silky rainbow ring", "zh-CN": "全彩折射丝滑流动环" } },
  { id: "sonarRipple", name: { en: "Sonar Ripple", "zh-CN": "声呐涟漪" }, subtitle: { en: "Expanding soft pulse waves", "zh-CN": "由内向外扩散的柔和脉冲" } },
  { id: "constellationOrbit", name: { en: "Constellation", "zh-CN": "星轨微光" }, subtitle: { en: "Orbiting micro-star particles", "zh-CN": "三颗微光粒子环轨巡航" } },
  { id: "quantumArcs", name: { en: "Quantum Arcs", "zh-CN": "双弧律动" }, subtitle: { en: "Dual counter-rotating geometric arcs", "zh-CN": "双层几何弧线正反精密旋动" } },
  { id: "waveformRing", name: { en: "Waveform Ring", "zh-CN": "声波共振" }, subtitle: { en: "Rhythmic energy pulse ring", "zh-CN": "环形能量频谱实时跳动" } },
  { id: "minimalSheen", name: { en: "Minimal Sheen", "zh-CN": "极简流影" }, subtitle: { en: "Clean surface light sweep only", "zh-CN": "无外环，仅头像表面柔光扫过" } },
] as const;

export const CURATED_STICKERS: readonly string[] = [
  "🚀", "🔥", "⭐", "⚡", "🎯",
  "🛡️", "🧪", "🐛", "🎨", "📦",
  "💡", "🧠", "🏆", "📌", "🌊",
  "☕", "📝", "🔧", "✨", "💎",
] as const;

export function sanitizeSticker(raw: string | undefined | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return Array.from(trimmed).slice(0, 2).join("");
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(88, 86, 214, ${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
