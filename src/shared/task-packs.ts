/**
 * Pure data model & immutable state helpers for Project Task Packs ("任务包"):
 * custom folder containers inside any project for grouping related conversations,
 * supporting custom icons, tints, border styles, renaming, collapse state, and drag-and-drop.
 */
import type { CustomIconStyle } from "./icons.js";
import { isTaskIconPresetId } from "./icons.js";
import {
  CARD_BORDER_STYLES,
  ICON_COLOR_MODES,
  isColorTagId,
  type CardBorderStyleId,
  type ColorTagId,
  type IconColorMode,
} from "./palette.js";

export interface TaskPackSessionMeta {
  readonly title?: string;
  readonly harnessId?: string;
}

export interface TaskPack {
  readonly id: string;
  readonly projectKey: string;
  readonly name: string;
  readonly icon?: CustomIconStyle;
  readonly color?: ColorTagId;
  readonly borderStyle?: CardBorderStyleId;
  readonly collapsed: boolean;
  readonly sessionIds: readonly string[];
  readonly sessionMeta?: Readonly<Record<string, TaskPackSessionMeta>>;
  readonly createdAt: number;
}

const VALID_MODES = new Set<string>(ICON_COLOR_MODES.map((m) => m.id));
const VALID_BORDERS = new Set<string>(CARD_BORDER_STYLES.map((b) => b.id));
const MAX_TASK_PACKS = 200;
const MAX_SESSIONS_PER_PACK = 200;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function sanitizePackIcon(raw: unknown): CustomIconStyle | undefined {
  if (!isRecord(raw)) return undefined;
  if (!isTaskIconPresetId(raw.preset) || !isColorTagId(raw.color)) return undefined;
  const colorMode: IconColorMode =
    typeof raw.colorMode === "string" && VALID_MODES.has(raw.colorMode)
      ? (raw.colorMode as IconColorMode)
      : "duotone";
  const out: CustomIconStyle = { preset: raw.preset, color: raw.color, colorMode };
  if (isColorTagId(raw.secondaryColor)) out.secondaryColor = raw.secondaryColor;
  if (raw.source === "manual" || raw.source === "smartLocal") out.source = raw.source;
  return out;
}

export function generateTaskPackId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `pack-${Date.now().toString(36)}-${rand}`;
}

export function sanitizeTaskPacks(raw: unknown): TaskPack[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const claimedByProject = new Map<string, Set<string>>();
  const result: TaskPack[] = [];

  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim().slice(0, 96) : "";
    const projectKey = typeof item.projectKey === "string" ? item.projectKey.trim().slice(0, 256) : "";
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 80) : "";
    if (!id || !projectKey || !name || seenIds.has(id)) continue;
    seenIds.add(id);

    let claimed = claimedByProject.get(projectKey);
    if (!claimed) {
      claimed = new Set<string>();
      claimedByProject.set(projectKey, claimed);
    }

    const sessionIds: string[] = [];
    if (Array.isArray(item.sessionIds)) {
      for (const sid of item.sessionIds) {
        if (typeof sid !== "string" || !sid.trim() || sid.length > 256) continue;
        if (claimed.has(sid)) continue;
        claimed.add(sid);
        sessionIds.push(sid);
        if (sessionIds.length >= MAX_SESSIONS_PER_PACK) break;
      }
    }

    const icon = sanitizePackIcon(item.icon);
    const color = isColorTagId(item.color) ? item.color : undefined;
    const borderStyle: CardBorderStyleId | undefined =
      typeof item.borderStyle === "string" && VALID_BORDERS.has(item.borderStyle)
        ? (item.borderStyle as CardBorderStyleId)
        : undefined;
    const collapsed = typeof item.collapsed === "boolean" ? item.collapsed : false;
    const createdAt =
      typeof item.createdAt === "number" && Number.isFinite(item.createdAt)
        ? item.createdAt
        : Date.now();

    let sessionMeta: Record<string, TaskPackSessionMeta> | undefined;
    if (isRecord(item.sessionMeta)) {
      const idSet = new Set(sessionIds);
      for (const [sid, metaRaw] of Object.entries(item.sessionMeta)) {
        if (!idSet.has(sid) || !isRecord(metaRaw)) continue;
        const title =
          typeof metaRaw.title === "string" && metaRaw.title.trim()
            ? metaRaw.title.trim().slice(0, 160)
            : undefined;
        const harnessId =
          typeof metaRaw.harnessId === "string" && metaRaw.harnessId.trim()
            ? metaRaw.harnessId.trim().slice(0, 64)
            : undefined;
        if (title || harnessId) {
          sessionMeta ??= {};
          sessionMeta[sid] = { ...(title ? { title } : {}), ...(harnessId ? { harnessId } : {}) };
        }
      }
    }

    result.push({
      id,
      projectKey,
      name,
      ...(icon ? { icon } : {}),
      ...(color ? { color } : {}),
      ...(borderStyle && borderStyle !== "standard" ? { borderStyle } : {}),
      collapsed,
      sessionIds,
      ...(sessionMeta ? { sessionMeta } : {}),
      createdAt,
    });
    if (result.length >= MAX_TASK_PACKS) break;
  }

  return result;
}

export function getPacksForProject(packs: readonly TaskPack[], projectKey: string): TaskPack[] {
  return packs.filter((p) => p.projectKey === projectKey);
}

export function findPackById(packs: readonly TaskPack[], packId: string): TaskPack | undefined {
  return packs.find((p) => p.id === packId);
}

export function findPackContainingSession(
  packs: readonly TaskPack[],
  projectKey: string,
  sessionId: string,
): TaskPack | undefined {
  return packs.find((p) => p.projectKey === projectKey && p.sessionIds.includes(sessionId));
}

export function createTaskPack(
  packs: readonly TaskPack[],
  input: {
    readonly projectKey: string;
    readonly name: string;
    readonly icon?: CustomIconStyle;
    readonly color?: ColorTagId;
    readonly borderStyle?: CardBorderStyleId;
    readonly initialSessionId?: string;
    readonly initialSessionMeta?: TaskPackSessionMeta;
    readonly id?: string;
  },
): { readonly packs: TaskPack[]; readonly created: TaskPack } {
  const cleanName = input.name.trim().slice(0, 80) || "Task Pack";
  const initialSid = input.initialSessionId?.trim();

  // If seeded with a conversation, detach that conversation from any previous pack in this project.
  const base = initialSid
    ? removeSessionFromTaskPacks(packs, input.projectKey, initialSid)
    : [...packs];

  const hasSeedMeta = Boolean(
    initialSid && (input.initialSessionMeta?.title || input.initialSessionMeta?.harnessId),
  );
  const created: TaskPack = {
    id: input.id?.trim() || generateTaskPackId(),
    projectKey: input.projectKey,
    name: cleanName,
    ...(input.icon ? { icon: input.icon } : {}),
    ...(input.color ? { color: input.color } : {}),
    ...(input.borderStyle && input.borderStyle !== "standard"
      ? { borderStyle: input.borderStyle }
      : {}),
    collapsed: false,
    sessionIds: initialSid ? [initialSid] : [],
    ...(hasSeedMeta && initialSid && input.initialSessionMeta
      ? { sessionMeta: { [initialSid]: input.initialSessionMeta } }
      : {}),
    createdAt: Date.now(),
  };

  return { packs: [...base, created], created };
}

export function updateTaskPack(
  packs: readonly TaskPack[],
  packId: string,
  patch: {
    readonly name?: string;
    readonly icon?: CustomIconStyle | null;
    readonly color?: ColorTagId | null;
    readonly borderStyle?: CardBorderStyleId | null;
    readonly collapsed?: boolean;
  },
): TaskPack[] {
  return packs.map((pack) => {
    if (pack.id !== packId) return pack;
    const nextName =
      patch.name !== undefined ? patch.name.trim().slice(0, 80) || pack.name : pack.name;
    const nextIcon = patch.icon === undefined ? pack.icon : patch.icon ?? undefined;
    const nextColor = patch.color === undefined ? pack.color : patch.color ?? undefined;
    const nextBorder =
      patch.borderStyle === undefined
        ? pack.borderStyle
        : patch.borderStyle && patch.borderStyle !== "standard"
          ? patch.borderStyle
          : undefined;
    const nextCollapsed = patch.collapsed !== undefined ? patch.collapsed : pack.collapsed;

    return {
      id: pack.id,
      projectKey: pack.projectKey,
      name: nextName,
      ...(nextIcon ? { icon: nextIcon } : {}),
      ...(nextColor ? { color: nextColor } : {}),
      ...(nextBorder ? { borderStyle: nextBorder } : {}),
      collapsed: nextCollapsed,
      sessionIds: pack.sessionIds,
      ...(pack.sessionMeta ? { sessionMeta: pack.sessionMeta } : {}),
      createdAt: pack.createdAt,
    };
  });
}

export function deleteTaskPack(packs: readonly TaskPack[], packId: string): TaskPack[] {
  return packs.filter((p) => p.id !== packId);
}

/**
 * Assign a conversation to a Task Pack within its owning project.
 * Automatically detaches it from any prior pack in the same project and expands the target pack.
 */
export function assignSessionToTaskPack(
  packs: readonly TaskPack[],
  projectKey: string,
  sessionId: string,
  targetPackId: string,
  meta?: TaskPackSessionMeta,
): TaskPack[] {
  const target = packs.find((p) => p.id === targetPackId && p.projectKey === projectKey);
  if (!target) return [...packs];

  // Preserve existing metadata if moving between packs and caller didn't supply fresher metadata.
  let carriedMeta = meta;
  if (!carriedMeta?.title) {
    for (const p of packs) {
      if (p.projectKey === projectKey && p.sessionMeta?.[sessionId]) {
        carriedMeta = { ...p.sessionMeta[sessionId], ...carriedMeta };
        break;
      }
    }
  }

  return packs.map((pack) => {
    if (pack.projectKey !== projectKey) return pack;
    if (pack.id === targetPackId) {
      const nextIds = pack.sessionIds.includes(sessionId)
        ? pack.sessionIds
        : [sessionId, ...pack.sessionIds].slice(0, MAX_SESSIONS_PER_PACK);
      const nextMeta =
        carriedMeta && (carriedMeta.title || carriedMeta.harnessId)
          ? { ...(pack.sessionMeta ?? {}), [sessionId]: carriedMeta }
          : pack.sessionMeta;
      return {
        ...pack,
        collapsed: false,
        sessionIds: nextIds,
        ...(nextMeta ? { sessionMeta: nextMeta } : {}),
      };
    }
    if (!pack.sessionIds.includes(sessionId)) return pack;
    const nextIds = pack.sessionIds.filter((id) => id !== sessionId);
    if (!pack.sessionMeta?.[sessionId]) return { ...pack, sessionIds: nextIds };
    const { [sessionId]: _removed, ...restMeta } = pack.sessionMeta;
    return {
      ...pack,
      sessionIds: nextIds,
      ...(Object.keys(restMeta).length > 0 ? { sessionMeta: restMeta } : { sessionMeta: undefined }),
    };
  });
}

export function removeSessionFromTaskPacks(
  packs: readonly TaskPack[],
  projectKey: string,
  sessionId: string,
): TaskPack[] {
  return packs.map((pack) => {
    if (pack.projectKey !== projectKey || !pack.sessionIds.includes(sessionId)) return pack;
    const nextIds = pack.sessionIds.filter((id) => id !== sessionId);
    if (!pack.sessionMeta?.[sessionId]) return { ...pack, sessionIds: nextIds };
    const { [sessionId]: _removed, ...restMeta } = pack.sessionMeta;
    return {
      ...pack,
      sessionIds: nextIds,
      ...(Object.keys(restMeta).length > 0 ? { sessionMeta: restMeta } : { sessionMeta: undefined }),
    };
  });
}

/**
 * Remove archived or deleted conversations from all Task Packs across every project.
 * Returns the original array reference untouched when no pack contains a matching session.
 */
export function pruneSessionsFromTaskPacks(
  packs: readonly TaskPack[],
  shouldRemove: (sessionId: string) => boolean,
): TaskPack[] {
  let changed = false;
  const next = packs.map((pack) => {
    let packDirty = false;
    for (const sid of pack.sessionIds) {
      if (shouldRemove(sid)) {
        packDirty = true;
        break;
      }
    }
    if (!packDirty && pack.sessionMeta) {
      for (const sid of Object.keys(pack.sessionMeta)) {
        if (shouldRemove(sid)) {
          packDirty = true;
          break;
        }
      }
    }
    if (!packDirty) return pack;

    changed = true;
    const nextIds = pack.sessionIds.filter((id) => !shouldRemove(id));
    if (!pack.sessionMeta) return { ...pack, sessionIds: nextIds };
    const restMeta: Record<string, TaskPackSessionMeta> = {};
    for (const [sid, meta] of Object.entries(pack.sessionMeta)) {
      if (!shouldRemove(sid) && nextIds.includes(sid)) {
        restMeta[sid] = meta;
      }
    }
    return {
      ...pack,
      sessionIds: nextIds,
      ...(Object.keys(restMeta).length > 0 ? { sessionMeta: restMeta } : { sessionMeta: undefined }),
    };
  });
  return changed ? next : (packs as TaskPack[]);
}
