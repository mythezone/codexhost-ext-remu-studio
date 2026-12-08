/**
 * Reactive sidebar DOM + ThreadTree indexer with persistent Project <-> Session mapping cache.
 * Never mutates React-owned DOM; read-only inspection plus localStorage fallback for collapsed folders.
 */

export type SessionLiveStatus = "running" | "waiting" | "done" | "";

export interface IndexedProject {
  key: string;
  label: string;
  hostName?: string;
  cwd?: string;
  isRemote: boolean;
  expanded: boolean;
  sessionIds: string[];
  rowEl?: HTMLElement;
}

export interface IndexedSession {
  id: string;
  title: string;
  projectKey: string;
  harnessId?: string;
  status: SessionLiveStatus;
  /** True when the session itself is not actively running, but one or more delegated sub-threads are running. */
  awaitingSubthreads?: boolean;
  isRemote: boolean;
  isBlank?: boolean;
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

export const UNGROUPED_PROJECT_KEY = "__ungrouped__";
const META_CACHE_KEY = "remu-studio:meta-cache:v1";

interface PersistedMetaCache {
  projects: Record<string, { label: string; hostName?: string; cwd?: string; isRemote?: boolean }>;
  sessions: Record<string, { title: string; projectKey: string; harnessId?: string; isRemote?: boolean }>;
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

export function extractSessionIdFromRowKey(rowKey: string | null): string | null {
  if (!rowKey) return null;
  if (rowKey.startsWith("session:")) return rowKey.slice("session:".length);
  if (rowKey.startsWith("recent:")) return rowKey.slice("recent:".length);
  return null;
}

export function extractWorkspaceKeyFromRowKey(rowKey: string | null): string | null {
  if (!rowKey || !rowKey.startsWith("workspace:")) return null;
  return rowKey.slice("workspace:".length);
}

/**
 * Locate the enclosing project group container (`*groupSection`) for a sidebar workspace row.
 * CodexHost wraps `[data-row-key^="workspace:"]` inside a Radix ContextMenu trigger `<span>`,
 * so `projectRow.parentElement` is NOT the section holding `[role="group"]` sessions.
 */
export function findProjectSection(projectRow: HTMLElement): HTMLElement | null {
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

export function findProjectGroupSessions(section: HTMLElement | null): HTMLElement | null {
  if (!section) return null;
  return (
    section.querySelector<HTMLElement>(':scope > [role="group"][class*="groupSessions"]') ??
    section.querySelector<HTMLElement>(':scope > [role="group"]:not(.remu-pack-children)')
  );
}

export class SidebarIndex {
  readonly projects = new Map<string, IndexedProject>();
  readonly sessions = new Map<string, IndexedSession>();
  tree: ThreadTreeData = { parents: {}, handoffs: {}, nodes: {} };
  private rawTree: ThreadTreeData = { parents: {}, handoffs: {}, nodes: {} };
  private readonly domParents = new Map<string, string>();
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

  updateTree(snapshot: ThreadTreeData | null | undefined): void {
    if (!snapshot) return;
    this.rawTree = {
      parents: snapshot.parents && typeof snapshot.parents === "object" ? snapshot.parents : {},
      handoffs: snapshot.handoffs && typeof snapshot.handoffs === "object" ? snapshot.handoffs : {},
      nodes: snapshot.nodes && typeof snapshot.nodes === "object" ? snapshot.nodes : {},
    };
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

    // Preserve previous known entries from cache so collapsed folders stay resolvable.
    const nextProjects = new Map<string, IndexedProject>();
    const nextSessions = new Map<string, IndexedSession>();

    for (const [key, meta] of Object.entries(this.cache.projects)) {
      nextProjects.set(key, {
        key,
        label: meta.label,
        hostName: meta.hostName,
        cwd: meta.cwd,
        isRemote: Boolean(meta.isRemote),
        expanded: false,
        sessionIds: [],
      });
    }

    for (const [id, meta] of Object.entries(this.cache.sessions)) {
      nextSessions.set(id, {
        id,
        title: meta.title,
        projectKey: meta.projectKey || UNGROUPED_PROJECT_KEY,
        harnessId: meta.harnessId,
        status: "",
        isRemote: Boolean(meta.isRemote),
      });
    }

    let cacheDirty = false;

    if (sidebar) {
      // 1. Scan all project (workspace) rows and their nested session groups.
      const workspaceRows = sidebar.querySelectorAll<HTMLElement>('[data-row-key^="workspace:"]');
      for (const row of workspaceRows) {
        const key = extractWorkspaceKeyFromRowKey(row.getAttribute("data-row-key"));
        if (!key) continue;

        const titleEl =
          row.querySelector<HTMLElement>("[class*='titleText']") ??
          row.querySelector<HTMLElement>("[class*='title']");
        const label = titleEl?.textContent?.trim() || this.cache.projects[key]?.label || key;
        const hostMetaEl = row.querySelector<HTMLElement>("[class*='remoteHostMeta']");
        const hostName = hostMetaEl?.textContent?.trim() || this.cache.projects[key]?.hostName;
        const isRemote = Boolean(hostName) || row.querySelector("[class*='remoteFolderGlobe']") !== null;
        const expanded = row.getAttribute("aria-expanded") === "true";

        const proj: IndexedProject = {
          key,
          label,
          hostName,
          cwd: this.cache.projects[key]?.cwd,
          isRemote,
          expanded,
          sessionIds: [],
          rowEl: row,
        };
        nextProjects.set(key, proj);

        const prevCache = this.cache.projects[key];
        if (!prevCache || prevCache.label !== label || prevCache.hostName !== hostName) {
          this.cache.projects[key] = { label, hostName, cwd: proj.cwd, isRemote };
          cacheDirty = true;
        }

        // Find sibling `[role="group"]` containing sessions owned by this workspace.
        const section = findProjectSection(row);
        const groupSessions = findProjectGroupSessions(section);
        if (groupSessions) {
          const childRows = groupSessions.querySelectorAll<HTMLElement>('[data-row-key^="session:"]');
          for (const sRow of childRows) {
            if (sRow.closest(".remu-pack-list")) continue;
            const sid = extractSessionIdFromRowKey(sRow.getAttribute("data-row-key"));
            if (!sid) continue;
            if (!proj.sessionIds.includes(sid)) proj.sessionIds.push(sid);
            const parsed = this.parseSessionRow(sRow, sid, key, nextSessions.get(sid));
            nextSessions.set(sid, parsed);
            if (this.syncSessionCache(parsed)) cacheDirty = true;
          }
        }
      }

      // 2. Scan all remaining session & recent rows (e.g. Pinned, Recent, Ungrouped).
      const allSessionRows = sidebar.querySelectorAll<HTMLElement>(
        ':is([data-row-key^="session:"], [data-row-key^="recent:"])',
      );
      for (const sRow of allSessionRows) {
        const sid = extractSessionIdFromRowKey(sRow.getAttribute("data-row-key"));
        if (!sid) continue;
        const existing = nextSessions.get(sid);
        const inferredProject = existing?.projectKey || this.cache.sessions[sid]?.projectKey || UNGROUPED_PROJECT_KEY;
        const parsed = this.parseSessionRow(sRow, sid, inferredProject, existing);
        nextSessions.set(sid, parsed);
        if (this.syncSessionCache(parsed)) cacheDirty = true;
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
        for (const childRow of childGroup.querySelectorAll<HTMLElement>('[data-row-key^="session:"]')) {
          const owningBranch = childRow.closest<HTMLElement>("[data-thread-branch]");
          const childId = extractSessionIdFromRowKey(childRow.getAttribute("data-row-key"));
          if (!childId || childId === parentId) continue;
          // If childRow sits inside a nested sub-branch, link to that immediate branch; otherwise to `parentId`.
          const immediateParent =
            owningBranch && owningBranch !== branch
              ? owningBranch.getAttribute("data-thread-branch") || parentId
              : parentId;
          if (childId === immediateParent) {
            // This row IS the header of a nested sub-branch; its parent is the outer branch.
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

    // 3. Merge ThreadTree metadata for sessions not currently rendered in sidebar.
    for (const [sid, node] of Object.entries(this.tree.nodes)) {
      if (node.archived) continue;
      const existing = nextSessions.get(sid);
      const status: SessionLiveStatus =
        node.status === "waiting" ? "waiting" : node.status === "running" ? "running" : "";
      if (existing) {
        if (!existing.title && node.title) existing.title = node.title;
        if (!existing.harnessId && node.harnessId) existing.harnessId = node.harnessId;
        existing.status = mergeStatus(existing.status, status);
        if (node.updatedAtMs) existing.updatedAtMs = node.updatedAtMs;
      } else {
        // Inherit projectKey from parent chain if known.
        let projectKey = this.cache.sessions[sid]?.projectKey || UNGROUPED_PROJECT_KEY;
        let cursor: string | undefined = this.tree.parents[sid];
        const seen = new Set<string>();
        while (cursor && !seen.has(cursor)) {
          seen.add(cursor);
          const parentSession = nextSessions.get(cursor);
          if (parentSession && parentSession.projectKey !== UNGROUPED_PROJECT_KEY) {
            projectKey = parentSession.projectKey;
            break;
          }
          cursor = this.tree.parents[cursor];
        }
        nextSessions.set(sid, {
          id: sid,
          title: node.title || "",
          projectKey,
          harnessId: node.harnessId,
          status,
          isRemote: sid.startsWith("web-remote:") || sid.startsWith("remote-control:"),
          updatedAtMs: node.updatedAtMs,
        });
      }
    }

    // 4. Enrich from active session API snapshot (authoritative workspaceId & cwd!).
    if (activeSession && activeSession.id) {
      const existing = nextSessions.get(activeSession.id);
      let projectKey = existing?.projectKey ?? UNGROUPED_PROJECT_KEY;
      if (activeSession.workspaceId) {
        // Match exact workspace key or suffix (local keys may be workspaceId or prefixed).
        if (nextProjects.has(activeSession.workspaceId)) {
          projectKey = activeSession.workspaceId;
        } else {
          const matched = [...nextProjects.values()].find(
            (p) => p.key === activeSession.workspaceId || p.key.endsWith(`:${activeSession.workspaceId}`),
          );
          projectKey = matched ? matched.key : activeSession.workspaceId;
        }
      }
      if (projectKey !== UNGROUPED_PROJECT_KEY) {
        let proj = nextProjects.get(projectKey);
        if (!proj) {
          const fallbackLabel =
            activeSession.cwd?.split(/[\\/]/u).filter(Boolean).at(-1) || projectKey;
          proj = {
            key: projectKey,
            label: fallbackLabel,
            cwd: activeSession.cwd ?? undefined,
            isRemote: activeSession.isRemote,
            expanded: true,
            sessionIds: [],
          };
          nextProjects.set(projectKey, proj);
        } else if (activeSession.cwd && !proj.cwd) {
          proj.cwd = activeSession.cwd;
        }
        const prevProjCache = this.cache.projects[projectKey];
        if (!prevProjCache || (activeSession.cwd && prevProjCache.cwd !== activeSession.cwd)) {
          this.cache.projects[projectKey] = {
            label: proj.label,
            hostName: proj.hostName,
            cwd: proj.cwd,
            isRemote: proj.isRemote,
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
        status: activeSession.running ? mergeStatus(existing?.status ?? "", "running") : existing?.status ?? "",
        isRemote: activeSession.isRemote,
        isBlank: activeSession.isBlank,
        updatedAtMs: existing?.updatedAtMs,
        rowEl: existing?.rowEl,
      };
      nextSessions.set(activeSession.id, merged);
      if (!activeSession.isBlank && this.syncSessionCache(merged)) cacheDirty = true;
    }

    // Ensure every session is linked back to its project's sessionIds list.
    for (const session of nextSessions.values()) {
      if (session.projectKey && session.projectKey !== UNGROUPED_PROJECT_KEY) {
        const proj = nextProjects.get(session.projectKey);
        if (proj && !proj.sessionIds.includes(session.id)) {
          proj.sessionIds.push(session.id);
        }
      }
    }

    // Propagate "awaiting running sub-threads" bottom-up from any running descendant to idle ancestors.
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
    for (const session of nextSessions.values()) {
      if (session.status === "running" || session.awaitingSubthreads) {
        markAncestorsAwaiting(session.id);
      }
    }
    for (const [sid, node] of Object.entries(this.tree.nodes)) {
      if (!node.archived && node.status === "running") {
        markAncestorsAwaiting(sid);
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
    const harnessId =
      row.querySelector<HTMLElement>("[data-harness-id]")?.getAttribute("data-harness-id") ||
      existing?.harnessId ||
      undefined;
    const rawStatus =
      row.querySelector<HTMLElement>('[class*="timeStatus"] [data-state]')?.getAttribute("data-state") ||
      row.querySelector<HTMLElement>('[class*="trailing"] [data-state]')?.getAttribute("data-state") ||
      row.querySelector<HTMLElement>("[data-session-status]")?.getAttribute("data-session-status") ||
      "";
    const hiddenTexts = Array.from(row.querySelectorAll<HTMLElement>('[class*="visuallyHidden"]'))
      .map((el) => el.textContent?.trim() ?? "")
      .filter(Boolean);
    const hasSelfRunningLabel = hiddenTexts.some((t) => /^(?:进行中|Running)$/i.test(t));
    const hasSubagentRunningLabel = hiddenTexts.some((t) =>
      /(?:子智能体运行中|subagents?\s+running)/i.test(t),
    );
    const isSubagentOnlyOngoing =
      rawStatus === "ongoing" && hasSubagentRunningLabel && !hasSelfRunningLabel;
    const mappedStatus: SessionLiveStatus = isSubagentOnlyOngoing
      ? ""
      : (WEB_STATUS_MAP[rawStatus] ?? "");
    const status = mergeStatus(existing?.status ?? "", mappedStatus);
    const awaitingSubthreads =
      status !== "running" && (Boolean(existing?.awaitingSubthreads) || isSubagentOnlyOngoing);
    const isRemote =
      existing?.isRemote ||
      id.startsWith("web-remote:") ||
      id.startsWith("remote-control:") ||
      row.querySelector("[class*='remoteSessionGlobe']") !== null;

    return {
      id,
      title,
      projectKey,
      harnessId,
      status,
      ...(awaitingSubthreads ? { awaitingSubthreads: true } : {}),
      isRemote,
      updatedAtMs: existing?.updatedAtMs,
      rowEl: row.getBoundingClientRect().width > 0 ? row : (existing?.rowEl ?? row),
    };
  }

  private syncSessionCache(session: IndexedSession): boolean {
    const prev = this.cache.sessions[session.id];
    if (
      prev &&
      prev.title === session.title &&
      prev.projectKey === session.projectKey &&
      prev.harnessId === session.harnessId &&
      Boolean(prev.isRemote) === session.isRemote
    ) {
      return false;
    }
    this.cache.sessions[session.id] = {
      title: session.title,
      projectKey: session.projectKey,
      harnessId: session.harnessId,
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
