/**
 * Persistent settings schema & sanitizer shared across `web` and `page` entries.
 * Stored via CodexHost `api.storage` (`$CODEXHOST_DATA_DIR/host-extension-data/remu-studio/settings.json`).
 * Keeps field names (`hostTagStyles`, `workspaceIcons`, `workspaceColors`, `threadIcons`,
 * `threadDecorations`, `workingAvatarAnimation`) compatible with iCodexHost (iPad/iOS) so configs
 * can be exported/imported directly between desktop and iPad.
 */
import {
  CARD_BORDER_STYLES,
  ICON_COLOR_MODES,
  THEMES,
  WORKING_ANIMATIONS,
  isColorTagId,
  sanitizeSticker,
  type CardBorderStyleId,
  type ColorTagId,
  type IconColorMode,
  type ThemeId,
  type WorkingAnimationId,
} from "./palette.js";
import { isTaskIconPresetId, type CustomIconStyle, type IconPackStyle } from "./icons.js";
import { isHostTagIconId, type HostTagStyle } from "./host-tags.js";
import { sanitizeTaskPacks, type TaskPack } from "./task-packs.js";

export type { HostTagStyle, IconPackStyle, TaskPack };

export interface ThreadDecoration {
  backgroundColor?: ColorTagId;
  borderColor?: ColorTagId;
  borderStyle: CardBorderStyleId;
  sticker?: string;
}

export interface RemuStudioSettings {
  theme: ThemeId;
  /** Icon rendering pack: Nano Banana 3D spatial models ("studio3d", default) or classic dual-layer SVG ("vector"). */
  iconPackStyle: IconPackStyle;
  workingAnimation: WorkingAnimationId;
  autoSuggestProjectIcons: boolean;
  enableServerScroll: boolean;
  enableSubthreadFolding: boolean;
  openSubthreadsInFloatingWindow: boolean;
  enableSquadBar: boolean;
  enableTwoLevelTabs: boolean;
  showStickersOnTabs: boolean;
  compactSidebarCards: boolean;
  enableEmbedPdf: boolean;
  enableTextEditor: boolean;
  /** Replace CodexHost's read-only File Workspace with the built-in offline CodeMirror 6 IDE (new/edit/rename/delete/search). */
  enableWorkspaceIde: boolean;
  dockQuotaOrbInFooter: boolean;
  enableUnreadGlow: boolean;
  collapseNewSessionRow: boolean;
  /** Disable plain Enter to send in chat composer (Enter always inserts newline; Cmd/Ctrl+Enter sends). */
  enterInsertsNewline: boolean;
  /** Group Row 1 Project tabs into spaced status segments (Pinned -> Newest Unread -> Running -> Read). */
  sortProjectTabsByStatus: boolean;
  /** Group Row 2 Conversation tabs into spaced status segments (Pinned -> Newest Unread -> Running -> Read). */
  sortThreadTabsByStatus: boolean;
  /** Replace CodexHost's built-in sidebar browser with the shared persistent Agent Browser (Chrome CDP + MCP). */
  enableAgentBrowser: boolean;
  /** Default download directory for Agent Browser (empty string => system ~/Downloads). */
  browserDownloadDir: string;
  /** Show an explicit Save / Cancel confirmation bar before completing browser downloads. */
  browserConfirmDownloads: boolean;
  /** Active persistent browser profile ID shared across all projects & Agents. */
  browserProfile: string;
  /** Loopback Chrome DevTools Protocol port exposed for external Agent MCP / Playwright attach. */
  browserCdpPort: number;
  /** Optional custom Chrome / Edge / Brave executable path (empty => auto-detect). */
  browserExecutablePath: string;
  workspaceIcons: Record<string, CustomIconStyle>;
  workspaceColors: Record<string, ColorTagId>;
  threadIcons: Record<string, CustomIconStyle>;
  threadDecorations: Record<string, ThreadDecoration>;
  /** Matches iCodexHost `LocalDisplayCustomization.hostTagStyles` 1:1. */
  hostTagStyles: Record<string, HostTagStyle>;
  /** Host tab keys hidden from the sidebar HostScopeTabBar (`local` or remote host display name). */
  hiddenHosts: string[];
  /** Safari-style pinned top-row Project Tab keys (compact icon + merged status/count badge). */
  pinnedProjects: string[];
  /** Safari-style pinned second-row Conversation Tab IDs (compact avatar + merged status/count badge). */
  pinnedThreads: string[];
  /** Custom project task-pack folders ("任务包") grouping conversations inside each project. */
  taskPacks: TaskPack[];
  /** Additional local directory paths attached to each project (Multi-Root Workspace support). */
  projectExtraDirs: Record<string, string[]>;
}

export const DEFAULT_SETTINGS: RemuStudioSettings = {
  theme: "editorial-studio",
  iconPackStyle: "studio3d",
  workingAnimation: "orbitalSweep",
  autoSuggestProjectIcons: true,
  enableServerScroll: true,
  enableSubthreadFolding: true,
  openSubthreadsInFloatingWindow: true,
  enableSquadBar: true,
  enableTwoLevelTabs: true,
  showStickersOnTabs: true,
  compactSidebarCards: false,
  enableEmbedPdf: true,
  enableTextEditor: true,
  enableWorkspaceIde: true,
  dockQuotaOrbInFooter: true,
  enableUnreadGlow: true,
  collapseNewSessionRow: false,
  enterInsertsNewline: true,
  sortProjectTabsByStatus: false,
  sortThreadTabsByStatus: false,
  enableAgentBrowser: true,
  browserDownloadDir: "",
  browserConfirmDownloads: false,
  browserProfile: "default",
  browserCdpPort: 9333,
  browserExecutablePath: "",
  workspaceIcons: {},
  workspaceColors: {},
  threadIcons: {},
  threadDecorations: {},
  hostTagStyles: {},
  hiddenHosts: [],
  pinnedProjects: [],
  pinnedThreads: [],
  taskPacks: [],
  projectExtraDirs: {},
};

const VALID_THEMES = new Set<string>(THEMES.map((t) => t.id));
const VALID_MODES = new Set<string>(ICON_COLOR_MODES.map((m) => m.id));
const VALID_BORDERS = new Set<string>(CARD_BORDER_STYLES.map((b) => b.id));
const VALID_ANIMS = new Set<string>(WORKING_ANIMATIONS.map((a) => a.id));

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function sanitizeCustomIcon(value: unknown): CustomIconStyle | undefined {
  if (!isRecord(value)) return undefined;
  if (!isTaskIconPresetId(value.preset) || !isColorTagId(value.color)) return undefined;
  const colorMode: IconColorMode =
    typeof value.colorMode === "string" && VALID_MODES.has(value.colorMode)
      ? (value.colorMode as IconColorMode)
      : "duotone";
  const result: CustomIconStyle = {
    preset: value.preset,
    color: value.color,
    colorMode,
  };
  if (isColorTagId(value.secondaryColor)) result.secondaryColor = value.secondaryColor;
  if (value.source === "manual" || value.source === "smartLocal") result.source = value.source;
  return result;
}

function sanitizeDecoration(value: unknown): ThreadDecoration | undefined {
  if (!isRecord(value)) return undefined;
  const borderStyle: CardBorderStyleId =
    typeof value.borderStyle === "string" && VALID_BORDERS.has(value.borderStyle)
      ? (value.borderStyle as CardBorderStyleId)
      : "standard";
  const backgroundColor = isColorTagId(value.backgroundColor) ? value.backgroundColor : undefined;
  const borderColor = isColorTagId(value.borderColor) ? value.borderColor : undefined;
  const sticker = sanitizeSticker(typeof value.sticker === "string" ? value.sticker : undefined);
  if (!backgroundColor && !borderColor && borderStyle === "standard" && !sticker) {
    return undefined;
  }
  const out: ThreadDecoration = { borderStyle };
  if (backgroundColor) out.backgroundColor = backgroundColor;
  if (borderColor) out.borderColor = borderColor;
  if (sticker) out.sticker = sticker;
  return out;
}

function sanitizeIconRecord(raw: unknown): Record<string, CustomIconStyle> {
  if (!isRecord(raw)) return {};
  const out: Record<string, CustomIconStyle> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!k || k.length > 256) continue;
    const clean = sanitizeCustomIcon(v);
    if (clean) out[k] = clean;
  }
  return out;
}

function sanitizeColorRecord(raw: unknown): Record<string, ColorTagId> {
  if (!isRecord(raw)) return {};
  const out: Record<string, ColorTagId> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!k || k.length > 256) continue;
    if (isColorTagId(v)) out[k] = v;
  }
  return out;
}

function sanitizeDecorationRecord(raw: unknown): Record<string, ThreadDecoration> {
  if (!isRecord(raw)) return {};
  const out: Record<string, ThreadDecoration> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!k || k.length > 256) continue;
    const clean = sanitizeDecoration(v);
    if (clean) out[k] = clean;
  }
  return out;
}

function sanitizeHostTagStyles(raw: unknown): Record<string, HostTagStyle> {
  if (!isRecord(raw)) return {};
  const out: Record<string, HostTagStyle> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!k || k.length > 256 || !isRecord(v)) continue;
    const customName =
      typeof v.customName === "string" && v.customName.trim().length > 0
        ? v.customName.trim().slice(0, 64)
        : undefined;
    const iconName = isHostTagIconId(v.iconName) ? v.iconName : undefined;
    const color = isColorTagId(v.color) ? v.color : undefined;
    if (customName || iconName || color) {
      out[k] = {
        ...(customName ? { customName } : {}),
        ...(iconName ? { iconName } : {}),
        ...(color ? { color } : {}),
      };
    }
  }
  return out;
}

function sanitizeStringList(raw: unknown, maxLen: number, rejectReserved?: ReadonlySet<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const key = item.trim();
    if (!key || key.length > 256 || rejectReserved?.has(key)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= maxLen) break;
  }
  return out;
}

const RESERVED_HOST_KEYS = new Set(["all", "全部"]);

function sanitizeHiddenHosts(raw: unknown): string[] {
  return sanitizeStringList(raw, 128, RESERVED_HOST_KEYS);
}

function sanitizePinnedProjects(raw: unknown): string[] {
  return sanitizeStringList(raw, 64);
}

function sanitizePinnedThreads(raw: unknown): string[] {
  return sanitizeStringList(raw, 128);
}

export function normalizeDirPathKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "/" || /^[A-Za-z]:[/\\]?$/u.test(trimmed)) return trimmed;
  return trimmed.replace(/[/\\]+$/u, "");
}

function sanitizeProjectExtraDirs(raw: unknown): Record<string, string[]> {
  if (!isRecord(raw)) return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    const cleanKey = normalizeDirPathKey(k);
    if (!cleanKey || cleanKey.length > 512 || !Array.isArray(v)) continue;
    const dirs: string[] = [];
    const seen = new Set<string>([cleanKey]);
    for (const item of v) {
      if (typeof item !== "string") continue;
      const cleanDir = normalizeDirPathKey(item);
      if (!cleanDir || cleanDir.length > 512 || seen.has(cleanDir)) continue;
      seen.add(cleanDir);
      dirs.push(cleanDir);
      if (dirs.length >= 20) break;
    }
    if (dirs.length > 0) out[cleanKey] = dirs;
  }
  return out;
}

export function getProjectExtraDirs(
  map: Readonly<Record<string, readonly string[]>>,
  keys: ReadonlyArray<string | undefined>,
  primaryRoot?: string,
): string[] {
  const primaryNorm = primaryRoot ? normalizeDirPathKey(primaryRoot) : "";
  const seen = new Set<string>(primaryNorm ? [primaryNorm] : []);
  const out: string[] = [];
  for (const rawKey of keys) {
    if (!rawKey) continue;
    const key = normalizeDirPathKey(rawKey);
    const list = map[rawKey] ?? map[key];
    if (!list) continue;
    for (const dir of list) {
      const clean = normalizeDirPathKey(dir);
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function addProjectExtraDir(
  map: Readonly<Record<string, readonly string[]>>,
  projectKey: string,
  dirPath: string,
  primaryRoot?: string,
): Record<string, string[]> {
  const key = normalizeDirPathKey(projectKey);
  const cleanDir = normalizeDirPathKey(dirPath);
  const primaryNorm = primaryRoot ? normalizeDirPathKey(primaryRoot) : "";
  if (!key || !cleanDir || (primaryNorm && cleanDir === primaryNorm)) {
    return { ...(map as Record<string, string[]>) };
  }
  const existing = map[key] ? [...map[key]] : [];
  if (existing.includes(cleanDir)) return { ...(map as Record<string, string[]>) };
  return {
    ...(map as Record<string, string[]>),
    [key]: [...existing, cleanDir].slice(0, 20),
  };
}

export function removeProjectExtraDir(
  map: Readonly<Record<string, readonly string[]>>,
  keys: ReadonlyArray<string | undefined>,
  dirPath: string,
): Record<string, string[]> {
  const target = normalizeDirPathKey(dirPath);
  const next: Record<string, string[]> = {};
  const matchKeys = new Set(keys.filter(Boolean).map((k) => normalizeDirPathKey(k!)));
  for (const [k, list] of Object.entries(map)) {
    if (matchKeys.has(normalizeDirPathKey(k))) {
      const filtered = list.filter((d) => normalizeDirPathKey(d) !== target);
      if (filtered.length > 0) next[k] = filtered;
    } else {
      next[k] = [...list];
    }
  }
  return next;
}

function sanitizeBrowserProfile(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_SETTINGS.browserProfile;
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 48);
  return clean || DEFAULT_SETTINGS.browserProfile;
}

function sanitizeBrowserPort(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_SETTINGS.browserCdpPort;
  const rounded = Math.round(n);
  if (rounded < 1024 || rounded > 65530) return DEFAULT_SETTINGS.browserCdpPort;
  return rounded;
}

function sanitizeBrowserPath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, 512);
}

export function normalizeSettings(raw: unknown): RemuStudioSettings {
  if (!isRecord(raw)) return { ...DEFAULT_SETTINGS };
  // Support both `remu-studio` settings and imported iCodexHost `LocalDisplayCustomization` snapshots!
  const rawAnim = raw.workingAnimation ?? raw.workingAvatarAnimation;
  const rawHosts = raw.hostTagStyles ?? raw.hostStyles;
  return {
    theme:
      typeof raw.theme === "string" && VALID_THEMES.has(raw.theme)
        ? (raw.theme as ThemeId)
        : DEFAULT_SETTINGS.theme,
    iconPackStyle:
      raw.iconPackStyle === "studio3d" || raw.iconPackStyle === "vector"
        ? raw.iconPackStyle
        : DEFAULT_SETTINGS.iconPackStyle,
    workingAnimation:
      typeof rawAnim === "string" && VALID_ANIMS.has(rawAnim)
        ? (rawAnim as WorkingAnimationId)
        : DEFAULT_SETTINGS.workingAnimation,
    autoSuggestProjectIcons:
      typeof raw.autoSuggestProjectIcons === "boolean"
        ? raw.autoSuggestProjectIcons
        : DEFAULT_SETTINGS.autoSuggestProjectIcons,
    enableServerScroll:
      typeof raw.enableServerScroll === "boolean"
        ? raw.enableServerScroll
        : DEFAULT_SETTINGS.enableServerScroll,
    enableSubthreadFolding:
      typeof raw.enableSubthreadFolding === "boolean"
        ? raw.enableSubthreadFolding
        : DEFAULT_SETTINGS.enableSubthreadFolding,
    openSubthreadsInFloatingWindow:
      typeof raw.openSubthreadsInFloatingWindow === "boolean"
        ? raw.openSubthreadsInFloatingWindow
        : DEFAULT_SETTINGS.openSubthreadsInFloatingWindow,
    enableSquadBar:
      typeof raw.enableSquadBar === "boolean"
        ? raw.enableSquadBar
        : DEFAULT_SETTINGS.enableSquadBar,
    enableTwoLevelTabs:
      typeof raw.enableTwoLevelTabs === "boolean"
        ? raw.enableTwoLevelTabs
        : DEFAULT_SETTINGS.enableTwoLevelTabs,
    showStickersOnTabs:
      typeof raw.showStickersOnTabs === "boolean"
        ? raw.showStickersOnTabs
        : DEFAULT_SETTINGS.showStickersOnTabs,
    compactSidebarCards:
      typeof raw.compactSidebarCards === "boolean"
        ? raw.compactSidebarCards
        : DEFAULT_SETTINGS.compactSidebarCards,
    enableEmbedPdf:
      typeof raw.enableEmbedPdf === "boolean"
        ? raw.enableEmbedPdf
        : DEFAULT_SETTINGS.enableEmbedPdf,
    enableTextEditor:
      typeof raw.enableTextEditor === "boolean"
        ? raw.enableTextEditor
        : DEFAULT_SETTINGS.enableTextEditor,
    enableWorkspaceIde:
      typeof raw.enableWorkspaceIde === "boolean"
        ? raw.enableWorkspaceIde
        : DEFAULT_SETTINGS.enableWorkspaceIde,
    dockQuotaOrbInFooter:
      typeof raw.dockQuotaOrbInFooter === "boolean"
        ? raw.dockQuotaOrbInFooter
        : DEFAULT_SETTINGS.dockQuotaOrbInFooter,
    enableUnreadGlow:
      typeof raw.enableUnreadGlow === "boolean"
        ? raw.enableUnreadGlow
        : DEFAULT_SETTINGS.enableUnreadGlow,
    collapseNewSessionRow:
      typeof raw.collapseNewSessionRow === "boolean"
        ? raw.collapseNewSessionRow
        : DEFAULT_SETTINGS.collapseNewSessionRow,
    enterInsertsNewline:
      typeof raw.enterInsertsNewline === "boolean"
        ? raw.enterInsertsNewline
        : DEFAULT_SETTINGS.enterInsertsNewline,
    sortProjectTabsByStatus:
      typeof raw.sortProjectTabsByStatus === "boolean"
        ? raw.sortProjectTabsByStatus
        : DEFAULT_SETTINGS.sortProjectTabsByStatus,
    sortThreadTabsByStatus:
      typeof raw.sortThreadTabsByStatus === "boolean"
        ? raw.sortThreadTabsByStatus
        : DEFAULT_SETTINGS.sortThreadTabsByStatus,
    enableAgentBrowser:
      typeof raw.enableAgentBrowser === "boolean"
        ? raw.enableAgentBrowser
        : DEFAULT_SETTINGS.enableAgentBrowser,
    browserDownloadDir: sanitizeBrowserPath(raw.browserDownloadDir),
    browserConfirmDownloads:
      typeof raw.browserConfirmDownloads === "boolean"
        ? raw.browserConfirmDownloads
        : DEFAULT_SETTINGS.browserConfirmDownloads,
    browserProfile: sanitizeBrowserProfile(raw.browserProfile),
    browserCdpPort: sanitizeBrowserPort(raw.browserCdpPort),
    browserExecutablePath: sanitizeBrowserPath(raw.browserExecutablePath),
    workspaceIcons: sanitizeIconRecord(raw.workspaceIcons),
    workspaceColors: sanitizeColorRecord(raw.workspaceColors),
    threadIcons: sanitizeIconRecord(raw.threadIcons),
    threadDecorations: sanitizeDecorationRecord(raw.threadDecorations),
    hostTagStyles: sanitizeHostTagStyles(rawHosts),
    hiddenHosts: sanitizeHiddenHosts(raw.hiddenHosts),
    pinnedProjects: sanitizePinnedProjects(raw.pinnedProjects),
    pinnedThreads: sanitizePinnedThreads(raw.pinnedThreads),
    taskPacks: sanitizeTaskPacks(raw.taskPacks),
    projectExtraDirs: sanitizeProjectExtraDirs(raw.projectExtraDirs),
  };
}

export function serializeSettings(settings: RemuStudioSettings): Record<string, unknown> {
  // Include `workingAvatarAnimation` alias on export so iCodexHost (iPad/iOS) reads it cleanly too.
  return JSON.parse(
    JSON.stringify({
      ...settings,
      workingAvatarAnimation: settings.workingAnimation,
    }),
  ) as Record<string, unknown>;
}
