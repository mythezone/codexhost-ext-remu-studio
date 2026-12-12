/**
 * Reactive sidebar DOM + ThreadTree indexer with persistent Project <-> Session mapping cache.
 * Never mutates React-owned DOM; read-only inspection plus localStorage fallback for collapsed folders.
 * Properly decodes CodexHost remote workspace/session IDs and captures live native harness icons.
 */

export type SessionLiveStatus = "running" | "waiting" | "done" | "";

export interface IndexedProject {
  key: string;
  label: string;
  hostId?: string;
  hostName?: string;
  cwd?: string;
  isRemote: boolean;
  /** True for CodexHost's synthetic per-host remote fallback bucket (`projectId === null`). */
  isRemoteFallback?: boolean;
  /** True when the project (collapsed or expanded) contains at least one finished-unread conversation or sub-thread. */
  hasUnread?: boolean;
  /** Known only from this device's metadata, not a current workspace row or active workspace. */
  cacheOnly?: boolean;
  expanded: boolean;
  sessionIds: string[];
  rowEl?: HTMLElement;
}

export interface IndexedSession {
  id: string;
  title: string;
  projectKey: string;
  harnessId?: string;
  /** Captured live `<img src>` from the native sidebar row (supports `/harness-icons/peer/...`). */
  harnessIconUrl?: string;
  /** Captured live inline `<svg>` markup from CodexHost's `RemotePluginIcon`. */
  harnessIconSvg?: string;
  status: SessionLiveStatus;
  /** True when the session itself is not actively running, but one or more delegated sub-threads are running. */
  awaitingSubthreads?: boolean;
  /** True when one or more delegated sub-threads finished running and remain unread. */
  hasUnreadSubthreads?: boolean;
  isRemote: boolean;
  isBlank?: boolean;
  /** Search must verify cached titles that have no current sidebar, active session or tree entry. */
  cacheOnly?: boolean;
  updatedAtMs?: number;
  rowEl?: HTMLElement;
}

export interface ThreadTreeNodeInfo {
  title?: string;
  harnessId?: string;
  status?: "running" | "waiting" | "idle" | "unknown";
  updatedAtMs?: number;
  archived?: boolean;
}

export interface ThreadTreeData {
  parents: Record<string, string>;
  handoffs: Record<string, { sourceThreadId: string; createdAtMs?: number }>;
  nodes: Record<string, ThreadTreeNodeInfo>;
}

export interface WebActiveSessionInfo {
  id: string;
  title: string;
  cwd: string | null;
  workspaceId: string | null;
  isBlank: boolean;
  isRemote: boolean;
  running: boolean;
}

export interface DecodedRemoteWorkspaceKey {
  readonly hostId: string;
  readonly projectId: string | null;
}

export interface DecodedRemoteSessionId {
  readonly hostId: string;
  readonly threadId: string;
}

export const UNGROUPED_PROJECT_KEY = "__ungrouped__";
const META_CACHE_KEY = "remu-studio:meta-cache:v1";

interface PersistedMetaCache {
  projects: Record<
    string,
    {
      label: string;
      hostId?: string;
      hostName?: string;
      cwd?: string;
      isRemote?: boolean;
      isRemoteFallback?: boolean;
    }
  >;
  sessions: Record<
    string,
    {
      title: string;
      projectKey: string;
      harnessId?: string;
      harnessIconUrl?: string;
      isRemote?: boolean;
    }
  >;
}

const WEB_STATUS_MAP: Record<string, SessionLiveStatus> = {
  ongoing: "running",
  warning: "waiting",
  done: "done",
};

const STATUS_RANK: Record<SessionLiveStatus, number> = {
  "": 0,
  done: 1,
  running: 2,
  waiting: 3,
};

function mergeStatus(a: SessionLiveStatus, b: SessionLiveStatus): SessionLiveStatus {
  return STATUS_RANK[b] > STATUS_RANK[a] ? b : a;
}

function decodeBase64UrlUtf8(payload: string): string | null {
  if (!payload) return null;
  try {
    const padded = payload
      .replace(/-/gu, "+")
      .replace(/_/gu, "/")
      .padEnd(Math.ceil(payload.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/** Decode `remote-workspace:<base64url(JSON([hostId, projectId]))>` (CodexHost shared contract). */
export function decodeRemoteWorkspaceKey(key: string): DecodedRemoteWorkspaceKey | null {
  if (!key || !key.startsWith("remote-workspace:")) return null;
  const payload = key.slice("remote-workspace:".length);
  const decoded = decodeBase64UrlUtf8(payload);
  if (decoded) {
    try {
      const parsed: unknown = JSON.parse(decoded);
      if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        typeof parsed[0] === "string" &&
        parsed[0].length > 0 &&
        (typeof parsed[1] === "string" || parsed[1] === null)
      ) {
        return { hostId: parsed[0], projectId: parsed[1] };
      }
    } catch {
      // Fall through to legacy colon format.
    }
  }
  const sepIdx = payload.indexOf(":");
  if (sepIdx > 0) {
    try {
      const hostId = decodeURIComponent(payload.slice(0, sepIdx));
      const projectId = payload.slice(sepIdx + 1) || null;
      if (hostId) return { hostId, projectId };
    } catch {
      // Ignore malformed encoding.
    }
  }
  return null;
}

export function isRemoteWorkspaceKey(key: string | undefined | null): boolean {
  return Boolean(key && key.startsWith("remote-workspace:"));
}

export function isRemoteFallbackWorkspaceKey(key: string | undefined | null): boolean {
  if (!key) return false;
  const decoded = decodeRemoteWorkspaceKey(key);
  return decoded !== null && decoded.projectId === null;
}

/**
 * Returns true if `key` represents an unclassified / fallback bucket rather than a real Project:
 * empty string, synthetic `__ungrouped__`, or CodexHost's per-host remote fallback (`projectId === null`).
 */
export function isUnclassifiedProjectKey(
  key: string | undefined | null,
  projects?: ReadonlyMap<string, Pick<IndexedProject, "isRemoteFallback">>,
): boolean {
  if (!key || key === UNGROUPED_PROJECT_KEY) return true;
  if (isRemoteFallbackWorkspaceKey(key)) return true;
  if (projects?.get(key)?.isRemoteFallback) return true;
  return false;
}

/** Decode `web-remote:<base64url(JSON([hostId, threadId]))>`. */
export function decodeRemoteSessionId(sessionId: string): DecodedRemoteSessionId | null {
  if (!sessionId || !sessionId.startsWith("web-remote:")) return null;
  const payload = sessionId.slice("web-remote:".length);
  const decoded = decodeBase64UrlUtf8(payload);
  if (!decoded) return null;
  try {
    const parsed: unknown = JSON.parse(decoded);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      parsed[0].length > 0 &&
      typeof parsed[1] === "string" &&
      parsed[1].length > 0
    ) {
      return { hostId: parsed[0], threadId: parsed[1] };
    }
  } catch {
    // Ignore malformed payload.
  }
  return null;
}

export function formatRemoteHostFallbackName(hostId: string): string {
  if (hostId.startsWith("remote-control:")) return "Remote Control";
  return hostId.replace(/^remote-(?:peer|ssh-(?:discovered|codex-managed)):/u, "") || hostId;
}

export function normalizeComparePath(raw: string): string {
  const unified = raw.trim().replaceAll("\\", "/").replace(/\/+$/u, "");
  return /^[a-z]:/iu.test(unified) ? unified.toLowerCase() : unified;
}

export function extractSessionIdFromRowKey(
  rowKey: string | null,
  knownGroupKey?: string,
): string | null {
  if (!rowKey) return null;
  if (rowKey.startsWith("session:")) return rowKey.slice("session:".length);
  if (rowKey.startsWith("recent:")) return rowKey.slice("recent:".length);
  if (rowKey.startsWith("linked:")) {
    const rest = rowKey.slice("linked:".length);
    if (knownGroupKey && rest.startsWith(`${knownGroupKey}:`)) {
      return rest.slice(knownGroupKey.length + 1) || null;
    }
    const remoteMarker = rest.indexOf(":web-remote:");
    if (remoteMarker >= 0) return rest.slice(remoteMarker + 1);
    const rcMarker = rest.indexOf(":remote-control:");
    if (rcMarker >= 0) return rest.slice(rcMarker + 1);
    const lastColon = rest.lastIndexOf(":");
    if (lastColon >= 0 && lastColon + 1 < rest.length) {
      return rest.slice(lastColon + 1);
    }
  }
  return null;
}

export function extractWorkspaceKeyFromRowKey(rowKey: string | null): string | null {
  if (!rowKey || !rowKey.startsWith("workspace:")) return null;
  return rowKey.slice("workspace:".length);
}

/**
 * Locate the enclosing project group container (`[data-sidebar-group]` / `*groupSection`)
 * for a sidebar workspace row. CodexHost wraps `[data-row-key^="workspace:"]` inside a
 * Radix ContextMenu trigger `<span>`, so `projectRow.parentElement` is NOT the section.
 */
export function findProjectSection(projectRow: HTMLElement): HTMLElement | null {
  const byData = projectRow.closest<HTMLElement>("[data-sidebar-group]");
  if (byData) return byData;
  const byClass = projectRow.closest<HTMLElement>('[class*="groupSection"]');
  if (byClass) return byClass;
  let cur = projectRow.parentElement;
  let best: HTMLElement | null = cur;
  for (let i = 0; i < 3 && cur; i += 1) {
    if (cur.getAttribute("role") === "group") break;
    if (cur.querySelectorAll('[data-row-key^="workspace:"]').length > 1) break;
    best = cur;
    if (cur.querySelector(':scope > [role="group"]')) return cur;
    cur = cur.parentElement;
  }
  return best;
}

/**
 * Locate the direct session-list container inside a project group section.
 * Carefully skips any nested child-workspaces `<div role="group">` that holds
 * descendant `[data-row-key^="workspace:"]` rows!
 */
export function findProjectGroupSessions(section: HTMLElement | null): HTMLElement | null {
  if (!section) return null;
  const explicit = section.querySelector<HTMLElement>(':scope > [role="group"][class*="groupSessions"]');
  if (explicit) return explicit;
  for (const child of Array.from(section.children) as HTMLElement[]) {
    if (child.getAttribute("role") !== "group") continue;
    if (child.classList.contains("remu-pack-children")) continue;
    if (child.querySelector('[data-row-key^="workspace:"]')) continue;
    return child;
  }
  return null;
}

function readSelectedHostTabName(sidebar: HTMLElement): string | undefined {
  const activeTab = sidebar.querySelector<HTMLElement>('[role="tablist"] [role="tab"][aria-selected="true"]');
  if (!activeTab) return undefined;
  const orig =
    activeTab.dataset.remuHostOrigName?.trim() ||
    activeTab.querySelector<HTMLElement>('[class*="tabLabel"]')?.textContent?.trim() ||
    activeTab.textContent?.trim() ||
    "";
  if (!orig) return undefined;
  const lower = orig.toLowerCase();
  if (lower === "all" || orig === "全部" || lower === "local" || orig === "本地") {
    return undefined;
  }
  return orig;
}

const MANUAL_ARCHIVE_GRACE_MS = 2500;

export function archivedRow(row?: HTMLElement): boolean {
  if (!row) return false;
  return row.matches('.archived, [class*="_archived_"], [data-archived="true"]') ||
    /已归档|\barchived\b/i.test(row.getAttribute("aria-description") ?? "");
}

export class SidebarIndex {
  readonly projects = new Map<string, IndexedProject>();
  readonly sessions = new Map<string, IndexedSession>();
  tree: ThreadTreeData = { parents: {}, handoffs: {}, nodes: {} };
  private rawTree: ThreadTreeData = { parents: {}, handoffs: {}, nodes: {} };
  private readonly domParents = new Map<string, string>();
  private readonly manualArchivedAt = new Map<string, number>();
  private readonly lastLiveProjectSessions = new Map<string, Set<string>>();
  private lastHostTabKey = "";
  private cache: PersistedMetaCache = { projects: {}, sessions: {} };
  private saveTimer: number | null = null;

  constructor() {
    this.loadCache();
  }

  private loadCache(): void {
    try {
      const raw = window.localStorage.getItem(META_CACHE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedMetaCache>;
      if (parsed && typeof parsed === "object") {
        if (parsed.projects && typeof parsed.projects === "object") {
          this.cache.projects = parsed.projects;
        }
        if (parsed.sessions && typeof parsed.sessions === "object") {
          this.cache.sessions = parsed.sessions;
        }
      }
    } catch {
      // Ignore corrupt cache.
    }
  }

  private scheduleSaveCache(): void {
    if (this.saveTimer !== null) return;
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      try {
        // Keep cache bounded so localStorage stays lightweight.
        const sessionEntries = Object.entries(this.cache.sessions).slice(-400);
        const projectEntries = Object.entries(this.cache.projects).slice(-120);
        const payload: PersistedMetaCache = {
          projects: Object.fromEntries(projectEntries),
          sessions: Object.fromEntries(sessionEntries),
        };
        window.localStorage.setItem(META_CACHE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore quota errors.
      }
    }, 600);
  }

  isArchived(sessionId: string | undefined | null): boolean {
    if (!sessionId) return false;
    const node = this.rawTree.nodes[sessionId];
    if (node?.archived === true) return true;
    if (node?.archived === false) return false;
    return this.manualArchivedAt.has(sessionId);
  }

  // A pending archive can precede the next tree update. Keep this extra check
  // local to navigation suggestions, which must never prune pins or task packs.
  isPendingArchive(sessionId: string): boolean {
    return this.manualArchivedAt.has(sessionId);
  }

  /**
   * Immediately mark a session as archived (e.g. after clicking native Archive, observing an
   * expanded-project disappearance, or catching CodexHost's archived-thread error toast).
   * Evicts the session from live maps and localStorage cache so it never resurfaces in tabs/packs.
   */
  markArchived(sessionId: string): boolean {
    if (!sessionId) return false;
    const wasArchived = this.isArchived(sessionId);
    this.manualArchivedAt.set(sessionId, Date.now());
    this.sessions.delete(sessionId);
    let cacheDirty = false;
    if (Object.hasOwn(this.cache.sessions, sessionId)) {
      delete this.cache.sessions[sessionId];
      cacheDirty = true;
    }
    for (const proj of this.projects.values()) {
      if (proj.sessionIds.includes(sessionId)) {
        proj.sessionIds = proj.sessionIds.filter((id) => id !== sessionId);
      }
    }
    for (const liveSet of this.lastLiveProjectSessions.values()) {
      liveSet.delete(sessionId);
    }
    if (cacheDirty) this.scheduleSaveCache();
    return !wasArchived;
  }

  updateTree(snapshot: ThreadTreeData | null | undefined): void {
    if (!snapshot) return;
    const previous = this.rawTree;
    this.rawTree = {
      parents: snapshot.parents && typeof snapshot.parents === "object" ? snapshot.parents : {},
      handoffs: snapshot.handoffs && typeof snapshot.handoffs === "object" ? snapshot.handoffs : {},
      nodes: snapshot.nodes && typeof snapshot.nodes === "object" ? snapshot.nodes : {},
    };
    let cacheDirty = false;
    for (const [sid, node] of Object.entries(this.rawTree.nodes)) {
      if (node.archived === true) {
        if (Object.hasOwn(this.cache.sessions, sid)) {
          delete this.cache.sessions[sid];
          cacheDirty = true;
        }
      } else if (node.archived === false && previous.nodes[sid]?.archived === true) {
        // An actual restore, not another copy of the pre-archive snapshot.
        this.manualArchivedAt.delete(sid);
      }
    }
    if (cacheDirty) this.scheduleSaveCache();
    this.rebuildMergedTree();
  }

  private rebuildMergedTree(): void {
    const mergedParents: Record<string, string> = { ...this.rawTree.parents };
    for (const [childId, parentId] of this.domParents) {
      if (!mergedParents[childId]) mergedParents[childId] = parentId;
    }
    this.tree = {
      parents: mergedParents,
      handoffs: this.rawTree.handoffs,
      nodes: this.rawTree.nodes,
    };
  }

  scan(doc: Document, activeSession: WebActiveSessionInfo | null): void {
    const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');

    // Preserve previous known entries from cache so collapsed/filtered folders stay resolvable.
    const nextProjects = new Map<string, IndexedProject>();
    const nextSessions = new Map<string, IndexedSession>();
    const hostNameByHostId = new Map<string, string>();

    for (const [key, meta] of Object.entries(this.cache.projects)) {
      const decoded = decodeRemoteWorkspaceKey(key);
      const isRemote = Boolean(meta.isRemote || decoded);
      const isRemoteFallback = decoded ? decoded.projectId === null : Boolean(meta.isRemoteFallback);
      const hostId = meta.hostId || decoded?.hostId;
      if (hostId && meta.hostName) hostNameByHostId.set(hostId, meta.hostName);
      nextProjects.set(key, {
        key,
        cacheOnly: true,
        label: meta.label,
        hostId,
        hostName: meta.hostName,
        cwd: meta.cwd,
        isRemote,
        ...(isRemoteFallback ? { isRemoteFallback: true } : {}),
        expanded: false,
        sessionIds: [],
      });
    }

    let cacheDirty = false;

    for (const [id, meta] of Object.entries(this.cache.sessions)) {
      if (this.isArchived(id)) {
        delete this.cache.sessions[id];
        cacheDirty = true;
        continue;
      }
      const prevLive = this.sessions.get(id);
      nextSessions.set(id, {
        id,
        cacheOnly: true,
        title: meta.title,
        projectKey: meta.projectKey || UNGROUPED_PROJECT_KEY,
        harnessId: meta.harnessId,
        harnessIconUrl: meta.harnessIconUrl ?? prevLive?.harnessIconUrl,
        harnessIconSvg: prevLive?.harnessIconSvg,
        status: "",
        isRemote: Boolean(meta.isRemote || id.startsWith("web-remote:") || id.startsWith("remote-control:")),
      });
    }

    const pickBestProjectKey = (...candidates: Array<string | undefined>): string => {
      let firstFallback: string | undefined;
      for (const cand of candidates) {
        if (!cand) continue;
        if (!isUnclassifiedProjectKey(cand, nextProjects)) return cand;
        if (!firstFallback && cand !== UNGROUPED_PROJECT_KEY) firstFallback = cand;
      }
      return firstFallback ?? UNGROUPED_PROJECT_KEY;
    };

    if (sidebar) {
      const now = Date.now();
      const selectedRemoteTabName = readSelectedHostTabName(sidebar);
      const activeHostTabEl = sidebar.querySelector<HTMLElement>(
        '[role="tablist"] [role="tab"][aria-selected="true"]',
      );
      const hostTabKey =
        activeHostTabEl?.dataset.remuHostOrigName?.trim() ||
        activeHostTabEl?.textContent?.trim() ||
        "__all__";
      const hostFilterChanged = this.lastHostTabKey !== "" && this.lastHostTabKey !== hostTabKey;
      this.lastHostTabKey = hostTabKey;
      if (hostFilterChanged) {
        this.lastLiveProjectSessions.clear();
      }
      const searchInput = sidebar.querySelector<HTMLInputElement>(
        'input[type="search"], input[class*="search"], input[aria-label*="搜索"], input[aria-label*="Search"]',
      );
      const hasSearchFilter = Boolean(searchInput?.value?.trim());

      const liveSidebarSessionIds = new Set<string>();
      const expandedProjectSnapshots: Array<{
        key: string;
        currentTopIds: Set<string>;
        hasShowMore: boolean;
      }> = [];

      // 1. Scan all project (workspace) rows and their nested session groups.
      //    Process real projects BEFORE remote fallback ("未归类") buckets so real projects always win!
      const rawWorkspaceRows = Array.from(sidebar.querySelectorAll<HTMLElement>('[data-row-key^="workspace:"]'));
      const realWorkspaceRows: HTMLElement[] = [];
      const fallbackWorkspaceRows: HTMLElement[] = [];
      for (const row of rawWorkspaceRows) {
        const key = extractWorkspaceKeyFromRowKey(row.getAttribute("data-row-key"));
        if (!key) continue;
        const decoded = decodeRemoteWorkspaceKey(key);
        const isFallback =
          (decoded ? decoded.projectId === null : false) ||
          Boolean(this.cache.projects[key]?.isRemoteFallback);
        if (isFallback) fallbackWorkspaceRows.push(row);
        else realWorkspaceRows.push(row);
      }
      const workspaceRows = [...realWorkspaceRows, ...fallbackWorkspaceRows];

      for (const row of workspaceRows) {
        const key = extractWorkspaceKeyFromRowKey(row.getAttribute("data-row-key"));
        if (!key) continue;

        const decoded = decodeRemoteWorkspaceKey(key);
        const titleEl =
          row.querySelector<HTMLElement>("[class*='titleText']") ??
          row.querySelector<HTMLElement>("[class*='title']");
        const label = titleEl?.textContent?.trim() || this.cache.projects[key]?.label || key;
        const hostMetaEl = row.querySelector<HTMLElement>("[class*='remoteHostMeta']");
        const rawHostMeta =
          hostMetaEl?.dataset.remuOrigHost?.trim() ||
          (!hostMetaEl?.querySelector(".remu-host-meta-chip") ? hostMetaEl?.textContent?.trim() : "") ||
          "";
        const hostId = decoded?.hostId || this.cache.projects[key]?.hostId;
        const isRemote =
          Boolean(decoded) ||
          Boolean(rawHostMeta) ||
          row.querySelector("[class*='remoteFolderGlobe']") !== null ||
          Boolean(this.cache.projects[key]?.isRemote);
        const isRemoteFallback = decoded ? decoded.projectId === null : Boolean(this.cache.projects[key]?.isRemoteFallback);
        const hostName =
          rawHostMeta ||
          this.cache.projects[key]?.hostName ||
          (hostId ? hostNameByHostId.get(hostId) : undefined) ||
          (isRemote ? selectedRemoteTabName : undefined);
        if (hostId && hostName) hostNameByHostId.set(hostId, hostName);
        const expanded = row.getAttribute("aria-expanded") === "true";
        const domHasUnread = row.querySelector('[data-project-activity="done"]') !== null;

        const proj: IndexedProject = {
          key,
          label,
          hostId,
          hostName,
          cwd: this.cache.projects[key]?.cwd,
          isRemote,
          ...(isRemoteFallback ? { isRemoteFallback: true } : {}),
          ...(domHasUnread ? { hasUnread: true } : {}),
          expanded,
          sessionIds: [],
          rowEl: row,
        };
        nextProjects.set(key, proj);

        const prevCache = this.cache.projects[key];
        if (
          !prevCache ||
          prevCache.label !== label ||
          prevCache.hostName !== hostName ||
          prevCache.hostId !== hostId ||
          Boolean(prevCache.isRemote) !== isRemote ||
          Boolean(prevCache.isRemoteFallback) !== isRemoteFallback
        ) {
          this.cache.projects[key] = {
            label,
            hostId,
            hostName,
            cwd: proj.cwd,
            isRemote,
            ...(isRemoteFallback ? { isRemoteFallback: true } : {}),
          };
          cacheDirty = true;
        }

        // Find sibling `[role="group"]` containing sessions owned directly by this workspace.
        const section = findProjectSection(row);
        const groupSessions = findProjectGroupSessions(section);
        if (groupSessions) {
          const currentTopIds = new Set<string>();
          const childRows = groupSessions.querySelectorAll<HTMLElement>(
            ':is([data-row-key^="session:"], [data-row-key^="linked:"])',
          );
          for (const sRow of childRows) {
            if (sRow.closest(".remu-pack-list")) continue;
            const owningSection = sRow.closest<HTMLElement>("[data-sidebar-group]");
            if (owningSection && section && owningSection !== section) continue;
            const sid = extractSessionIdFromRowKey(sRow.getAttribute("data-row-key"), key);
            if (!sid) continue;
            // Respect explicit archive mark during React unmount grace window or authoritative tree.
            const manualAt = this.manualArchivedAt.get(sid);
            if (this.rawTree.nodes[sid]?.archived === true) continue;
            if (manualAt !== undefined) {
              if (now - manualAt < MANUAL_ARCHIVE_GRACE_MS) continue;
              // Session genuinely reappeared in sidebar (e.g. unarchived) -> clear manual archive!
              this.manualArchivedAt.delete(sid);
            }
            liveSidebarSessionIds.add(sid);
            if (!sRow.closest('[data-thread-branch] > [role="group"]')) {
              currentTopIds.add(sid);
            }
            const existing = nextSessions.get(sid);
            // Never let a remote fallback ("未归类") bucket hijack or duplicate a session already in a real project!
            if (
              isRemoteFallback &&
              existing &&
              !isUnclassifiedProjectKey(existing.projectKey, nextProjects)
            ) {
              continue;
            }
            if (!proj.sessionIds.includes(sid)) proj.sessionIds.push(sid);
            const parsed = this.parseSessionRow(sRow, sid, key, existing);
            nextSessions.set(sid, parsed);
            if (this.syncSessionCache(parsed)) cacheDirty = true;
          }

          if (expanded && !isRemoteFallback) {
            const hasShowMore = Array.from(groupSessions.querySelectorAll<HTMLButtonElement>("button")).some(
              (b) => {
                if (b.closest(".remu-pack-list")) return false;
                const txt = (b.textContent ?? "").trim();
                return /^(?:显示更多|展开更多|加载更多|show\s+more|more|load\s+more)/i.test(txt);
              },
            );
            expandedProjectSnapshots.push({ key, currentTopIds, hasShowMore });
          }
        }
      }

      // Backfill `hostName` across remote workspaces that share a `hostId` (e.g. cached while host tab was filtered).
      for (const proj of nextProjects.values()) {
        if (proj.hostId && !proj.hostName) {
          const inferred = hostNameByHostId.get(proj.hostId);
          if (inferred) {
            proj.hostName = inferred;
            if (this.cache.projects[proj.key]) {
              this.cache.projects[proj.key].hostName = inferred;
              cacheDirty = true;
            }
          }
        }
      }

      // 2. Scan all remaining session & recent rows (e.g. Pinned, Recent, Ungrouped).
      //    NEVER downgrade an already-classified session to UNGROUPED_PROJECT_KEY or a remote fallback bucket!
      const allSessionRows = sidebar.querySelectorAll<HTMLElement>(
        ':is([data-row-key^="session:"], [data-row-key^="recent:"], [data-row-key^="linked:"])',
      );
      for (const sRow of allSessionRows) {
        if (sRow.closest(".remu-pack-list")) continue;
        const owningSection = sRow.closest<HTMLElement>("[data-sidebar-group]");
        const owningGroupKey = owningSection?.getAttribute("data-sidebar-group") || "";
        const sid = extractSessionIdFromRowKey(sRow.getAttribute("data-row-key"), owningGroupKey || undefined);
        if (!sid) continue;
        const manualAt = this.manualArchivedAt.get(sid);
        if (this.rawTree.nodes[sid]?.archived === true) continue;
        if (manualAt !== undefined) {
          if (now - manualAt < MANUAL_ARCHIVE_GRACE_MS) continue;
          this.manualArchivedAt.delete(sid);
        }
        liveSidebarSessionIds.add(sid);
        const existing = nextSessions.get(sid);
        const cachedKey = this.cache.sessions[sid]?.projectKey;
        const validOwningKey =
          owningGroupKey && nextProjects.has(owningGroupKey) ? owningGroupKey : undefined;
        const inferredProject = pickBestProjectKey(existing?.projectKey, validOwningKey, cachedKey);
        const parsed = this.parseSessionRow(sRow, sid, inferredProject, existing);
        nextSessions.set(sid, parsed);
        if (this.syncSessionCache(parsed)) cacheDirty = true;
      }

      // 2a. Detect sessions archived/deleted from an expanded, unfiltered project (vital for remote
      //     threads that do not emit local `threadTree` updates).
      if (!hostFilterChanged && !hasSearchFilter) {
        for (const snap of expandedProjectSnapshots) {
          const prevLive = this.lastLiveProjectSessions.get(snap.key);
          if (prevLive && prevLive.size > 0) {
            const vanished: string[] = [];
            for (const oldSid of prevLive) {
              if (!snap.currentTopIds.has(oldSid) && !liveSidebarSessionIds.has(oldSid)) {
                vanished.push(oldSid);
              }
            }
            const addedCount = [...snap.currentTopIds].filter((id) => !prevLive.has(id)).length;
            // Safe archiving inference:
            // - Without "Show more", every vanished top-level session was archived/deleted.
            // - With "Show more", only infer when a single session vanished without a new top session pushing it off.
            const safeToPrune =
              vanished.length > 0 &&
              (!snap.hasShowMore || (vanished.length === 1 && addedCount === 0));
            if (safeToPrune) {
              for (const vid of vanished) {
                if (activeSession?.id === vid && this.rawTree.nodes[vid]?.archived !== true) {
                  continue;
                }
                this.manualArchivedAt.set(vid, now);
                nextSessions.delete(vid);
                if (Object.hasOwn(this.cache.sessions, vid)) {
                  delete this.cache.sessions[vid];
                  cacheDirty = true;
                }
              }
            }
          }
          this.lastLiveProjectSessions.set(snap.key, snap.currentTopIds);
        }
      }

      // 2b. Capture parent -> child edges from native `[data-thread-branch] > [role="group"]`
      //     (crucial for remote sessions whose sub-threads are absent from `threadTree` RPC).
      let domEdgesChanged = false;
      const branches = sidebar.querySelectorAll<HTMLElement>("[data-thread-branch]");
      for (const branch of branches) {
        const parentId = branch.getAttribute("data-thread-branch");
        if (!parentId) continue;
        const childGroup = Array.from(branch.querySelectorAll<HTMLElement>('[role="group"]')).find(
          (g) => g.closest("[data-thread-branch]") === branch,
        );
        if (!childGroup) continue;
        for (const childRow of childGroup.querySelectorAll<HTMLElement>(
          ':is([data-row-key^="session:"], [data-row-key^="linked:"])',
        )) {
          const owningBranch = childRow.closest<HTMLElement>("[data-thread-branch]");
          const childId = extractSessionIdFromRowKey(childRow.getAttribute("data-row-key"));
          if (!childId || childId === parentId) continue;
          const immediateParent =
            owningBranch && owningBranch !== branch
              ? owningBranch.getAttribute("data-thread-branch") || parentId
              : parentId;
          if (childId === immediateParent) {
            if (this.domParents.get(childId) !== parentId) {
              this.domParents.set(childId, parentId);
              domEdgesChanged = true;
            }
          } else if (this.domParents.get(childId) !== immediateParent) {
            this.domParents.set(childId, immediateParent);
            domEdgesChanged = true;
          }
        }
      }
      if (domEdgesChanged) this.rebuildMergedTree();
    }

    const resolveParentChainProjectKey = (sid: string): string | undefined => {
      let cursor: string | undefined = this.tree.parents[sid];
      const seen = new Set<string>([sid]);
      while (cursor && !seen.has(cursor)) {
        seen.add(cursor);
        const parentSession = nextSessions.get(cursor);
        if (parentSession && !isUnclassifiedProjectKey(parentSession.projectKey, nextProjects)) {
          return parentSession.projectKey;
        }
        const cachedParent = this.cache.sessions[cursor]?.projectKey;
        if (cachedParent && !isUnclassifiedProjectKey(cachedParent, nextProjects)) {
          return cachedParent;
        }
        cursor = this.tree.parents[cursor];
      }
      return undefined;
    };

    // 3. Merge ThreadTree metadata for sessions not currently rendered in sidebar,
    //    AND upgrade any existing UNGROUPED / fallback session via its parent chain.
    for (const [sid, node] of Object.entries(this.tree.nodes)) {
      if (node.archived || this.isArchived(sid)) {
        nextSessions.delete(sid);
        continue;
      }
      const existing = nextSessions.get(sid);
      const status: SessionLiveStatus =
        node.status === "waiting" ? "waiting" : node.status === "running" ? "running" : "";
      if (existing) {
        if (node.archived === false) existing.cacheOnly = false;
        if (!existing.title && node.title) existing.title = node.title;
        if (!existing.harnessId && node.harnessId) existing.harnessId = node.harnessId;
        if (isUnclassifiedProjectKey(existing.projectKey, nextProjects)) {
          const inherited = resolveParentChainProjectKey(sid);
          if (inherited) {
            existing.projectKey = inherited;
            if (this.syncSessionCache(existing)) cacheDirty = true;
          }
        }
        existing.status = mergeStatus(existing.status, status);
        if (node.updatedAtMs) existing.updatedAtMs = node.updatedAtMs;
      } else {
        const cachedKey = this.cache.sessions[sid]?.projectKey;
        const projectKey = pickBestProjectKey(cachedKey, resolveParentChainProjectKey(sid));
        const prevLive = this.sessions.get(sid);
        nextSessions.set(sid, {
          id: sid,
          title: node.title || "",
          projectKey,
          harnessId: node.harnessId,
          harnessIconUrl: prevLive?.harnessIconUrl,
          harnessIconSvg: prevLive?.harnessIconSvg,
          status,
          isRemote: sid.startsWith("web-remote:") || sid.startsWith("remote-control:"),
          updatedAtMs: node.updatedAtMs,
        });
      }
    }

    // 3b. Also propagate real projectKey across DOM-discovered parent chains for unclassified sessions.
    for (const session of nextSessions.values()) {
      if (isUnclassifiedProjectKey(session.projectKey, nextProjects)) {
        const inherited = resolveParentChainProjectKey(session.id);
        if (inherited) {
          session.projectKey = inherited;
          if (this.syncSessionCache(session)) cacheDirty = true;
        }
      }
    }

    // 4. Enrich from active session API snapshot (authoritative workspaceId & cwd!).
    if (activeSession && activeSession.id && !this.isArchived(activeSession.id)) {
      const existing = nextSessions.get(activeSession.id);
      let projectKey = existing?.projectKey || UNGROUPED_PROJECT_KEY;

      if (activeSession.workspaceId) {
        let resolvedWs = activeSession.workspaceId;
        if (!nextProjects.has(resolvedWs)) {
          const matched = [...nextProjects.values()].find(
            (p) => p.key === resolvedWs || p.key.endsWith(`:${resolvedWs}`),
          );
          if (matched) resolvedWs = matched.key;
        }
        // Authoritative real workspace always wins; a fallback workspace never downgrades a real project.
        if (!isUnclassifiedProjectKey(resolvedWs, nextProjects)) {
          projectKey = resolvedWs;
        } else if (isUnclassifiedProjectKey(projectKey, nextProjects)) {
          projectKey = resolvedWs;
        }
      }

      // If still unclassified (e.g. peer still syncing or remote fallback bucket),
      // try matching normalized `cwd` against known non-fallback projects on the same host.
      if (isUnclassifiedProjectKey(projectKey, nextProjects) && activeSession.cwd) {
        const targetCwd = normalizeComparePath(activeSession.cwd);
        const sessionHostId = decodeRemoteSessionId(activeSession.id)?.hostId;
        let bestMatch: IndexedProject | undefined;
        let bestLen = -1;
        for (const p of nextProjects.values()) {
          if (p.isRemoteFallback || !p.cwd) continue;
          if (p.isRemote !== activeSession.isRemote) continue;
          if (sessionHostId && p.hostId && p.hostId !== sessionHostId) continue;
          const root = normalizeComparePath(p.cwd);
          if (root && (targetCwd === root || targetCwd.startsWith(`${root}/`))) {
            if (root.length > bestLen) {
              bestLen = root.length;
              bestMatch = p;
            }
          }
        }
        if (bestMatch) {
          projectKey = bestMatch.key;
        }
      }

      if (isUnclassifiedProjectKey(projectKey, nextProjects)) {
        const inherited = resolveParentChainProjectKey(activeSession.id);
        if (inherited) projectKey = inherited;
      }

      if (projectKey !== UNGROUPED_PROJECT_KEY) {
        let proj = nextProjects.get(projectKey);
        const decoded = decodeRemoteWorkspaceKey(projectKey);
        const isRemoteProj = Boolean(decoded || activeSession.isRemote);
        const isRemoteFallback = decoded ? decoded.projectId === null : false;
        const hostId = decoded?.hostId || proj?.hostId;
        const inferredHostName =
          proj?.hostName ||
          (hostId ? hostNameByHostId.get(hostId) : undefined) ||
          (hostId ? formatRemoteHostFallbackName(hostId) : undefined);

        if (!proj) {
          const fallbackLabel = isRemoteFallback
            ? inferredHostName || formatRemoteHostFallbackName(hostId || projectKey)
            : activeSession.cwd?.split(/[\\/]/u).filter(Boolean).at(-1) ||
              (decoded?.projectId ? decoded.projectId : projectKey);
          proj = {
            key: projectKey,
            label: fallbackLabel,
            hostId,
            hostName: inferredHostName,
            cwd: !isRemoteFallback ? activeSession.cwd ?? undefined : undefined,
            isRemote: isRemoteProj,
            ...(isRemoteFallback ? { isRemoteFallback: true } : {}),
            expanded: true,
            sessionIds: [],
          };
          nextProjects.set(projectKey, proj);
        } else {
          if (activeSession.cwd && !proj.cwd && !proj.isRemoteFallback) {
            proj.cwd = activeSession.cwd;
          }
          if (hostId && !proj.hostId) proj.hostId = hostId;
          if (inferredHostName && !proj.hostName) proj.hostName = inferredHostName;
        }

        if (activeSession.workspaceId === projectKey) proj.cacheOnly = false;
        const prevProjCache = this.cache.projects[projectKey];
        if (
          !prevProjCache ||
          (proj.cwd && prevProjCache.cwd !== proj.cwd) ||
          (proj.hostName && prevProjCache.hostName !== proj.hostName)
        ) {
          this.cache.projects[projectKey] = {
            label: proj.label,
            hostId: proj.hostId,
            hostName: proj.hostName,
            cwd: proj.cwd,
            isRemote: proj.isRemote,
            ...(proj.isRemoteFallback ? { isRemoteFallback: true } : {}),
          };
          cacheDirty = true;
        }
        if (!proj.sessionIds.includes(activeSession.id)) {
          proj.sessionIds.unshift(activeSession.id);
        }
      }

      const merged: IndexedSession = {
        id: activeSession.id,
        title: activeSession.title || existing?.title || "",
        projectKey,
        harnessId: existing?.harnessId,
        harnessIconUrl: existing?.harnessIconUrl,
        harnessIconSvg: existing?.harnessIconSvg,
        status: activeSession.running ? mergeStatus(existing?.status ?? "", "running") : existing?.status ?? "",
        isRemote: activeSession.isRemote,
        isBlank: activeSession.isBlank,
        awaitingSubthreads: existing?.awaitingSubthreads,
        hasUnreadSubthreads: existing?.hasUnreadSubthreads,
        updatedAtMs: existing?.updatedAtMs,
        rowEl: existing?.rowEl,
      };
      nextSessions.set(activeSession.id, merged);
      if (!activeSession.isBlank && this.syncSessionCache(merged)) cacheDirty = true;

      // Also upgrade any descendants of the active session that were still unclassified.
      if (!isUnclassifiedProjectKey(projectKey, nextProjects)) {
        for (const [childId, parentId] of Object.entries(this.tree.parents)) {
          if (parentId !== activeSession.id) continue;
          const child = nextSessions.get(childId);
          if (child && isUnclassifiedProjectKey(child.projectKey, nextProjects)) {
            child.projectKey = projectKey;
            if (this.syncSessionCache(child)) cacheDirty = true;
          }
        }
      }
    }

    // Ensure every non-archived session is linked back to its resolved project's sessionIds list,
    // and strictly deduplicate classified sessions out of all unclassified / fallback ("未归类") buckets!
    const classifiedSessionIds = new Set<string>();
    for (const [sid, session] of [...nextSessions.entries()]) {
      if (this.isArchived(sid)) {
        nextSessions.delete(sid);
        continue;
      }
      if (!isUnclassifiedProjectKey(session.projectKey, nextProjects)) {
        classifiedSessionIds.add(session.id);
      }
      if (session.projectKey && session.projectKey !== UNGROUPED_PROJECT_KEY) {
        const proj = nextProjects.get(session.projectKey);
        if (proj && !proj.sessionIds.includes(session.id)) {
          proj.sessionIds.push(session.id);
        }
      }
    }
    for (const proj of nextProjects.values()) {
      proj.sessionIds = proj.sessionIds.filter((sid) => !this.isArchived(sid));
      if (isUnclassifiedProjectKey(proj.key, nextProjects)) {
        proj.sessionIds = proj.sessionIds.filter((sid) => !classifiedSessionIds.has(sid));
      }
    }

    // Propagate "awaiting running sub-threads" & "has unread finished sub-threads" bottom-up.
    const markAncestorsAwaiting = (childId: string): void => {
      const seen = new Set<string>([childId]);
      let parentId = this.tree.parents[childId];
      while (parentId && !seen.has(parentId) && seen.size < 16) {
        seen.add(parentId);
        const parentSess = nextSessions.get(parentId);
        if (parentSess && parentSess.status !== "running") {
          parentSess.awaitingSubthreads = true;
        }
        parentId = this.tree.parents[parentId];
      }
    };
    const markAncestorsUnread = (childId: string): void => {
      const seen = new Set<string>([childId]);
      let parentId = this.tree.parents[childId];
      while (parentId && !seen.has(parentId) && seen.size < 16) {
        seen.add(parentId);
        const parentSess = nextSessions.get(parentId);
        if (parentSess) {
          parentSess.hasUnreadSubthreads = true;
        }
        parentId = this.tree.parents[parentId];
      }
    };
    for (const session of nextSessions.values()) {
      if (session.status === "running" || session.awaitingSubthreads) {
        markAncestorsAwaiting(session.id);
      }
      if (session.status === "done" || session.hasUnreadSubthreads) {
        markAncestorsUnread(session.id);
      }
    }
    for (const [sid, node] of Object.entries(this.tree.nodes)) {
      if (!node.archived && node.status === "running") {
        markAncestorsAwaiting(sid);
      }
    }

    // Propagate unread completion status up to owning Projects (covers both expanded & collapsed projects).
    for (const session of nextSessions.values()) {
      if (session.status !== "done" && !session.hasUnreadSubthreads) continue;
      if (session.projectKey && session.projectKey !== UNGROUPED_PROJECT_KEY) {
        const proj = nextProjects.get(session.projectKey);
        if (proj) proj.hasUnread = true;
      }
    }

    this.projects.clear();
    for (const [k, v] of nextProjects) this.projects.set(k, v);
    this.sessions.clear();
    for (const [k, v] of nextSessions) this.sessions.set(k, v);

    if (cacheDirty) this.scheduleSaveCache();
  }

  private parseSessionRow(
    row: HTMLElement,
    id: string,
    projectKey: string,
    existing: IndexedSession | undefined,
  ): IndexedSession {
    const title =
      row.querySelector<HTMLElement>("[data-session-title]")?.textContent?.trim() ||
      existing?.title ||
      "";
    const harnessEl = row.querySelector<HTMLElement>("[data-harness-id]");
    const harnessId =
      harnessEl?.getAttribute("data-harness-id") ||
      existing?.harnessId ||
      undefined;

    let harnessIconUrl = existing?.harnessIconUrl;
    let harnessIconSvg = existing?.harnessIconSvg;
    if (harnessEl) {
      const img = harnessEl.querySelector<HTMLImageElement>("img[src]");
      const imgSrc = img?.getAttribute("src")?.trim();
      if (imgSrc) {
        harnessIconUrl = imgSrc;
      } else {
        const svg = harnessEl.querySelector<SVGElement>("svg");
        if (svg && svg.outerHTML.length <= 16_000) {
          harnessIconSvg = svg.outerHTML;
        }
      }
    }

    const rawStatus =
      row.querySelector<HTMLElement>("[data-session-status]")?.getAttribute("data-session-status") ||
      row.querySelector<HTMLElement>('[class*="timeStatus"] [data-state]')?.getAttribute("data-state") ||
      row.querySelector<HTMLElement>('[class*="trailing"] [data-state]')?.getAttribute("data-state") ||
      "";
    const hiddenTexts = Array.from(row.querySelectorAll<HTMLElement>('[class*="visuallyHidden"]'))
      .map((el) => el.textContent?.trim() ?? "")
      .filter(Boolean);
    const hasSelfRunningLabel = hiddenTexts.some((t) => /^(?:进行中|Running)$/i.test(t));
    const hasSubagentRunningLabel = hiddenTexts.some((t) =>
      /(?:子智能体运行中|subagents?\s+running)/i.test(t),
    );
    const hasFoldedUnreadSub =
      row.querySelector('[data-thread-ring="completed"], [data-thread-ring] [data-state="done"]') !== null ||
      hiddenTexts.some((t) => /\d+\s*(?:条?未读|unread)/i.test(t));
    const isSubagentOnlyOngoing =
      rawStatus === "ongoing" && hasSubagentRunningLabel && !hasSelfRunningLabel;
    const mappedStatus: SessionLiveStatus = isSubagentOnlyOngoing
      ? ""
      : (WEB_STATUS_MAP[rawStatus] ?? "");
    const status = mergeStatus(existing?.status ?? "", mappedStatus);
    const awaitingSubthreads =
      status !== "running" && (Boolean(existing?.awaitingSubthreads) || hasSubagentRunningLabel);
    const hasUnreadSubthreads = Boolean(existing?.hasUnreadSubthreads) || hasFoldedUnreadSub;
    const isRemote =
      existing?.isRemote ||
      id.startsWith("web-remote:") ||
      id.startsWith("remote-control:") ||
      isRemoteWorkspaceKey(projectKey) ||
      row.querySelector("[class*='remoteSessionGlobe']") !== null;

    return {
      id,
      title,
      projectKey,
      harnessId,
      harnessIconUrl,
      harnessIconSvg,
      status,
      ...(awaitingSubthreads ? { awaitingSubthreads: true } : {}),
      ...(hasUnreadSubthreads ? { hasUnreadSubthreads: true } : {}),
      isRemote,
      updatedAtMs: existing?.updatedAtMs,
      rowEl: row.getBoundingClientRect().width > 0 ? row : (existing?.rowEl ?? row),
    };
  }

  private syncSessionCache(session: IndexedSession): boolean {
    if (archivedRow(session.rowEl)) return false;
    const prev = this.cache.sessions[session.id];
    // Never downgrade a previously classified session back into UNGROUPED or remote fallback ("未归类") in cache.
    const nextProjectKey =
      isUnclassifiedProjectKey(session.projectKey) &&
      prev?.projectKey &&
      !isUnclassifiedProjectKey(prev.projectKey)
        ? prev.projectKey
        : session.projectKey;
    const nextIconUrl = session.harnessIconUrl ?? prev?.harnessIconUrl;
    if (
      prev &&
      prev.title === session.title &&
      prev.projectKey === nextProjectKey &&
      prev.harnessId === session.harnessId &&
      prev.harnessIconUrl === nextIconUrl &&
      Boolean(prev.isRemote) === session.isRemote
    ) {
      return false;
    }
    this.cache.sessions[session.id] = {
      title: session.title,
      projectKey: nextProjectKey,
      harnessId: session.harnessId,
      ...(nextIconUrl ? { harnessIconUrl: nextIconUrl } : {}),
      isRemote: session.isRemote,
    };
    return true;
  }

  getProjectForSession(sessionId: string): IndexedProject | undefined {
    const session = this.sessions.get(sessionId);
    if (!session || session.projectKey === UNGROUPED_PROJECT_KEY) return undefined;
    return this.projects.get(session.projectKey);
  }

  dispose(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }
}
