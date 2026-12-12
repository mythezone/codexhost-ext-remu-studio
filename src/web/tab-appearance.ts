import { getColorMeta, type ColorTagId } from "../shared/palette.js";
import { tabPair, type TabColor, type ProjectTabColors, type TabDisplaySettings, type TabLightAppearance, type ThreadDecoration } from "../shared/settings.js";
import type { TabStatusKind } from "./tab-sorting.js";

export type TabLightState = Exclude<TabStatusKind, "">;

/** Artwork sizes in CSS pixels. The header and both appearance previews share them. */
const TAB_ICONS = {
  standard: { custom: 16, agent: 16, chat: 15 },
  compact: { custom: 14, agent: 13, chat: 13 },
} as const;

export function tabIconSizes(compact: boolean) {
  return compact ? TAB_ICONS.compact : TAB_ICONS.standard;
}

/** Keep separators, menu items and the appearance preview on the same palette. */
export function applyTabLightPalette(el: HTMLElement, appearance: TabLightAppearance): void {
  el.classList.toggle("remu-use-tab-lights", appearance.useTabLights);
  if (appearance.tabRunningColor) {
    el.style.setProperty("--remu-tab-running-color", getColorMeta(appearance.tabRunningColor).swatch);
  }
}

export function createTabLight(state: TabLightState, appearance: TabLightAppearance): HTMLElement {
  const dot = document.createElement("span");
  dot.className = `remu-status-dot remu-thread-activity is-${state}`;
  dot.dataset.remuLightMotion = appearance.tabLightMotion;
  dot.setAttribute("aria-hidden", "true");
  applyTabLightPalette(dot, appearance);
  return dot;
}

/** Projects, branches and pending requests use symbols in the standard UI. */
export function createTabStatus(state: TabLightState, appearance: TabDisplaySettings): HTMLElement {
  if (appearance.useTabLights) return createTabLight(state, appearance);
  const marker = document.createElement("span");
  marker.className = `remu-tab-status is-${state}`;
  marker.setAttribute("aria-hidden", "true");
  return marker;
}

/** List rows used plain theme dots before the optional tab palette. */
export function createTabListStatus(state: TabLightState, appearance?: TabLightAppearance): HTMLElement {
  if (appearance?.useTabLights) return createTabLight(state, appearance);
  const dot = document.createElement("span");
  dot.className = `remu-status-dot is-${state}`;
  dot.setAttribute("aria-hidden", "true");
  return dot;
}

export interface ProjectTabAppearance {
  colors?: ProjectTabColors;
  fallbackAccent?: ColorTagId;
}

function swatch(color: TabColor | "default" | undefined): string | undefined {
  return color && color !== "default" ? (color.startsWith("#") ? color : getColorMeta(color as ColorTagId).swatch) : undefined;
}

function setExactFill(tab: HTMLElement, color: string | undefined): void {
  if (!color?.startsWith("#")) return;
  tab.style.setProperty("--remu-exact-tab-fill", color);
  const linear = [1, 3, 5].map(start => {
    const channel = parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  tab.style.setProperty("--remu-exact-tab-ink", luminance > 0.179 ? "#000" : "#fff");
}

export function applyProjectTabColors(
  tab: HTMLElement,
  project: ProjectTabAppearance,
  enabled: boolean,
  dark: boolean,
): void {
  if (!enabled) return;
  const pair = tabPair(project.colors, dark);
  setExactFill(tab, pair.tabBackgroundColor);
  const accent = swatch(pair.tabAccentColor ?? project.fallbackAccent);
  const fill = swatch(pair.tabBackgroundColor);
  if (accent) tab.style.setProperty("--remu-tab-accent", accent);
  if (fill) tab.style.setProperty("--remu-project-fill", fill);
}

export function conversationTabMode(decoration?: Partial<ThreadDecoration>): ThreadDecoration["tabColorMode"] {
  if (decoration?.tabColorMode) return decoration.tabColorMode;
  // Older versions saved custom tab colors without a mode.
  if (decoration?.tabBackgroundColor || decoration?.tabAccentColor || decoration?.light || decoration?.dark) return "custom";
  return undefined;
}

export function applyConversationTabColors(
  tab: HTMLElement,
  decoration: Partial<ThreadDecoration> | undefined,
  project: ProjectTabAppearance,
  enabled: boolean,
  dark: boolean,
): void {
  if (!enabled) return;
  const idle = decoration?.idleTab ?? project.colors?.idleTab;
  if (idle && !tab.classList.contains("is-active") && idle.mode !== "tint") {
    if (idle.mode === "plain") return;
    const pair = tabPair(idle, dark);
    const fill = swatch(pair.tabBackgroundColor);
    const accent = swatch(pair.tabAccentColor);
    if (fill) {
      tab.style.setProperty("--remu-idle-fill", fill);
      setExactFill(tab, pair.tabBackgroundColor);
    }
    if (accent) tab.style.setProperty("--remu-idle-accent", accent);
    tab.dataset.remuIdle = "custom";
    return;
  }
  const override = conversationTabMode(decoration);
  const mode = override ?? project.colors?.conversationMode ?? "project";
  if (mode !== "custom") {
    applyProjectTabColors(tab, project, enabled, dark);
    tab.dataset.remuTabColorMode = mode;
    tab.dataset.tinted = "1";
    return;
  }
  const pair = tabPair(override ? decoration : project.colors?.conversationColors, dark);
  setExactFill(tab, pair.tabBackgroundColor);
  const fill = swatch(pair.tabBackgroundColor ?? (override ? decoration?.backgroundColor : undefined));
  const accent = swatch(pair.tabAccentColor) ?? fill;
  if (fill) {
    tab.style.setProperty("--remu-thread-fill", fill);
    tab.dataset.tinted = "1";
  }
  if (accent) tab.style.setProperty("--remu-tab-accent", accent);
  if (pair.tabBackgroundColor === "default") tab.dataset.remuDefaultFill = "";
  // A chosen top line must also work with an unmodified theme background.
  if (accent && !fill) tab.dataset.remuAccentOnly = "";
}
