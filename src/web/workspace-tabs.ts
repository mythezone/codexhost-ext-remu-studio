/**
 * Project switcher, conversation tabs and an optional row of open sub-threads
 * + VS Code-style Custom Multi-Pane Split Workspace (horizontal/vertical/nested/2x2 grid,
 * resizable sashes, drag-tab-to-edge splitting, primary native slot projection + chromeless
 * same-origin iframe secondary panes with instant postMessage navigation, and Squad Bar).
 */
import { createIconTileElement, type CustomIconStyle } from "../shared/icons.js";
import { createHarnessIconElement, createUiIconSvg, type UiIconId } from "../shared/ui-icons.js";
import { THEMES, type ThemeId } from "../shared/palette.js";
import { tr, type StudioLocale } from "../shared/i18n.js";
import type { RemuStudioSettings } from "../shared/settings.js";
import {
  beginGlobalDragLock,
  endGlobalDragLock,
  safeMark,
  safeUnmark,
  type DomBridge,
} from "./dom-marks.js";
import {
  UNGROUPED_PROJECT_KEY,
  decodeRemoteWorkspaceKey,
  formatRemoteHostFallbackName,
  isRemoteFallbackWorkspaceKey,
  isUnclassifiedProjectKey,
  type IndexedProject,
  type IndexedSession,
  type SessionLiveStatus,
  type SidebarIndex,
  type WebActiveSessionInfo,
} from "./sidebar-index.js";
import { buildSquadMembers, buildThreadRelations, visibleSubthreadTabs } from "./subthreads.js";
import type { TabActivity } from "./tab-activity.js";
import { isRemoteTab, RemoteTabActivity } from "./remote-tab-activity.js";
import { confirmCachedSessions, createTabPicker, pickerSessions } from "./tab-picker.js";
import { pickerProjects, readProjectCatalog, type ProjectCatalog } from "./project-catalog.js";
import { applyConversationTabColors, applyProjectTabColors, createTabLight, type ProjectTabAppearance, type TabLightState } from "./tab-appearance.js";
import {
  adjacentTab,
  TabOrderSnapshot,
  projectTabStatus,
  type SortableTabItem,
  type TabSegmentKind,
  type TabStatusKind,
} from "./tab-sorting.js";
import {
  applyLayoutPreset,
  closeOtherThreadsInProject,
  closePane,
  closeProjectInPane,
  closeThreadGroupInPane,
  closeThreadInPane,
  collectLeaves,
  countTotalOpenThreads,
  createInitialWorkspaceState,
  dropTabOntoPane,
  equalizeTree,
  findLeaf,
  findThreadInWorkspace,
  focusPane,
  getActiveThreadOfLeaf,
  openProjectInPane,
  openThreadInPane,
  pruneThreadsFromWorkspaceState,
  reclassifyThreadsInState,
  resizeSplit,
  resolveDropZone,
  sanitizeWorkspaceState,
  splitPane,
  toggleMaximizePane,
  visibleSplitTree,
  type DropZone,
  type LayoutPresetId,
  type PaneLeafNode,
  type SplitTreeNode,
  type WorkspaceSplitState,
} from "./split-model.js";

const WORKSPACE_STORAGE_KEY = "remu-studio:workspace-split:v1";
const OPENED_SUBTABS_STORAGE_KEY = "remu-studio:opened-subtabs:v1";
export const PANE_QUERY_PARAM = "cxRemuPane";
const AUTO_SORT_INTERVAL_MS = 60_000;

interface TabIndicators {
  labelStatus: TabStatusKind;
  activity?: Exclude<TabLightState, "done"> | "";
  unread?: boolean;
  waitingBranches?: number;
}

interface ContextMenuListItem {
  label: string;
  iconEl?: HTMLElement;
  status?: TabStatusKind;
  checked?: boolean;
  current?: boolean;
  badge?: string;
  action?: string;
  dataId?: string;
  run: () => void;
}

type ContextMenuEntry =
  | { kind: "action"; label: string; icon?: UiIconId; action?: string; accent?: boolean; run: () => void }
  | { kind: "header"; label: string; meta?: string }
  | { kind: "sep" }
  | { kind: "list"; emptyLabel?: string; items: ContextMenuListItem[] };

interface SecondaryIframeEntry {
  readonly wrapper: HTMLDivElement;
  readonly iframe: HTMLIFrameElement;
  readonly veil: HTMLDivElement;
  currentSessionId?: string;
  ready: boolean;
  pendingSessionId?: string;
  bootTargetSessionId?: string;
  bootExpiresAt: number;
}

export interface WorkspaceTabsCallbacks {
  resolveProjectIcon(projectKey: string): CustomIconStyle | undefined;
  describeHarness(harnessId: string): { name: string; icon?: string } | undefined;
  openNativeThread(threadId: string): void;
  openSubthreadFloating(threadId: string): void;
  openThreadFloating(threadId: string, opts?: { pinned?: boolean; isSubthread?: boolean }): void;
  onCreateTaskPack(projectKey: string): void;
  onManageProjectDirs?(projectKey: string): void;
  onProjectHistory(projectKey: string, navigate?: (id: string) => void): void;
  onNewChatInProject(projectKey: string, doc: Document, signal: AbortSignal): Promise<boolean>;
  onRenameProject(projectKey: string): void;
  onRenameThread(sessionId: string): void;
  onCustomizeProject(projectKey: string): void;
  onCustomizeThread(sessionId: string, tabProjectKey?: string): void;
  onTogglePinProject(projectKey: string): void;
  onTogglePinThread(threadId: string): void;
  onToggleSortProjects(): void;
  onToggleSortThreads(): void;
  onChangeTheme(theme: ThemeId): void;
  onToggleAgentBrowser?(): void;
  onArchivedSessionDetected?(sessionId: string): void;
  onRemoteProjectsRecovered(): void;
}

type DragPayload =
  | { kind: "thread"; fromPaneId: string; projectKey: string; threadId: string; label: string }
  | { kind: "project"; fromPaneId: string; projectKey: string; threadIds: string[]; activeThreadId?: string; label: string };

export class WorkspaceTabsController {
  private state: WorkspaceSplitState;
  private singleMount: { container: HTMLElement; dispose(): void } | null = null;
  private iframeMount: { container: HTMLElement; dispose(): void } | null = null;
  private splitMount: { container: HTMLElement; dispose(): void } | null = null;
  private overlayMount: { container: HTMLElement; dispose(): void } | null = null;
  private appFrame: HTMLElement | null = null;
  private centerCol: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly iframes = new Map<string, SecondaryIframeEntry>();
  private readonly abort = new AbortController();

  private popoverEl: HTMLElement | null = null;
  private tabPicker: { refresh: () => void; controller: AbortController } | null = null;
  private contextMenuEl: HTMLElement | null = null;
  private branchTrigger: HTMLButtonElement | null = null;
  private pressedHeaderPointer: number | null = null;
  private pendingHeaderRefresh = false;
  private ghostEl: HTMLElement | null = null;
  private dropOverlayEl: HTMLElement | null = null;
  private activeDrag: {
    payload: DragPayload;
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
    targetPaneId?: string;
    zone?: DropZone;
    insertIndex?: number;
  } | null = null;

  // Blank conversations have no durable thread id. Keep them out of saved tab history.
  private readonly draftProjects = new Map<string, string>();
  // While native navigation catches up, refreshes can still report the tab just closed.
  private readonly pendingClosedSessions = new Set<string | null>();
  private closeSyncDeadline = 0;
  private lastNativeSyncedId = "";
  private lastAttemptedNativeOpen: {
    paneId: string;
    projectKey: string;
    threadId: string;
    at: number;
  } | null = null;
  private suppressClickUntil = 0;
  private settings!: RemuStudioSettings;
  private index!: SidebarIndex;
  private tabActivity!: TabActivity;
  private remoteFrame?: number;
  private readonly remoteActivity = new RemoteTabActivity(() => {
    if (this.remoteFrame !== undefined) return;
    this.remoteFrame = requestAnimationFrame(() => {
      this.remoteFrame = undefined;
      this.syncActivity("host");
      this.tabPicker?.refresh();
    });
  }, (items, open, archived) => {
    if (this.index.recoverRemoteProjects(items, open, archived)) this.callbacks.onRemoteProjectsRecovered();
  });
  private visibleThreadId?: string;
  private isDark = false;
  private locale: StudioLocale = "zh-CN";
  private lastRenderSig = "";
  private tabOrder = new TabOrderSnapshot();
  private nextSortAt = performance.now() + AUTO_SORT_INTERVAL_MS;
  private sortTimer: number | null = null;
  private readonly tabButtons = new Map<string, {
    button: HTMLButtonElement;
    label: string;
    closable: boolean;
    indicators?: TabIndicators;
  }>();
  private forceRender = false;
  private enabled = true;
  private readonly openedSubTabs = new Map<string, Set<string>>();
  private recentlyClosedSubTab: { id: string; until: number } | null = null;
  private readonly stripScrollPositions = new Map<string, number>();
  private readonly lastActiveStripItem = new Map<string, string>();
  private readonly stripObserver = new ResizeObserver((entries) => {
    for (const entry of entries) this.markStripEdges(entry.target);
  });
  private readonly lastSeenSessionStatus = new Map<string, string>();
  private readonly sessionStatusChangedAt = new Map<string, number>();
  private lastTabClick: {
    kind: "project" | "thread" | "sub" | "draft";
    paneId: string;
    key: string;
    at: number;
  } | null = null;
  private static readonly DOUBLE_CLICK_MS = 360;

  constructor(
    private readonly dom: DomBridge,
    private readonly callbacks: WorkspaceTabsCallbacks,
  ) {
    this.state = this.loadState();
    this.loadOpenedSubTabs();

    // Listen for messages from secondary pane iframes (same-origin verified).
    window.addEventListener(
      "message",
      (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        const data = event.data as Record<string, unknown> | null;
        if (!data || typeof data !== "object" || typeof data.type !== "string") return;
        const paneId = typeof data.paneId === "string" ? data.paneId : "";
        if (!paneId) return;

        if (data.type === "remu:pane-ready") {
          const entry = this.iframes.get(paneId);
          if (entry) {
            entry.ready = true;
            entry.iframe.removeAttribute("data-loading");
            entry.veil.hidden = true;
            this.postThemeToIframe(paneId, entry);
            if (entry.pendingSessionId) {
              const target = entry.pendingSessionId;
              entry.pendingSessionId = undefined;
              this.postNavigateToIframe(paneId, entry, target);
            }
          }
        } else if (data.type === "remu:pane-focus") {
          const entry = this.iframes.get(paneId);
          if (entry && event.source === entry.iframe.contentWindow && !entry.wrapper.hidden) this.focusVisiblePane(paneId);
        } else if (data.type === "remu:pane-session") {
          const sess = data.session as WebActiveSessionInfo | null | undefined;
          if (sess?.id && !sess.isBlank && findLeaf(this.state.root, paneId)) {
            const entry = this.iframes.get(paneId);
            if (!entry || event.source !== entry.iframe.contentWindow) return;
            if (entry.bootTargetSessionId) {
              if (sess.id === entry.bootTargetSessionId) {
                entry.bootTargetSessionId = undefined;
                entry.currentSessionId = sess.id;
              } else if (Date.now() < entry.bootExpiresAt) {
                // Iframe momentarily reported a restored default session before opening its target; nudge it back.
                if (entry.ready) {
                  this.postNavigateToIframe(paneId, entry, entry.bootTargetSessionId);
                } else {
                  entry.pendingSessionId = entry.bootTargetSessionId;
                }
                return;
              } else {
                entry.bootTargetSessionId = undefined;
              }
            }
            entry.currentSessionId = sess.id;
            const projKey = this.resolveProjectKeyForSession(sess.id, sess.workspaceId);
            const leaf = findLeaf(this.state.root, paneId);
            if (this.draftProjects.delete(paneId) || getActiveThreadOfLeaf(leaf) !== sess.id) {
              this.recordOpenedSubTab(sess.id);
              this.state = openThreadInPane(this.state, paneId, { projectKey: projKey, threadId: sess.id });
              this.saveState();
              this.forceRender = true;
              this.renderCurrent();
            }
          }
        }
      },
      { signal: this.abort.signal },
    );

    // Close popovers/menus on outside click or Escape.
    document.addEventListener(
      "pointerdown",
      (event: PointerEvent) => {
        const target = event.target as Node | null;
        if (event.isPrimary && target instanceof Element && target.closest(".remu-tabs-chrome")) {
          this.pressedHeaderPointer = event.pointerId;
        }
        if (this.splitMount && !this.splitMount.container.hidden && target instanceof Element &&
            target.closest("[data-split-workspace]") && this.centerCol?.contains(target)) {
          this.focusVisiblePane(this.state.primaryPaneId);
        }
        if (this.popoverEl && target && !this.popoverEl.contains(target)) {
          this.closePopover();
        }
        if (this.contextMenuEl && target && !this.contextMenuEl.contains(target) && !this.branchTrigger?.contains(target)) {
          this.closeContextMenu();
        }
      },
      { capture: true, signal: this.abort.signal },
    );

    window.addEventListener(
      "keydown",
      (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          // Picker inputs handle Escape after checking for an active IME composition.
          if (event.target instanceof HTMLInputElement && event.target.closest(".remu-tab-picker")) return;
          this.closePopover();
          this.closeContextMenu(true);
          if (this.activeDrag) this.finishTabDrag(false);
        }
      },
      { capture: true, signal: this.abort.signal },
    );

    // Global drag tracking for tab-to-pane drag-and-split.
    window.addEventListener("pointermove", this.onGlobalPointerMove, { signal: this.abort.signal });
    window.addEventListener("pointerup", this.releaseHeaderPress, { capture: true, signal: this.abort.signal });
    window.addEventListener("pointercancel", this.releaseHeaderPress, { capture: true, signal: this.abort.signal });
    window.addEventListener("blur", this.releaseHeaderPress, { signal: this.abort.signal });
    window.addEventListener("pointerup", this.onGlobalPointerUp, { signal: this.abort.signal });
    window.addEventListener("pointercancel", () => this.finishTabDrag(false), { signal: this.abort.signal });
    window.addEventListener("resize", () => this.syncPaneRects(), { signal: this.abort.signal });
  }

  private loadState(): WorkspaceSplitState {
    try {
      const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
      if (!raw) return createInitialWorkspaceState();
      return sanitizeWorkspaceState(JSON.parse(raw));
    } catch {
      return createInitialWorkspaceState();
    }
  }

  private saveState(): void {
    try {
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota errors.
    }
  }

  private loadOpenedSubTabs(): void {
    try {
      const raw = window.localStorage.getItem(OPENED_SUBTABS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object") return;
      for (const [rootId, arr] of Object.entries(parsed)) {
        if (Array.isArray(arr)) {
          const ids = arr.filter((x): x is string => typeof x === "string" && x.length > 0);
          if (ids.length > 0) this.openedSubTabs.set(rootId, new Set(ids));
        }
      }
    } catch {
      // Ignore corrupt cache.
    }
  }

  private saveOpenedSubTabs(): void {
    try {
      const entries = [...this.openedSubTabs.entries()]
        .filter(([, set]) => set.size > 0)
        .slice(-80)
        .map(([k, set]) => [k, [...set]] as const);
      window.localStorage.setItem(OPENED_SUBTABS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // Ignore quota errors.
    }
  }

  /** Opt-in sub-tab tracking: only sub-threads the user manually clicked/opened enter Row 3. */
  private recordOpenedSubTab(threadId: string): void {
    if (!threadId || !this.index) return;
    if (
      this.recentlyClosedSubTab &&
      this.recentlyClosedSubTab.id === threadId &&
      Date.now() < this.recentlyClosedSubTab.until
    ) {
      return;
    }
    const rootId = buildThreadRelations(this.index.tree).rootOf(threadId);
    if (!rootId || rootId === threadId) return;
    let set = this.openedSubTabs.get(rootId);
    if (!set) {
      set = new Set<string>();
      this.openedSubTabs.set(rootId, set);
    }
    if (!set.has(threadId)) {
      set.add(threadId);
      this.saveOpenedSubTabs();
    }
  }

  private handleCloseSubTab(
    paneId: string,
    projectKey: string,
    rootId: string,
    subId: string,
    wasActive: boolean,
  ): void {
    this.recentlyClosedSubTab = { id: subId, until: Date.now() + 800 };
    const set = this.openedSubTabs.get(rootId);
    if (set && set.delete(subId)) {
      if (set.size === 0) this.openedSubTabs.delete(rootId);
      this.saveOpenedSubTabs();
    }
    // Opening the root also activates it. Closing a background branch must not move the selection.
    if (wasActive) this.state = openThreadInPane(this.state, paneId, { projectKey, threadId: rootId });
    this.state = closeThreadInPane(this.state, paneId, projectKey, subId);
    this.saveState();
    this.forceRender = true;
    if (wasActive) {
      this.navigatePaneToThread(paneId, projectKey, rootId);
    } else {
      this.renderCurrent();
    }
  }

  /** Public helper so Floating Sub-Thread Windows can promote a sub-thread into a split pane. */
  openThreadInSplitRight(threadId: string): void {
    if (!this.index) return;
    const projKey = this.resolveProjectKeyForSession(threadId);
    const targetPaneId = findLeaf(this.state.root, this.state.focusedPaneId)
      ? this.state.focusedPaneId
      : this.state.primaryPaneId;
    this.handleSplitWithThread(targetPaneId, "right", projKey, threadId);
  }

  /**
   * If `threadId` is already open in any workspace Tab (single-pane or any split pane),
   * focus that pane & activate its Tab directly and return `true` (so sidebar sub-thread
   * clicks jump straight to the Tab instead of opening a duplicate floating window).
   */
  focusThreadIfOpen(threadId: string): boolean {
    if (!this.enabled || !threadId || this.index?.isArchived(threadId)) return false;
    const loc = findThreadInWorkspace(this.state, threadId);
    if (!loc) return false;

    if (this.state.maximizedPaneId && this.state.maximizedPaneId !== loc.paneId) {
      this.state = { ...this.state, maximizedPaneId: undefined };
    }
    this.navigatePaneToThread(loc.paneId, loc.projectKey, threadId);

    requestAnimationFrame(() => {
      const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(threadId) : threadId;
      const tabEl =
        document.querySelector<HTMLElement>(`.remu-sub-tab[data-remu-thread-id="${escaped}"]`) ??
        document.querySelector<HTMLElement>(`.remu-thread-tab[data-remu-thread-id="${escaped}"]`);
      if (tabEl) {
        this.revealTab(tabEl);
        tabEl.classList.remove("is-flash");
        void tabEl.offsetWidth;
        tabEl.classList.add("is-flash");
      }
    });
    return true;
  }

  private handlePopOutThreadToFloating(
    paneId: string,
    projectKey: string,
    threadId: string,
    pinned: boolean,
  ): void {
    const isSubthread = Boolean(this.index?.tree?.parents?.[threadId]);
    this.callbacks.openThreadFloating(threadId, { pinned, isSubthread });

    const totalOpen = countTotalOpenThreads(this.state);
    if (totalOpen > 1 || paneId !== this.state.primaryPaneId) {
      this.handleCloseThreadTab(paneId, projectKey, [threadId]);
      if (paneId !== this.state.primaryPaneId) {
        const leafAfter = findLeaf(this.state.root, paneId);
        const stillHasThreads = leafAfter?.projects.some((p) => p.threadIds.length > 0) ?? false;
        if (!stillHasThreads && collectLeaves(this.state.root).length > 1) {
          this.handleClosePane(paneId);
        }
      }
    }
  }

  private resolveHostLabel(hostName: string | undefined): string | undefined {
    if (!hostName) return undefined;
    return this.settings?.hostTagStyles?.[hostName]?.customName || hostName;
  }

  private resolveProjectTabLabel(projectKey: string, projMeta: IndexedProject | undefined): string {
    if (projectKey === UNGROUPED_PROJECT_KEY) {
      return tr(this.locale, "ungroupedProject");
    }
    const decoded = decodeRemoteWorkspaceKey(projectKey);
    const isFallback = Boolean(projMeta?.isRemoteFallback || (decoded && decoded.projectId === null));
    if (isFallback) {
      const hostName =
        this.resolveHostLabel(projMeta?.hostName) ||
        (decoded ? formatRemoteHostFallbackName(decoded.hostId) : undefined);
      const fallbackText = tr(this.locale, "remoteFallbackProject");
      return hostName ? `${hostName} · ${fallbackText}` : fallbackText;
    }
    if (projMeta?.label) {
      const rawLabel = projMeta.label;
      // On Windows/POSIX duplicate folder names, CodexHost uses full paths (`C:\Users\...\app`) as title.
      // Display the concise folder name in the narrow Project Tab while keeping the full path in tooltip!
      if (/^(?:[A-Za-z]:\\|\\\\|\/)/u.test(rawLabel) && rawLabel.length > 22) {
        const parts = rawLabel.split(/[\\/]/u).filter(Boolean);
        const leafName = parts.at(-1);
        if (leafName) return leafName;
      }
      return rawLabel;
    }
    if (decoded) {
      return decoded.projectId || formatRemoteHostFallbackName(decoded.hostId);
    }
    return projectKey;
  }

  private resolveProjectKeyForSession(sessionId: string, fallbackWorkspaceId?: string | null): string {
    const projects = this.index?.projects;
    const indexed = this.index?.sessions.get(sessionId);
    const indexedKey = indexed?.projectKey;
    if (indexedKey && !isUnclassifiedProjectKey(indexedKey, projects)) {
      return indexedKey;
    }

    let resolvedFallbackWs: string | undefined;
    if (fallbackWorkspaceId && fallbackWorkspaceId !== UNGROUPED_PROJECT_KEY) {
      if (projects?.has(fallbackWorkspaceId)) {
        resolvedFallbackWs = fallbackWorkspaceId;
      } else {
        const match = [...(projects?.values() ?? [])].find(
          (p) => p.key === fallbackWorkspaceId || p.key.endsWith(`:${fallbackWorkspaceId}`),
        );
        resolvedFallbackWs = match ? match.key : fallbackWorkspaceId;
      }
      if (!isUnclassifiedProjectKey(resolvedFallbackWs, projects)) {
        return resolvedFallbackWs;
      }
    }

    // Walk parent chain if this is a sub-thread whose parent already resolved to a real project.
    let cursor = this.index?.tree.parents[sessionId];
    const seen = new Set<string>([sessionId]);
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const parentSess = this.index?.sessions.get(cursor);
      if (parentSess?.projectKey && !isUnclassifiedProjectKey(parentSess.projectKey, projects)) {
        return parentSess.projectKey;
      }
      cursor = this.index?.tree.parents[cursor];
    }

    if (indexedKey && indexedKey !== UNGROUPED_PROJECT_KEY) return indexedKey;
    if (resolvedFallbackWs) return resolvedFallbackWs;
    return UNGROUPED_PROJECT_KEY;
  }

  private buildHarnessBadge(sessionId: string, harnessId: string | undefined, size: number): HTMLElement {
    const sess = this.index?.sessions.get(sessionId);
    const effectiveHarness = harnessId || sess?.harnessId || this.tabActivity.harnessId(sessionId) ||
      this.index?.tree.nodes[sessionId]?.harnessId;
    const hInfo = effectiveHarness ? this.callbacks.describeHarness(effectiveHarness) : undefined;
    return createHarnessIconElement({
      harnessId: effectiveHarness,
      capturedSvg: sess?.harnessIconSvg,
      iconUrl: sess?.harnessIconUrl || hInfo?.icon,
      size,
      className: "remu-tab-harness-badge",
    });
  }

  sync(options: {
    doc: Document;
    settings: RemuStudioSettings;
    index: SidebarIndex;
    activeSession: WebActiveSessionInfo | null;
    visibleThreadId?: string;
    tabActivity: TabActivity;
    isDark: boolean;
    locale: StudioLocale;
  }): void {
    const { doc, settings, index, activeSession, isDark, locale } = options;
    if (this.settings && (this.settings.sortProjectTabsByStatus !== settings.sortProjectTabsByStatus ||
        this.settings.sortThreadTabsByStatus !== settings.sortThreadTabsByStatus)) {
      this.resetSortWindow();
    }
    this.settings = settings;
    this.index = index;
    this.tabActivity = options.tabActivity;
    this.visibleThreadId = options.visibleThreadId;
    this.isDark = isDark;
    this.locale = locale;
    this.enabled = settings.enableTwoLevelTabs;
    this.trackSessionStatusTransitions();

    if (!this.enabled) {
      this.teardownMounts();
      return;
    }

    // Locate the native conversation surface (supports both 0.34.0 `[data-cx-region="conversation"]` and split-enabled `[data-split-workspace]`).
    const convSurface =
      doc.querySelector<HTMLElement>("[data-split-workspace]") ??
      doc.querySelector<HTMLElement>('[data-cx-region="conversation"]');

    // Walk up past `display: contents` slot wrappers to find the true center column box (`centerCol`).
    let centerCol: HTMLElement | null = convSurface?.parentElement ?? null;
    while (
      centerCol &&
      (centerCol.hasAttribute("data-slot") || window.getComputedStyle(centerCol).display === "contents")
    ) {
      centerCol = centerCol.parentElement;
    }

    // When a global panel (Settings / Plugins / Roles) is open, no conversation surface exists.
    if (!convSurface || !centerCol) {
      this.hideChrome();
      return;
    }

    if (this.centerCol !== centerCol) {
      this.teardownMounts();
      this.centerCol = centerCol;
      this.appFrame = centerCol.closest<HTMLElement>('[data-cx-region="app"]');
      this.resizeObserver = new ResizeObserver(() => this.syncPaneRects());
      this.resizeObserver.observe(centerCol);
    } else if (!this.appFrame || !this.appFrame.isConnected) {
      this.appFrame = centerCol.closest<HTMLElement>('[data-cx-region="app"]');
    }

    // Ensure overlay container exists on document.body for popovers, context menus, and drag ghosts.
    if (!this.overlayMount || !this.overlayMount.container.isConnected) {
      this.overlayMount?.dispose();
      this.overlayMount = this.dom.mount(doc.body, "append");
      if (this.overlayMount) {
        this.overlayMount.container.className = "remu-overlay-root";
      }
    }

    // Detect CodexHost's "archived conversation cannot be viewed" toast after a tab switch (e.g. a remote
    // session archived from another client) and immediately evict & recover to a live unarchived tab!
    if (
      this.lastAttemptedNativeOpen &&
      Date.now() - this.lastAttemptedNativeOpen.at <= 2500
    ) {
      if (activeSession?.id === this.lastAttemptedNativeOpen.threadId) {
        this.lastAttemptedNativeOpen = null;
      } else if (this.hasArchivedNotOpenableToast(doc)) {
        const failed = this.lastAttemptedNativeOpen;
        this.lastAttemptedNativeOpen = null;
        if (this.index.markArchived(failed.threadId)) {
          this.callbacks.onArchivedSessionDetected?.(failed.threadId);
        }
      }
    } else if (this.lastAttemptedNativeOpen) {
      this.lastAttemptedNativeOpen = null;
    }

    this.tabPicker?.refresh();

    // Automatically prune archived conversations from ALL panes, project tabs, and Row 3 sub-tabs!
    const prevPrimaryActive = getActiveThreadOfLeaf(findLeaf(this.state.root, this.state.primaryPaneId));
    const prevSecondaryActives = new Map<string, string | undefined>();
    for (const l of collectLeaves(this.state.root)) {
      if (l.id !== this.state.primaryPaneId) {
        prevSecondaryActives.set(l.id, getActiveThreadOfLeaf(l));
      }
    }
    const prunedState = pruneThreadsFromWorkspaceState(this.state, (tid) => this.index.isArchived(tid));
    let prunedActivePrimary = false;
    if (prunedState !== this.state) {
      this.state = prunedState;
      this.saveState();
      this.forceRender = true;
      const nextPrimaryActive = getActiveThreadOfLeaf(findLeaf(this.state.root, this.state.primaryPaneId));
      if (
        nextPrimaryActive &&
        nextPrimaryActive !== prevPrimaryActive &&
        !this.index.isArchived(nextPrimaryActive) &&
        (!activeSession?.id ||
          this.index.isArchived(activeSession.id) ||
          activeSession.id === prevPrimaryActive)
      ) {
        prunedActivePrimary = true;
        const primaryLeaf = findLeaf(this.state.root, this.state.primaryPaneId);
        this.openNativeThreadGuarded(
          this.state.primaryPaneId,
          primaryLeaf?.activeProjectKey ?? UNGROUPED_PROJECT_KEY,
          nextPrimaryActive,
        );
      }
      for (const [paneId, oldTid] of prevSecondaryActives) {
        const nextTid = getActiveThreadOfLeaf(findLeaf(this.state.root, paneId));
        if (nextTid && nextTid !== oldTid && !this.index.isArchived(nextTid)) {
          const entry = this.iframes.get(paneId);
          if (entry?.ready) this.postNavigateToIframe(paneId, entry, nextTid);
          else if (entry) entry.pendingSessionId = nextTid;
        }
      }
    }
    if (this.pruneArchivedOpenedSubTabs()) {
      this.forceRender = true;
    }

    // Automatically migrate any unclassified threads (from either `__ungrouped__` OR remote fallback
    // "未归类") into their resolved real Project tabs, and deduplicate any thread appearing in both!
    const isUnclassified = (k: string): boolean => isUnclassifiedProjectKey(k, this.index.projects);
    const migrated = reclassifyThreadsInState(
      this.state,
      (tid, currentKey) => {
        const authoritativeWs = activeSession && activeSession.id === tid ? activeSession.workspaceId : null;
        const resolved = this.resolveProjectKeyForSession(tid, authoritativeWs);
        if (isUnclassified(resolved)) return undefined;
        if (isUnclassified(currentKey)) return resolved;
        // Also repair if a session is currently active and its authoritative real workspace changed.
        if (authoritativeWs && resolved !== currentKey) return resolved;
        return undefined;
      },
      isUnclassified,
    );
    if (migrated !== this.state) {
      this.state = migrated;
      this.saveState();
      this.forceRender = true;
    }

    const staleClose = activeSession && Date.now() < this.closeSyncDeadline &&
      (activeSession.isBlank
        ? activeSession.workspaceId && this.pendingClosedSessions.has(null)
        : this.pendingClosedSessions.has(activeSession.id));
    if (activeSession && !staleClose) this.pendingClosedSessions.clear();

    // The native Add workspace flow can also open a project-scoped blank session.
    if (!staleClose && activeSession?.isBlank && activeSession.workspaceId) {
      const key = this.resolveProjectKeyForSession(activeSession.id, activeSession.workspaceId);
      const paneId = this.state.primaryPaneId;
      if (key !== UNGROUPED_PROJECT_KEY && this.index.projects.has(key) && this.draftProjects.get(paneId) !== key) {
        this.activateDraft(paneId, key);
      }
    }

    // Sync active native session into the primary pane (never re-add archived sessions!).
    if (
      !staleClose &&
      !prunedActivePrimary &&
      activeSession &&
      activeSession.id &&
      !activeSession.isBlank &&
      !this.index.isArchived(activeSession.id)
    ) {
      const targetPaneId = this.state.primaryPaneId;
      const projKey = this.resolveProjectKeyForSession(activeSession.id, activeSession.workspaceId);
      const leaf = findLeaf(this.state.root, targetPaneId);
      const currentActive = getActiveThreadOfLeaf(leaf);
      const isClosedEcho =
        this.recentlyClosedSubTab !== null &&
        this.recentlyClosedSubTab.id === activeSession.id &&
        Date.now() < this.recentlyClosedSubTab.until;
      if (!isClosedEcho && (this.draftProjects.delete(targetPaneId) || activeSession.id !== this.lastNativeSyncedId || currentActive !== activeSession.id)) {
        if (activeSession.id !== this.lastNativeSyncedId) {
          this.recordOpenedSubTab(activeSession.id);
        }
        this.lastNativeSyncedId = activeSession.id;
        if (currentActive !== activeSession.id || leaf?.activeProjectKey !== projKey) {
          this.state = openThreadInPane(this.state, targetPaneId, {
            projectKey: projKey,
            threadId: activeSession.id,
          });
        }
        this.saveState();
        this.forceRender = true;
      }
    }

    this.renderCurrent();
  }

  private focusVisiblePane(paneId: string): void {
    if (this.state.focusedPaneId === paneId) return;
    this.state = focusPane(this.state, paneId);
    this.saveState();
    for (const el of this.splitMount?.container.querySelectorAll<HTMLElement>("[data-remu-pane-id]") ?? []) {
      el.classList.toggle("is-focused", el.dataset.remuPaneId === paneId);
    }
  }

  private syncRemoteTabs(leaves: PaneLeafNode[], rel: ReturnType<typeof buildThreadRelations>): void {
    const ids = new Set<string>();
    const viewed = new Set<string>();
    const roots = new Set<string>();
    const add = (id: string): void => {
      if (isRemoteTab(id) && !this.index.isArchived(id) && !this.index.isPendingArchive(id)) ids.add(id);
    };
    for (const leaf of leaves) {
      for (const project of leaf.projects) {
        for (const id of project.threadIds) {
          if (!isRemoteTab(id)) continue;
          add(id);
          const root = rel.rootOf(id);
          if (roots.has(root)) continue;
          roots.add(root);
          add(root);
          for (const child of rel.descendantsOf(root)) add(child.id);
        }
      }
      if (document.hidden || this.draftProjects.has(leaf.id)) continue;
      if (this.state.maximizedPaneId && leaf.id !== this.state.maximizedPaneId) continue;
      const active = leaf.id === this.state.primaryPaneId ? this.visibleThreadId : getActiveThreadOfLeaf(leaf);
      if (active) viewed.add(active);
    }
    this.remoteActivity.sync(ids, viewed);
  }

  private sessionStatus(id: string): SessionLiveStatus {
    const native = this.index.sessions.get(id)?.status;
    if (native === "waiting" || native === "running") return native;
    return this.remoteActivity.status(id) ?? native ?? "";
  }

  private conversationTabThreadStatus(id: string) {
    const sessionStatus = this.sessionStatus(id);
    const treeStatus = this.index.tree.nodes[id]?.status;
    const hostStatus = this.tabActivity.status(id);
    if (sessionStatus === "waiting" || treeStatus === "waiting" || hostStatus === "waiting") return "waiting";
    if (sessionStatus === "running" || treeStatus === "running" || hostStatus === "running") return "running";
    return "";
  }

  private conversationTabThreadUnread(id: string): boolean {
    return id !== this.visibleThreadId && (
      this.sessionStatus(id) === "done" || this.tabActivity.isUnread(id)
    );
  }

  private conversationTabStatus(rootId: string, descendants: ReadonlyArray<{ id: string }>): TabIndicators {
    const session = this.index.sessions.get(rootId);
    const rootStatus = this.conversationTabThreadStatus(rootId);
    let waitingBranches = 0;
    let childRunning = Boolean(session?.awaitingSubthreads);
    let childUnread = Boolean(session?.hasUnreadSubthreads);
    for (const { id } of descendants) {
      const status = this.conversationTabThreadStatus(id);
      if (status === "waiting") waitingBranches++;
      childRunning ||= status === "running";
      childUnread ||= this.conversationTabThreadUnread(id);
    }
    const unread = this.conversationTabThreadUnread(rootId) || childUnread;
    const activity = rootStatus === "running" ? "running" : childRunning ? "awaiting-subs" : "";
    const labelStatus = rootStatus || activity || (unread ? "done" : "");
    return { labelStatus, activity, unread, waitingBranches };
  }

  private resetSortWindow(): void {
    if (this.sortTimer !== null) window.clearTimeout(this.sortTimer);
    this.sortTimer = null;
    this.nextSortAt = performance.now() + AUTO_SORT_INTERVAL_MS;
    this.tabOrder = new TabOrderSnapshot();
  }

  // One trailing update per minute. New events never postpone the pending sort.
  syncActivity(source: "tree" | "host" = "tree"): void {
    if (source === "host" && this.lastRenderSig) this.renderCurrent();
    if (!this.lastRenderSig || this.sortTimer !== null) return;
    if (!this.settings.sortProjectTabsByStatus && !this.settings.sortThreadTabsByStatus) return;
    const flush = (): void => {
      if (this.activeDrag || this.pressedHeaderPointer !== null || this.branchTrigger || this.centerCol?.hasAttribute("data-cx-ext-remu-studio-dragging-split")) {
        this.sortTimer = window.setTimeout(flush, 500);
        return;
      }
      this.resetSortWindow();
      this.renderCurrent(true);
    };
    this.sortTimer = window.setTimeout(flush, Math.max(0, this.nextSortAt - performance.now()));
  }

  private renderCurrent(applyOrder = false): void {
    if (!this.enabled || !this.centerCol || !this.centerCol.isConnected || !this.settings || !this.index) {
      return;
    }

    const leaves = collectLeaves(this.state.root);
    const tree = visibleSplitTree(this.state.root);
    if (this.state.maximizedPaneId && !findLeaf(tree, this.state.maximizedPaneId)) {
      this.state = { ...this.state, maximizedPaneId: undefined };
      this.saveState();
    }
    const multiPane = tree.kind === "split" && !this.state.maximizedPaneId;

    // Replacing a button between pointerdown and click loses the click in both Chromium and WebKit.
    if (!this.forceRender && this.pressedHeaderPointer !== null) {
      this.pendingHeaderRefresh = true;
      return;
    }
    this.pendingHeaderRefresh = false;
    if (this.branchTrigger && !this.forceRender) return;

    // Build a lightweight fingerprint so we don't thrash DOM on unrelated mutations.
    const rel = buildThreadRelations(this.index.tree, this.settings.sortThreadTabsByStatus ? this.tabOrder.childActivity : undefined);
    const statuses = new Map<string, TabIndicators>();
    const order = applyOrder ? new Map<string, TabSegmentKind | undefined>() : undefined;
    this.syncRemoteTabs(leaves, rel);
    const tabMetaFingerprint = leaves
      .map((l) => {
        const activeTid = getActiveThreadOfLeaf(l) ?? "";
        const projMeta = l.projects
          .map((p) => {
            const proj = this.index.projects.get(p.projectKey);
            const icon = this.callbacks.resolveProjectIcon(p.projectKey);
            const tMeta = p.threadIds
              .map((tid) => {
                const s = this.index.sessions.get(tid);
                const rootId = rel.rootOf(tid);
                const root = this.index.sessions.get(rootId);
                const deco = this.settings.threadDecorations[rootId];
                const tIcon = this.settings.threadIcons[rootId];
                return JSON.stringify([
                  tid, s?.title,
                  s?.harnessId, s?.harnessIconUrl,
                  rootId, root?.title || this.index.tree.nodes[rootId]?.title,
                  root?.harnessId || this.tabActivity.harnessId(rootId) || this.index.tree.nodes[rootId]?.harnessId,
                  root?.harnessIconUrl, root?.harnessIconSvg, tIcon, deco,
                ]);
              })
              .join(",");
            return `${p.projectKey}:${proj?.label ?? ""}:${proj?.hostName ?? proj?.hostId ?? ""}:${proj?.isRemote ? 1 : 0}:${JSON.stringify(icon)}:${this.settings.workspaceColors[p.projectKey] ?? ""}:${JSON.stringify(this.settings.workspaceTabColors[p.projectKey])}:${p.activeThreadId ?? ""}[${tMeta}]`;
          })
          .join("|");
        // Keep live status and display order out of the structure fingerprint.
        const activeRoot = activeTid ? rel.rootOf(activeTid) : "";
        const activeProject = l.projects.find((p) => p.projectKey === l.activeProjectKey);
        for (const e of this.orderProjects(l)) {
          if (e.kind === "divider") continue;
          const key = `${l.id}:proj:${e.item.key}`;
          statuses.set(key, { labelStatus: e.item.status });
          if (this.settings.sortProjectTabsByStatus && !e.item.isPinned) order?.set(key, e.segment);
        }
        const roots: string[] = [];
        if (activeProject) {
          for (const e of this.orderThreads(l.id, activeProject, rel).orderedThreadEntries) {
            if (e.kind === "divider") continue;
            const key = `${l.id}:thread:${e.item.key}`;
            statuses.set(key, e.item.data.indicators);
            if (this.settings.sortThreadTabsByStatus && !e.item.isPinned) order?.set(key, e.segment);
            roots[e.item.originalIndex] = JSON.stringify([e.item.key, e.item.data.descendants.map((d) => d.id).sort()]);
          }
        }
        const opened = this.openedSubTabs.get(activeRoot);
        const squad = this.settings.enableSquadBar
          ? visibleSubthreadTabs(buildSquadMembers(activeTid, this.index, rel), opened)
              .map((m) => {
                const deco = this.settings.threadDecorations[m.id];
                statuses.set(`${l.id}:sub:${m.id}`, { labelStatus: m.status });
                return `${m.id}:${m.depth}:${m.title}:${m.isCurrent ? 1 : 0}:${deco?.sticker ?? ""}`;
              })
              .join(",")
          : "";
        return `${l.id}:${l.activeProjectKey ?? ""}:${projMeta}#${squad}/${roots.join(",")}`;
      })
      .join("||");

    const isPhone = Boolean(this.appFrame?.hasAttribute("data-phone"));
    const pinnedSig = `${this.settings.pinnedProjects.join(",")}/${this.settings.pinnedThreads.join(",")}`;
    const sortSig = `${this.settings.sortProjectTabsByStatus ? 1 : 0}${this.settings.sortThreadTabsByStatus ? 1 : 0}`;
    const sig = [
      multiPane, isPhone, this.state.focusedPaneId, this.state.maximizedPaneId, this.settings.theme,
      this.settings.iconPackStyle, this.settings.enableUnreadGlow, this.settings.enableSquadBar,
      this.settings.showStickersOnTabs, this.settings.enableAgentBrowser, pinnedSig, sortSig,
      this.settings.tabLightMotion, this.settings.tabRunningColor, this.isDark, this.locale, tabMetaFingerprint,
    ].join("|");
    if (!this.forceRender && sig === this.lastRenderSig) {
      for (const [key, status] of statuses) this.updateBadge(key, status);
      if (order) this.moveTabs(order);
      return;
    }
    this.tabButtons.clear();
    this.forceRender = false;
    this.lastRenderSig = sig;
    this.stripObserver.disconnect();
    if (this.branchTrigger) this.closeContextMenu(true);

    // Prune iframes for panes that were closed.
    const liveLeafIds = new Set(leaves.map((l) => l.id));
    for (const [paneId, entry] of this.iframes) {
      if (!liveLeafIds.has(paneId) || paneId === this.state.primaryPaneId) {
        entry.wrapper.remove();
        this.iframes.delete(paneId);
      } else if (entry.ready) {
        this.postThemeToIframe(paneId, entry);
      }
    }

    if (!multiPane) {
      // Single-pane (or maximized) mode: clean flow header above native `[data-split-workspace]`.
      this.safeUnmark(this.centerCol, "split-active");
      this.clearNativeSlotVars();

      const activeLeaf =
        (this.state.maximizedPaneId ? findLeaf(this.state.root, this.state.maximizedPaneId) : undefined) ??
        findLeaf(this.state.root, this.state.primaryPaneId) ??
        leaves[0];

      // If maximized on a secondary pane, show it in splitMount full-bleed; if on primary, use singleMount!
      if (this.state.maximizedPaneId && activeLeaf.id !== this.state.primaryPaneId) {
        if (this.appFrame) this.safeUnmark(this.appFrame, "top-tabs-span");
        this.singleMount?.dispose();
        this.singleMount = null;
        safeMark(this.dom, this.centerCol, "split-active");
        this.ensureIframeMount();
        this.ensureSplitMount();
        if (this.splitMount) {
          this.splitMount.container.hidden = false;
          this.splitMount.container.replaceChildren(this.renderSplitTree(tree, true, false, activeLeaf.id));
          this.syncPaneRects();
          requestAnimationFrame(() => this.syncPaneRects());
        }
        return;
      }

      if (this.splitMount) {
        this.splitMount.container.hidden = true;
        this.splitMount.container.replaceChildren();
      }
      if (this.iframeMount) {
        this.iframeMount.container.hidden = true;
      }
      for (const entry of this.iframes.values()) {
        entry.wrapper.hidden = true;
      }
      this.ensureSingleMount();
      if (this.singleMount && activeLeaf) {
        this.singleMount.container.hidden = false;
        const header = this.renderTwoLevelHeader(activeLeaf, {
          isMultiPane: tree.kind === "split",
          isMaximized: Boolean(this.state.maximizedPaneId),
          isGlobalBar: true,
        });
        this.singleMount.container.replaceChildren(header);
      }
      return;
    }

    // Multi-pane VS Code split mode!
    if (this.appFrame) this.safeUnmark(this.appFrame, "top-tabs-span");
    if (this.singleMount) {
      this.singleMount.container.hidden = true;
    }
    safeMark(this.dom, this.centerCol, "split-active");
    this.ensureIframeMount();
    this.ensureSplitMount();
    if (!this.splitMount) return;
    this.splitMount.container.hidden = false;
    const treeDom = this.renderSplitTree(tree, true);
    this.splitMount.container.replaceChildren(treeDom);
    this.syncPaneRects();
    requestAnimationFrame(() => this.syncPaneRects());
  }

  private ensureSingleMount(): void {
    if (!this.centerCol) return;
    // On desktop, mount the top Tab Bar directly in `[data-cx-region="app"]` spanning columns 2..-1
    // so opening/resizing the right sidebar splits ONLY the conversation body underneath, never the top tabs!
    const useAppFrameSpan = Boolean(
      this.appFrame && this.appFrame.isConnected && !this.appFrame.hasAttribute("data-phone"),
    );
    const targetParent = useAppFrameSpan ? this.appFrame! : this.centerCol;

    if (useAppFrameSpan && this.appFrame) {
      safeMark(this.dom, this.appFrame, "top-tabs-span");
    } else if (this.appFrame) {
      this.safeUnmark(this.appFrame, "top-tabs-span");
    }

    if (
      this.singleMount &&
      this.singleMount.container.isConnected &&
      this.singleMount.container.parentElement === targetParent
    ) {
      return;
    }
    this.singleMount?.dispose();
    this.singleMount = this.dom.mount(targetParent, "prepend");
    if (this.singleMount) {
      this.singleMount.container.className = "remu-single-chrome";
    }
  }

  private ensureIframeMount(): void {
    if (!this.centerCol) return;
    if (
      this.iframeMount &&
      this.iframeMount.container.isConnected &&
      this.iframeMount.container.parentElement === this.centerCol
    ) {
      return;
    }
    this.iframeMount?.dispose();
    this.iframeMount = this.dom.mount(this.centerCol, "append");
    if (this.iframeMount) {
      this.iframeMount.container.className = "remu-iframe-layer";
    }
  }

  private ensureSplitMount(): void {
    if (!this.centerCol) return;
    if (
      this.splitMount &&
      this.splitMount.container.isConnected &&
      this.splitMount.container.parentElement === this.centerCol
    ) {
      return;
    }
    this.splitMount?.dispose();
    this.splitMount = this.dom.mount(this.centerCol, "append");
    if (this.splitMount) {
      this.splitMount.container.className = "remu-split-shell";
    }
  }

  private renderSplitTree(
    node: SplitTreeNode, isTopRightBranch: boolean, shared = false, maximized?: string,
  ): HTMLElement {
    if (node.kind === "leaf") {
      return this.renderLeafPane(node, true, isTopRightBranch, shared);
    }
    if (node.withinProject && !shared) {
      const owner = findLeaf(node, node.withinProject.paneId)!;
      const group = document.createElement("section");
      group.className = "remu-project-split";
      const bar = this.createTabsChrome(owner);
      bar.classList.add("remu-shared-projects");
      bar.append(this.renderProjectRow(owner, isTopRightBranch));
      group.append(bar, this.renderSplitTree(node, false, true, maximized));
      return group;
    }
    if (maximized) {
      const branch = findLeaf(node.first, maximized) ? node.first : node.second;
      return this.renderSplitTree(branch, isTopRightBranch, shared, maximized);
    }

    const wrap = document.createElement("div");
    wrap.className = `remu-split-node remu-split-${node.direction}`;
    wrap.dataset.splitId = node.id;

    const firstSlot = document.createElement("div");
    firstSlot.className = "remu-split-branch";
    firstSlot.style.flex = `${node.ratio} 1 0%`;
    firstSlot.append(
      this.renderSplitTree(node.first, node.direction === "vertical" && isTopRightBranch, shared),
    );

    const sash = document.createElement("div");
    sash.className = `remu-split-sash remu-sash-${node.direction}`;
    sash.setAttribute("role", "separator");
    sash.setAttribute("aria-orientation", node.direction === "horizontal" ? "vertical" : "horizontal");
    sash.title = tr(this.locale, "equalizePanes");

    sash.addEventListener("dblclick", (e) => {
      e.preventDefault();
      this.state = equalizeTree(this.state);
      this.saveState();
      this.forceRender = true;
      this.renderCurrent();
    });

    sash.addEventListener("pointerdown", (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const total = node.direction === "horizontal" ? rect.width : rect.height;
      if (total <= 0) return;

      if (this.centerCol) safeMark(this.dom, this.centerCol, "dragging-split");
      beginGlobalDragLock(this.dom);
      sash.classList.add("is-dragging");
      try {
        sash.setPointerCapture(event.pointerId);
      } catch {
        // Optional.
      }

      let latestRatio = node.ratio;
      const onMove = (ev: PointerEvent): void => {
        const pos = node.direction === "horizontal" ? ev.clientX - rect.left : ev.clientY - rect.top;
        latestRatio = Math.max(0.18, Math.min(0.82, pos / total));
        firstSlot.style.flex = `${latestRatio} 1 0%`;
        secondSlot.style.flex = `${1 - latestRatio} 1 0%`;
        this.syncPaneRects();
      };
      const onEnd = (): void => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        sash.classList.remove("is-dragging");
        if (this.centerCol) this.safeUnmark(this.centerCol, "dragging-split");
        endGlobalDragLock(this.dom);
        this.state = resizeSplit(this.state, node.id, latestRatio);
        this.saveState();
        this.syncPaneRects();
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    });

    const secondSlot = document.createElement("div");
    secondSlot.className = "remu-split-branch";
    secondSlot.style.flex = `${1 - node.ratio} 1 0%`;
    secondSlot.append(
      this.renderSplitTree(node.second, node.direction === "horizontal" && isTopRightBranch, shared),
    );

    wrap.append(firstSlot, sash, secondSlot);
    return wrap;
  }

  private renderLeafPane(
    leaf: PaneLeafNode,
    isMultiPane: boolean,
    isGlobalBar: boolean,
    shared = false,
  ): HTMLElement {
    const pane = document.createElement("section");
    pane.className = `remu-pane ${this.state.focusedPaneId === leaf.id ? "is-focused" : ""}`;
    pane.dataset.remuPaneId = leaf.id;
    pane.dataset.remuPrimary = leaf.id === this.state.primaryPaneId ? "true" : "false";

    pane.addEventListener("pointerdown", () => this.focusVisiblePane(leaf.id));

    const header = this.renderTwoLevelHeader(leaf, {
      isMultiPane,
      isMaximized: this.state.maximizedPaneId === leaf.id,
      isGlobalBar,
      shared,
    });

    const body = document.createElement("div");
    body.className = "remu-pane-body";
    body.dataset.remuPaneBody = leaf.id;

    if (leaf.id === this.state.primaryPaneId) {
      // Transparent pass-through viewport hole; live native `[data-split-workspace]` sits right below!
      body.classList.add("remu-pane-native-hole");
      body.dataset.remuNativeHole = "1";
    } else {
      const activeTid = getActiveThreadOfLeaf(leaf);
      const drafting = this.draftProjects.has(leaf.id) && this.iframes.has(leaf.id);
      if (drafting || activeTid) {
        // Transparent pass-through viewport hole; persistent iframe sits in `.remu-iframe-layer` and never reloads on re-render!
        body.classList.add("remu-pane-iframe-hole");
        body.dataset.remuIframeHole = leaf.id;
        if (!drafting && activeTid) this.ensureSecondaryIframe(leaf.id, activeTid);
      } else {
        body.append(this.renderQuickSplitPicker(leaf));
      }
    }

    pane.append(header, body);
    return pane;
  }

  private ensureSecondaryIframe(paneId: string, threadId: string): void {
    this.ensureIframeMount();
    if (!this.iframeMount) return;

    let entry = this.iframes.get(paneId);
    if (!entry) {
      const wrapper = document.createElement("div");
      wrapper.className = "remu-pane-iframe-slot";
      wrapper.dataset.remuIframePane = paneId;

      const iframe = document.createElement("iframe");
      iframe.className = "remu-pane-iframe";
      iframe.dataset.loading = "1";
      iframe.setAttribute("title", `CodexHost Split Pane ${paneId}`);
      const url = new URL("./", document.baseURI);
      url.search = "";
      url.hash = "";
      url.searchParams.set("session", threadId);
      url.searchParams.set(PANE_QUERY_PARAM, paneId);
      iframe.src = url.href;

      const veil = document.createElement("div");
      veil.className = "remu-pane-loading-veil";
      veil.innerHTML = `<span class="remu-pane-loading-dot"></span><span>Loading…</span>`;

      iframe.addEventListener("load", () => {
        window.setTimeout(() => {
          iframe.removeAttribute("data-loading");
          veil.hidden = true;
        }, 350);
      });

      wrapper.append(iframe, veil);
      this.iframeMount.container.append(wrapper);
      entry = {
        wrapper,
        iframe,
        veil,
        currentSessionId: threadId,
        ready: false,
        bootTargetSessionId: threadId,
        bootExpiresAt: Date.now() + 3000,
      };
      this.iframes.set(paneId, entry);
      return;
    }

    if (entry.wrapper.parentElement !== this.iframeMount.container) {
      this.iframeMount.container.append(entry.wrapper);
    }

    if (entry.currentSessionId !== threadId) {
      entry.bootTargetSessionId = threadId;
      entry.bootExpiresAt = Date.now() + 2000;
      if (entry.ready) {
        this.postNavigateToIframe(paneId, entry, threadId);
      } else {
        entry.pendingSessionId = threadId;
      }
    }
  }

  private postThemeToIframe(paneId: string, entry: SecondaryIframeEntry): void {
    try {
      entry.iframe.contentWindow?.postMessage(
        { type: "remu:pane-theme", paneId, theme: this.settings.theme, isDark: this.isDark },
        window.location.origin,
      );
    } catch {
      // Ignore cross-origin errors.
    }
  }

  private postNavigateToIframe(
    paneId: string,
    entry: SecondaryIframeEntry,
    sessionId: string,
  ): void {
    entry.currentSessionId = sessionId;
    try {
      entry.iframe.contentWindow?.postMessage(
        { type: "remu:pane-navigate", paneId, sessionId },
        window.location.origin,
      );
    } catch {
      // Fallback: reload iframe with new session param if postMessage fails.
      const url = new URL("./", document.baseURI);
      url.search = "";
      url.hash = "";
      url.searchParams.set("session", sessionId);
      url.searchParams.set(PANE_QUERY_PARAM, paneId);
      entry.iframe.src = url.href;
      entry.ready = false;
    }
  }

  private orderProjects(leaf: PaneLeafNode) {
    // Build sortable metadata for Row 1 Project Tabs (supports both default + segmented status grouping).
    const pinnedProjOrder = this.settings.pinnedProjects;
    const pinnedProjSet = new Set(pinnedProjOrder);
    const projItems: SortableTabItem<{
      pTab: (typeof leaf.projects)[number];
      projMeta: IndexedProject | undefined;
      projStatus: TabStatusKind;
    }>[] = leaf.projects.map((pTab, originalIndex) => {
      const projMeta = this.index.projects.get(pTab.projectKey);
      const projStatus = projectTabStatus(pTab.threadIds, projMeta, this.index.sessions, (id) =>
        this.conversationTabThreadStatus(id) || (this.conversationTabThreadUnread(id) ? "done" : ""));
      let latestActivityMs = 0;
      if (this.settings.sortProjectTabsByStatus) {
        for (const ids of [pTab.threadIds, projMeta?.sessionIds ?? []]) {
          for (const id of ids) latestActivityMs = Math.max(latestActivityMs, this.getSessionActivityMs(id));
        }
      }

      const isPinned = pinnedProjSet.has(pTab.projectKey);
      return {
        key: pTab.projectKey,
        isPinned,
        pinIndex: isPinned ? pinnedProjOrder.indexOf(pTab.projectKey) : -1,
        status: projStatus,
        activityAtMs: latestActivityMs,
        originalIndex,
        data: { pTab, projMeta, projStatus },
      };
    });

    return this.tabOrder.order(`projects:${leaf.id}`, projItems, this.settings.sortProjectTabsByStatus);
  }

  private orderThreads(paneId: string, activeProjTab: PaneLeafNode["projects"][number], rel: ReturnType<typeof buildThreadRelations>) {
    // Group open tabs by Root conversation so Row 2 stays clean and Row 3 manages its sub-threads!
    const seenRoots = new Set<string>();
    const rootEntries: Array<{ rootId: string; memberThreadIds: string[] }> = [];
    for (const tid of activeProjTab.threadIds) {
      const rid = rel.rootOf(tid);
      if (!seenRoots.has(rid)) {
        seenRoots.add(rid);
        rootEntries.push({ rootId: rid, memberThreadIds: [tid] });
      } else {
        const entry = rootEntries.find((e) => e.rootId === rid);
        if (entry && !entry.memberThreadIds.includes(tid)) entry.memberThreadIds.push(tid);
      }
    }

    const pinnedThreadOrder = this.settings.pinnedThreads;
    const pinnedThreadSet = new Set(pinnedThreadOrder);
    const threadItems: SortableTabItem<{
      rootEntry: { rootId: string; memberThreadIds: string[] };
      descendants: ReturnType<typeof rel.descendantsOf>;
      indicators: TabIndicators;
    }>[] = rootEntries.map((rootEntry, originalIndex) => {
      const rid = rootEntry.rootId;
      const descendants = rel.descendantsOf(rid);
      const indicators = this.conversationTabStatus(rid, descendants);
      let latestActivityMs = this.getSessionActivityMs(rid);
      if (this.settings.sortThreadTabsByStatus) {
        for (const d of descendants) latestActivityMs = Math.max(latestActivityMs, this.getSessionActivityMs(d.id));
      }
      const isPinned = pinnedThreadSet.has(rid);
      return {
        key: rid,
        isPinned,
        pinIndex: isPinned ? pinnedThreadOrder.indexOf(rid) : -1,
        status: indicators.waitingBranches ? "waiting" : indicators.labelStatus,
        activityAtMs: latestActivityMs,
        originalIndex,
        data: { rootEntry, descendants, indicators },
      };
    });

    const row = `threads:${paneId}:${activeProjTab.projectKey}`;
    return { rootEntries, orderedThreadEntries: this.tabOrder.order(row, threadItems, this.settings.sortThreadTabsByStatus) };
  }

  // Keep the strips, their scroll positions, focus and split panes mounted during a sort.
  private moveTabs(order: Map<string, TabSegmentKind | undefined>): void {
    const strips = new Map<HTMLElement, { index: number; segment?: TabSegmentKind }>();
    for (const [key, segment] of order) {
      const tab = this.tabButtons.get(key)?.button.parentElement;
      const strip = tab?.parentElement;
      if (!tab || !strip) continue;
      const cursor = strips.get(strip) ?? { index: strip.firstElementChild?.hasAttribute("data-remu-draft") ? 1 : 0 };
      if (segment && cursor.segment && segment !== cursor.segment) {
        const at = strip.children.item(cursor.index++);
        if (at?.getAttribute("data-remu-divider") !== `segment-${segment}`) {
          strip.insertBefore(this.buildTabDividerElement("segment", segment), at);
        }
      }
      if (segment && tab.dataset.remuSegment !== segment) tab.dataset.remuSegment = segment;
      const at = strip.children.item(cursor.index++);
      if (at !== tab) {
        const focused = document.activeElement;
        strip.insertBefore(tab, at);
        if (focused instanceof HTMLElement && tab.contains(focused)) focused.focus({ preventScroll: true });
      }
      cursor.segment = segment;
      strips.set(strip, cursor);
    }
    for (const [strip, cursor] of strips) {
      while (strip.children.item(cursor.index)?.classList.contains("remu-tab-seg-gap")) {
        strip.children[cursor.index].remove();
      }
    }
  }

  // A live status change must not remount the tab, move its neighbours or steal focus.
  private updateBadge(key: string, indicators: TabIndicators): void {
    const entry = this.tabButtons.get(key);
    if (!entry) return;
    const { button, label, closable, indicators: last } = entry;
    const { labelStatus: status, activity, unread, waitingBranches } = indicators;
    if (last && last.labelStatus === status && last.activity === activity &&
        last.unread === unread && last.waitingBranches === waitingBranches) return;
    if (last) this.syncActivity();
    entry.indicators = indicators;

    const thread = button.classList.contains("remu-thread-select");
    const tab = button.classList.contains("remu-sub-tab") ? button : button.parentElement!;
    const showUnread = this.settings.enableUnreadGlow && (unread ?? status === "done");
    tab.classList.toggle("is-unread", showUnread);
    const labels = [label];
    if (status) labels.push(this.tabStatusLabel(status));
    if (showUnread && status !== "done") labels.push(tr(this.locale, "threadUnreadLabel"));
    const name = labels.join(" · ");
    button.setAttribute("aria-label", name);
    const hint = button.getAttribute("aria-description");
    button.title = (closable ? `${name} · ${tr(this.locale, "tabDoubleClickCloseHint")}` : name) +
      (hint ? `
${hint}` : "");

    button.querySelectorAll(":scope > .remu-tab-status, :scope > .remu-thread-activity").forEach((el) => el.remove());
    if (!thread) {
      if (status && !button.classList.contains("is-root")) button.append(this.makeTabStatus(status));
      return;
    }
    if (status === "waiting") button.append(this.makeTabStatus(status));
    else if (activity) button.append(createTabLight(activity, this.settings));
    if (showUnread) button.append(createTabLight("done", this.settings));

    const trigger = tab.querySelector<HTMLButtonElement>(".remu-thread-subcount");
    if (trigger && (!last || waitingBranches !== last.waitingBranches)) {
      const count = Number(trigger.querySelector("span")?.textContent);
      trigger.title = tr(this.locale, "chooseSubthread", { count });
      trigger.classList.toggle("has-waiting", !!waitingBranches);
      if (waitingBranches) trigger.title += ` · ${tr(this.locale, "subthreadsWaiting", { n: waitingBranches })}`;
      trigger.setAttribute("aria-label", `${label} · ${trigger.title}`);
      trigger.lastElementChild?.replaceWith(waitingBranches ? this.makeTabStatus("waiting") : createUiIconSvg("chevronDown", 10));
    }
  }

  private tabStatusLabel(status: TabStatusKind): string {
    if (!status) return "";
    const keys = {
      running: "squadRunning",
      waiting: "squadWaiting",
      "awaiting-subs": "awaitingSubthreadsLabel",
      done: "unreadFinishedLabel",
    };
    return tr(this.locale, keys[status]);
  }

  private makeTabStatus(status: TabStatusKind): HTMLElement {
    const marker = document.createElement("span");
    marker.className = `remu-tab-status is-${status}`;
    if (status === "running" || status === "awaiting-subs") marker.dataset.remuLightMotion = this.settings.tabLightMotion;
    marker.title = this.tabStatusLabel(status);
    marker.setAttribute("aria-hidden", "true");
    return marker;
  }

  private makeTabLabel(value: string): HTMLSpanElement {
    const label = document.createElement("span");
    label.className = "remu-tab-label";
    label.textContent = value;
    label.dataset.remuLabel = value;
    return label;
  }

  private makeTabButton(key: string, label: string, selected: boolean, closable: boolean): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(selected));
    this.tabButtons.set(key, { button, label, closable });
    return button;
  }

  private moveFocus(event: KeyboardEvent, list: Element, selector: string, vertical = false): void {
    const [prev, next] = vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    if (![prev, next, "Home", "End"].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
    const items = Array.from(list.querySelectorAll<HTMLButtonElement>(selector));
    const index = items.findIndex((item) => item === event.target);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.key === next ? 1 : -1;
    const to = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + step + items.length) % items.length;
    items[to].focus();
  }

  private createTabsChrome(leaf: PaneLeafNode): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "remu-tabs-chrome";
    wrap.dataset.remuHeaderPane = leaf.id;
    wrap.addEventListener("keydown", (e) => {
      if (!(e.target instanceof HTMLButtonElement)) return;
      const row = e.target.closest(".remu-proj-row, .remu-thread-row, .remu-subthread-row");
      if (row) this.moveFocus(e, row, '[role="tab"]');
    });
    return wrap;
  }

  private projectAppearance(key: string, iconColor?: string): ProjectTabAppearance {
    return {
      colors: this.settings.workspaceTabColors[key],
      fallbackAccent: this.settings.workspaceColors[key] ?? iconColor,
    };
  }

  private renderProjectRow(leaf: PaneLeafNode, isGlobalBar: boolean, paneActions?: HTMLElement): HTMLElement {
    // ── ROW 1: Project switcher + split / theme actions ──
    const projRow = document.createElement("div");
    projRow.className = "remu-proj-row";
    // Only mark as window drag region on macOS hiddenInset titlebars; Windows already owns a
    // dedicated caption bar above the frame, so `data-window-drag` here would hijack tab drags!
    if (!document.documentElement.hasAttribute("data-windows-titlebar")) {
      projRow.setAttribute("data-window-drag", "");
    }

    const projSegmented = this.settings.sortProjectTabsByStatus;
    const projPinnedList = document.createElement("div");
    projPinnedList.className = "remu-pinned-strip remu-proj-pinned-strip";
    projPinnedList.setAttribute("role", "tablist");
    projPinnedList.setAttribute("aria-label", tr(this.locale, "projectTabRow"));
    let projPinnedDivider: HTMLElement | null = null;

    const projList = document.createElement("div");
    projList.className = `remu-tab-strip remu-proj-strip${projSegmented ? " is-segmented" : ""}`;
    projList.setAttribute("role", "tablist");
    projList.setAttribute("aria-label", tr(this.locale, "projectTabRow"));
    this.enableWheelScroll(projList, `${leaf.id}:proj`);

    const orderedProjEntries = this.orderProjects(leaf);
    // The sidebar's host filter does not limit the set of already-open project tabs.
    const mixedHosts = new Set(leaf.projects.map(({ projectKey }) => {
      const project = this.index.projects.get(projectKey);
      return project?.isRemote ? project.hostId || project.hostName || "remote" : "";
    })).size > 1;
    for (const entry of orderedProjEntries) {
      if (entry.kind === "divider") {
        if (entry.variant === "pinned") {
          projPinnedDivider = this.buildTabDividerElement(entry.variant, entry.beforeSegment);
        } else {
          projList.append(this.buildTabDividerElement(entry.variant, entry.beforeSegment));
        }
        continue;
      }

      const { pTab, projMeta, projStatus } = entry.item.data;
      const isPinned = entry.item.isPinned;
      const isActive = pTab.projectKey === leaf.activeProjectKey;
      const label = this.resolveProjectTabLabel(pTab.projectKey, projMeta);
      const iconStyle =
        pTab.projectKey === UNGROUPED_PROJECT_KEY
          ? undefined
          : this.callbacks.resolveProjectIcon(pTab.projectKey);
      const projectStyle = this.projectAppearance(pTab.projectKey, iconStyle?.color);

      const hostDisplay = this.resolveHostLabel(projMeta?.hostName) ||
        (projMeta?.hostId && projMeta.isRemote ? formatRemoteHostFallbackName(projMeta.hostId) : undefined);
      const openCount = tr(this.locale, "openConversationCount", { count: pTab.threadIds.length });
      const tip = [projMeta?.label || label, hostDisplay, openCount].filter(Boolean).join(" · ");
      const tab = document.createElement("div");
      const tabKey = `${leaf.id}:proj:${pTab.projectKey}`;
      const select = this.makeTabButton(tabKey, tip, isActive, !isPinned);
      select.className = "remu-proj-select";
      tab.append(select);
      select.dataset.remuFocus = `project:${pTab.projectKey}`;
      tab.className = `remu-proj-tab ${isActive ? "is-active" : ""}${isPinned ? " is-pinned" : ""}`;
      tab.dataset.remuProjectKey = pTab.projectKey;
      tab.dataset.remuSegment = entry.segment;
      tab.dataset.remuOrderIndex = String(entry.item.originalIndex);
      if (isPinned) tab.dataset.remuPinned = "1";
      applyProjectTabColors(tab, projectStyle, this.settings.showStickersOnTabs, this.isDark);

      if (iconStyle) {
        select.append(
          createIconTileElement(iconStyle, {
            size: 16,
            shape: "squircle",
            isDark: this.isDark,
          }),
        );
      } else {
        const folderDot = document.createElement("span");
        folderDot.className = "remu-proj-fallback-icon";
        folderDot.append(
          createUiIconSvg(
            pTab.projectKey === UNGROUPED_PROJECT_KEY
              ? "inbox"
              : projMeta?.isRemote || isRemoteFallbackWorkspaceKey(pTab.projectKey)
                ? "globe"
                : "folder",
            isPinned ? 14 : 13,
          ),
        );
        select.append(folderDot);
      }

      if (!isPinned) select.append(this.makeTabLabel(label));
      if (mixedHosts && projMeta?.isRemote && !projMeta.isRemoteFallback) {
        tab.classList.add("has-remote-host");
        // The built-in remote folder fallback is already a globe.
        if (iconStyle) select.append(createUiIconSvg("globe", 12, "remu-tab-host-icon"));
        if (!isPinned && hostDisplay) {
          const host = document.createElement("span");
          host.className = "remu-tab-host";
          host.textContent = hostDisplay;
          select.append(host);
        }
      }
      this.updateBadge(tabKey, { labelStatus: projStatus });

      const closeProject = () => this.handleCloseProjectTab(
        leaf.id, pTab.projectKey, adjacentTab(this.orderProjects(leaf), pTab.projectKey)?.key,
      );

      tab.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        // Cancelling touch pointerdown suppresses WebKit's subsequent click.
        if (e.pointerType === "mouse") e.preventDefault();
        if (e.altKey && pTab.projectKey !== UNGROUPED_PROJECT_KEY) {
          e.stopPropagation();
          this.callbacks.onCustomizeProject(pTab.projectKey);
          return;
        }
        this.beginTabDrag(e, {
          kind: "project",
          fromPaneId: leaf.id,
          projectKey: pTab.projectKey,
          threadIds: [...pTab.threadIds],
          activeThreadId: pTab.activeThreadId,
          label,
        });
      });

      tab.addEventListener("click", (e) => {
        if (this.ignoreTabClick(e)) return;
        if (!isPinned && this.consumeTabDoubleClick("project", leaf.id, pTab.projectKey, e.detail)) {
          closeProject();
          return;
        }
        this.handleSelectProjectTab(leaf.id, pTab.projectKey, select);
      });

      tab.addEventListener("auxclick", (e) => {
        if (e.button === 1 && !isPinned) {
          e.preventDefault();
          closeProject();
        }
      });

      tab.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const projRel = buildThreadRelations(this.index.tree);
        const projectSessions = this.collectProjectRootConversations(pTab.projectKey);
        const openRoots = new Set(pTab.threadIds.map((id) => projRel.rootOf(id)));

        const chatItems: ContextMenuListItem[] = projectSessions.map((item) => {
          const isOpen = openRoots.has(item.id) || pTab.threadIds.includes(item.id);
          const descCount = projRel.descendantsOf(item.id).length;
          return {
            label: item.title,
            iconEl: this.makeMiniThreadIcon(item.id, item.harnessId),
            status: item.status,
            checked: isOpen,
            badge: descCount > 0 ? String(descCount) : undefined,
            action: "add-project-chat",
            dataId: item.id,
            run: () => this.navigatePaneToThread(leaf.id, pTab.projectKey, item.id),
          };
        });

        const entries: ContextMenuEntry[] = [
          {
            kind: "action",
            label: tr(this.locale, isPinned ? "unpinProjectTab" : "pinProjectTab"),
            icon: "pin",
            action: isPinned ? "unpin-project" : "pin-project",
            run: () => this.callbacks.onTogglePinProject(pTab.projectKey),
          },
          { kind: "sep" },
          { kind: "header", label: tr(this.locale, "tabMenuProjectChats") },
          {
            kind: "list",
            emptyLabel: tr(this.locale, "tabMenuNoProjectChats"),
            items: chatItems,
          },
        ];

        if (pTab.projectKey !== UNGROUPED_PROJECT_KEY) {
          entries.push({
            kind: "action",
            label: tr(this.locale, "projectHistory"),
            icon: "search",
            action: "project-history",
            run: () => this.showHistory(leaf.id, pTab.projectKey),
          });
          entries.push({
            kind: "action",
            label: tr(this.locale, "newChat"),
            icon: "plus",
            action: "project-new-chat",
            accent: true,
            run: () => this.startProjectChat(tab, leaf.id, pTab.projectKey),
          });
        }

        entries.push({ kind: "sep" });

        if (pTab.projectKey !== UNGROUPED_PROJECT_KEY) {
          entries.push({
            kind: "action",
            label: tr(this.locale, "taskPackNew"),
            icon: "folderPlus",
            action: "new-task-pack",
            run: () => this.callbacks.onCreateTaskPack(pTab.projectKey),
          });
          if (!projMeta?.isRemote && this.callbacks.onManageProjectDirs) {
            entries.push({
              kind: "action",
              label: tr(this.locale, "projectDirsManage"),
              icon: "folderOpen",
              action: "manage-project-dirs",
              run: () => this.callbacks.onManageProjectDirs?.(pTab.projectKey),
            });
          }
          if (!projMeta?.isRemote) {
            entries.push({
              kind: "action",
              label: tr(this.locale, "renameProject"),
              icon: "edit",
              action: "rename-project",
              run: () => this.callbacks.onRenameProject(pTab.projectKey),
            });
          }
          entries.push({
            kind: "action",
            label: tr(this.locale, "customizeProject"),
            icon: "palette",
            action: "customize-project",
            run: () => this.callbacks.onCustomizeProject(pTab.projectKey),
          });
          entries.push({ kind: "sep" });
        }

        entries.push(
          {
            kind: "action",
            label: tr(this.locale, "openInSplitRight"),
            action: "split-right",
            run: () =>
              this.handleSplitWithProject(leaf.id, "right", pTab.projectKey, pTab.threadIds, pTab.activeThreadId),
          },
          {
            kind: "action",
            label: tr(this.locale, "openInSplitDown"),
            action: "split-down",
            run: () =>
              this.handleSplitWithProject(leaf.id, "bottom", pTab.projectKey, pTab.threadIds, pTab.activeThreadId),
          },
          {
            kind: "action",
            label: tr(this.locale, "closeProjectTab"),
            action: "close-project-tab",
            run: closeProject,
          },
        );

        this.openContextMenu(e.clientX, e.clientY, entries);
      });

      if (isPinned) {
        projPinnedList.append(tab);
      } else {
        projList.append(tab);
      }
    }

    // Segmented status sort toggle button for Row 1 Project Tabs
    const sortProjBtn = document.createElement("button");
    sortProjBtn.type = "button";
    sortProjBtn.className = `remu-strip-sort-btn${projSegmented ? " is-active" : ""}`;
    sortProjBtn.dataset.remuSortRow = "projects";
    sortProjBtn.setAttribute("aria-pressed", String(projSegmented));
    const sortProjTip = tr(
      this.locale,
      projSegmented ? "sortProjectsRestore" : "sortProjectsByStatus",
    );
    sortProjBtn.title = sortProjTip;
    sortProjBtn.setAttribute("aria-label", sortProjTip);
    sortProjBtn.append(createUiIconSvg("sortSegments", 13));
    sortProjBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.callbacks.onToggleSortProjects();
    });

    const addProjBtn = this.stripButton("addWorkspace", (anchor) => {
      const add = document.querySelector<HTMLButtonElement>(
        '[data-cx-region="sidebar"] button:is([aria-label="添加工作区"], [aria-label="Add workspace" i])',
      );
      if (add && !add.matches(':disabled, [aria-disabled="true"]')) add.click();
      else this.showStripNotice(anchor, "workspaceUnavailable");
    });
    const pickProjBtn = this.stripButton("openProjectMenu", (anchor) =>
      this.openProjectPickerPopover(anchor, leaf.id), true);

    // Right action cluster (Split Right, Split Down, Layout Presets, Maximize, Close, Theme)
    const actions = document.createElement("div");
    actions.className = "remu-pane-actions";
    this.enableWheelScroll(actions);

    actions.append(
      this.makeActionBtn(
        tr(this.locale, "splitRight"),
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><line x1="8" y1="2.5" x2="8" y2="13.5"/></svg>',
        () => this.handleSplitAction(leaf.id, "right"),
      ),
      this.makeActionBtn(
        tr(this.locale, "splitDown"),
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><line x1="1.5" y1="8" x2="14.5" y2="8"/></svg>',
        () => this.handleSplitAction(leaf.id, "bottom"),
      ),
    );

    if (isGlobalBar) {
      if (this.callbacks.onToggleAgentBrowser && this.settings.enableAgentBrowser) {
        const browserBtn = this.makeActionBtn(
          tr(this.locale, "browserQuickBtn"),
          '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>',
          () => this.callbacks.onToggleAgentBrowser?.(),
        );
        browserBtn.classList.add("remu-browser-quick-btn");
        actions.append(browserBtn);
      }
      const presetBtn = this.makeActionBtn(
        tr(this.locale, "splitLayout"),
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="1.5" y="2" width="5.2" height="5.2" rx="1"/><rect x="9.3" y="2" width="5.2" height="5.2" rx="1"/><rect x="1.5" y="8.8" width="5.2" height="5.2" rx="1"/><rect x="9.3" y="8.8" width="5.2" height="5.2" rx="1"/></svg>',
        () => this.openLayoutPresetPopover(presetBtn),
      );
      const themeBtn = this.makeActionBtn(
        tr(this.locale, "themeQuickSwitch"),
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg>',
        () => this.openThemePopover(themeBtn),
      );
      actions.append(presetBtn, themeBtn);
    }

    if (paneActions) actions.append(...paneActions.children);

    if (projPinnedList.childElementCount > 0) {
      projList.classList.add("has-pinned-sibling");
      this.enableWheelScroll(projPinnedList, `${leaf.id}:proj:pinned`);
      projRow.append(projPinnedList);
      if (projPinnedDivider) {
        if (projSegmented) projPinnedDivider.classList.add("is-segmented");
        projRow.append(projPinnedDivider);
      }
    }
    projRow.append(projList, sortProjBtn, addProjBtn, pickProjBtn, actions);
    this.restoreStripScroll(projPinnedList, `${leaf.id}:proj:pinned`, leaf.activeProjectKey ?? "");
    this.restoreStripScroll(projList, `${leaf.id}:proj`, leaf.activeProjectKey ?? "");
    return projRow;
  }

  private renderTwoLevelHeader(
    leaf: PaneLeafNode,
    opts: { isMultiPane: boolean; isMaximized: boolean; isGlobalBar: boolean; shared?: boolean },
  ): HTMLElement {
    const wrap = this.createTabsChrome(leaf);
    const activeProjTab = leaf.projects.find((p) => p.projectKey === leaf.activeProjectKey);
    const projectKey = activeProjTab?.projectKey;
    const scoped = projectKey && projectKey !== UNGROUPED_PROJECT_KEY;
    const projectName = projectKey ? this.resolveProjectTabLabel(projectKey, this.index.projects.get(projectKey)) : "";
    const drafting = scoped && this.draftProjects.get(leaf.id) === projectKey;
    const activeTid = drafting ? undefined : getActiveThreadOfLeaf(leaf);
    wrap.dataset.remuActiveThread = activeTid ?? "";
    const icon = projectKey && projectKey !== UNGROUPED_PROJECT_KEY ? this.callbacks.resolveProjectIcon(projectKey) : undefined;
    const activeProjectStyle = projectKey ? this.projectAppearance(projectKey, icon?.color) : {};
    const actions = document.createElement("div");
    actions.className = "remu-pane-actions";
    if (opts.isMultiPane) {
      actions.append(
        this.makeActionBtn(
          tr(this.locale, "maximizePane"),
          opts.isMaximized
            ? '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M6 2v4H2M10 14v-4h4"/></svg>'
            : '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 6V2h4M14 10v4h-4"/></svg>',
          () => {
            this.state = toggleMaximizePane(this.state, leaf.id);
            this.saveState();
            this.forceRender = true;
            this.renderCurrent();
          },
        ),
        this.makeActionBtn(
          tr(this.locale, "closePane"),
          '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>',
          () => this.handleClosePane(leaf.id),
        ),
      );
    }

    if (!opts.shared) wrap.append(this.renderProjectRow(leaf, opts.isGlobalBar, actions));

    // ── ROW 2: Conversation tabs and independent branch pickers ──
    const rel = buildThreadRelations(this.index.tree, this.settings.sortThreadTabsByStatus ? this.tabOrder.childActivity : undefined);
    const activeRootId = activeTid ? rel.rootOf(activeTid) : undefined;
    const branchStripKey = (rootId: string) => `${leaf.id}:sub:${rootId}`;
    const threadStripKey = `${leaf.id}:thread:${leaf.activeProjectKey ?? ""}`;
    const allSubMembers =
      this.settings.enableSquadBar && activeTid ? buildSquadMembers(activeTid, this.index, rel) : [];
    const openedForActiveRoot = activeRootId ? this.openedSubTabs.get(activeRootId) : undefined;
    const subMembers = visibleSubthreadTabs(allSubMembers, openedForActiveRoot);
    const hasSubRow = subMembers.length > 0;
    wrap.classList.toggle("has-subthread-row", hasSubRow);

    const threadSegmented = this.settings.sortThreadTabsByStatus;
    const threadRow = document.createElement("div");
    threadRow.className = "remu-thread-row";

    const threadPinnedList = document.createElement("div");
    threadPinnedList.className = "remu-pinned-strip remu-thread-pinned-strip";
    threadPinnedList.setAttribute("role", "tablist");
    threadPinnedList.setAttribute("aria-label", tr(this.locale, "conversationTabRow"));
    let threadPinnedDivider: HTMLElement | null = null;

    const threadList = document.createElement("div");
    threadList.className = `remu-tab-strip remu-thread-strip${threadSegmented ? " is-segmented" : ""}`;
    threadList.setAttribute("role", "tablist");
    threadList.setAttribute("aria-label", tr(this.locale, "conversationTabRow"));
    this.enableWheelScroll(threadList, threadStripKey);

    if (activeProjTab) {
      const { rootEntries, orderedThreadEntries } = this.orderThreads(leaf.id, activeProjTab, rel);
      for (const sorted of orderedThreadEntries) {
        if (sorted.kind === "divider") {
          if (sorted.variant === "pinned") {
            threadPinnedDivider = this.buildTabDividerElement(sorted.variant, sorted.beforeSegment);
          } else {
            threadList.append(this.buildTabDividerElement(sorted.variant, sorted.beforeSegment));
          }
          continue;
        }

        const { rootEntry: entry, descendants, indicators } = sorted.item.data;
        const isPinned = sorted.item.isPinned;
        const rid = entry.rootId;
        const isCurrent = rid === activeRootId;
        const sess = this.index.sessions.get(rid);
        const node = this.index.tree.nodes[rid];
        const title = sess?.title || node?.title || tr(this.locale, "untitledThread");
        const customIcon = this.settings.threadIcons[rid];
        const deco = this.settings.threadDecorations[rid];

        // Keep selection and the menu as siblings so opening the picker never selects or drags a tab.
        const group = document.createElement("div");
        group.className = `remu-thread-tab ${isCurrent ? "is-active" : ""}${isPinned ? " is-pinned" : ""}`;
        group.dataset.remuThreadId = rid;
        group.dataset.remuSegment = sorted.segment;
        group.dataset.remuOrderIndex = String(activeProjTab.threadIds.indexOf(entry.memberThreadIds[0]));
        if (isPinned) group.dataset.remuPinned = "1";
        applyConversationTabColors(group, deco, activeProjectStyle, this.settings.showStickersOnTabs, this.isDark);

        // The active strip item is pane-local. Never revive a closed, moved, or archived branch.
        const last = this.lastActiveStripItem.get(branchStripKey(rid));
        const target = this.settings.enableSquadBar && !isCurrent && last &&
          entry.memberThreadIds.includes(last) && this.openedSubTabs.get(rid)?.has(last) &&
          !this.index.isArchived(last) ? last : rid;
        const tabKey = `${leaf.id}:thread:${rid}`;
        const tab = this.makeTabButton(tabKey, title, isCurrent, !isPinned);
        if (target !== rid) {
          const branchTitle = this.index.sessions.get(target)?.title || this.index.tree.nodes[target]?.title;
          if (branchTitle) {
            const hint = tr(this.locale, "resumeSubthread", { title: branchTitle });
            tab.setAttribute("aria-description", hint);
          }
        }
        tab.className = "remu-thread-select";
        tab.dataset.remuFocus = `conversation:${rid}`;
        group.append(tab);
        if (customIcon) {
          tab.append(createIconTileElement(customIcon, { size: 16, shape: "circle", isDark: this.isDark }));
        } else if (this.tabActivity.harnessId(rid) || sess?.harnessId || node?.harnessId || sess?.harnessIconUrl || sess?.harnessIconSvg) {
          tab.append(this.buildHarnessBadge(rid, sess?.harnessId || node?.harnessId, 16));
        } else {
          tab.append(createUiIconSvg("chat", 15));
        }

        if (!isPinned) {
          tab.append(this.makeTabLabel(title));

          if (this.settings.showStickersOnTabs && deco?.sticker) {
            const st = document.createElement("span");
            st.className = "remu-tab-sticker";
            st.textContent = deco.sticker;
            tab.append(st);
          }
        }
        // Build the list on demand for both the picker and the existing right-click menu.
        const subthreadItems = (showHarness = true): ContextMenuListItem[] => {
          const opened = this.openedSubTabs.get(rid);
          return descendants.map(({ id }) => {
            const session = this.index.sessions.get(id);
            const child = this.index.tree.nodes[id];
            return {
              label: session?.title || child?.title || id.slice(0, 10),
              iconEl: showHarness || this.settings.threadIcons[id]
                ? this.makeMiniThreadIcon(id, session?.harnessId || child?.harnessId)
                : undefined,
              status: this.conversationTabThreadStatus(id) || this.sessionStatus(id) ||
                (session?.awaitingSubthreads ? "awaiting-subs" : ""),
              checked: opened?.has(id) || id === activeTid,
              current: id === activeTid,
              action: "add-subthread-tab",
              dataId: id,
              run: () => this.navigatePaneToThread(leaf.id, activeProjTab.projectKey, id),
            };
          });
        };

        if (descendants.length > 0) {
          const trigger = document.createElement("button");
          trigger.type = "button";
          trigger.className = "remu-thread-subcount";
          trigger.dataset.remuFocus = `picker:${rid}`;
          trigger.setAttribute("aria-haspopup", "menu");
          trigger.setAttribute("aria-expanded", "false");
          const count = document.createElement("span");
          count.textContent = String(descendants.length);
          trigger.append(createUiIconSvg("branches", 14), count, createUiIconSvg("chevronDown", 10));
          trigger.addEventListener("keydown", (event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              trigger.click();
            }
          });
          trigger.addEventListener("click", () => {
            this.lastTabClick = null;
            if (this.branchTrigger === trigger) {
              this.closeContextMenu(true);
              return;
            }
            const items = subthreadItems(false);
            // Only the picker prioritizes requests for input. Open tabs retain their positions.
            items.sort((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting"));
            const main: ContextMenuListItem = {
              label: tr(this.locale, "squadMain"),
              current: activeTid === rid,
              dataId: rid,
              action: "open-main-thread",
              run: () => this.navigatePaneToThread(leaf.id, activeProjTab.projectKey, rid),
            };
            const meta = tr(this.locale, "openedSubthreads", {
              open: items.filter((item) => item.checked).length,
              total: items.length,
            });
            const rect = trigger.getBoundingClientRect();
            this.openContextMenu(rect.left, rect.bottom + 4, [
              { kind: "header", label: tr(this.locale, "subtabRowLabel"), meta },
              { kind: "list", items: [main, ...items] },
            ], trigger);
          });
          group.append(trigger);
        }

        this.updateBadge(tabKey, indicators);
        const closeRootGroup = (): void => {
          const next = adjacentTab(this.orderThreads(leaf.id, activeProjTab, rel).orderedThreadEntries, rid);
          this.handleCloseThreadTab(
            leaf.id, activeProjTab.projectKey, entry.memberThreadIds,
            next?.data.rootEntry.memberThreadIds[0],
            adjacentTab(this.orderProjects(leaf), activeProjTab.projectKey)?.key,
          );
        };

        tab.addEventListener("pointerdown", (e) => {
          if (e.button !== 0) return;
          if (e.pointerType === "mouse") e.preventDefault();
          if (e.altKey) {
            e.stopPropagation();
            this.callbacks.onCustomizeThread(rid, activeProjTab.projectKey);
            return;
          }
          this.beginTabDrag(e, {
            kind: "thread",
            fromPaneId: leaf.id,
            projectKey: activeProjTab.projectKey,
            threadId: rid,
            label: title,
          });
        });

        tab.addEventListener("click", (e) => {
          if (this.ignoreTabClick(e)) return;
          if (!isPinned && this.consumeTabDoubleClick("thread", leaf.id, rid, e.detail)) {
            closeRootGroup();
            return;
          }
          this.navigatePaneToThread(leaf.id, activeProjTab.projectKey, target);
        });

        tab.addEventListener("auxclick", (e) => {
          if (e.button === 1 && !isPinned) {
            e.preventDefault();
            closeRootGroup();
          }
        });

        group.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const entries: ContextMenuEntry[] = [
            {
              kind: "action",
              label: tr(this.locale, isPinned ? "unpinThreadTab" : "pinThreadTab"),
              icon: "pin",
              action: isPinned ? "unpin-thread" : "pin-thread",
              run: () => this.callbacks.onTogglePinThread(rid),
            },
            { kind: "sep" },
          ];
          if (descendants.length > 0) {
            entries.push({ kind: "header", label: tr(this.locale, "tabMenuSubthreads") });
            entries.push({ kind: "list", items: subthreadItems() });
            entries.push({ kind: "sep" });
          } else {
            // Remote conversation whose sub-threads are still collapsed in native sidebar DOM: offer 1-click load!
            const escapedRid = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(rid) : rid;
            const summaryBtn = document.querySelector<HTMLElement>(
              `[data-cx-region="sidebar"] [data-thread-branch="${escapedRid}"] [data-thread-summary]`,
            );
            const m = summaryBtn?.textContent?.match(/\d+/);
            const remoteSubCount = m ? Number.parseInt(m[0], 10) : 0;
            if (summaryBtn && remoteSubCount > 0) {
              entries.push({
                kind: "action",
                label: tr(this.locale, "tabMenuLoadSubthreads", { count: remoteSubCount }),
                icon: "branch",
                action: "load-subthreads",
                accent: true,
                run: () => {
                  summaryBtn.click();
                  this.navigatePaneToThread(leaf.id, activeProjTab.projectKey, rid);
                },
              });
              entries.push({ kind: "sep" });
            }
          }

          entries.push(
            {
              kind: "action",
              label: tr(this.locale, "renameThread"),
              icon: "edit",
              action: "rename-thread",
              run: () => this.callbacks.onRenameThread(rid),
            },
            {
              kind: "action",
              label: tr(this.locale, "threadAppearance"),
              icon: "palette",
              action: "customize-thread",
              run: () => this.callbacks.onCustomizeThread(rid, activeProjTab.projectKey),
            },
            { kind: "sep" },
            {
              kind: "action",
              label: tr(this.locale, "popOutToFloating"),
              action: "pop-out",
              run: () => this.handlePopOutThreadToFloating(leaf.id, activeProjTab.projectKey, rid, false),
            },
            {
              kind: "action",
              label: tr(this.locale, "popOutAndPin"),
              action: "pop-out-pin",
              run: () => this.handlePopOutThreadToFloating(leaf.id, activeProjTab.projectKey, rid, true),
            },
            {
              kind: "action",
              label: tr(this.locale, "openInSplitRight"),
              action: "split-right",
              run: () => this.handleSplitWithThread(leaf.id, "right", activeProjTab.projectKey, rid),
            },
            {
              kind: "action",
              label: tr(this.locale, "openInSplitDown"),
              action: "split-down",
              run: () => this.handleSplitWithThread(leaf.id, "bottom", activeProjTab.projectKey, rid),
            },
            { kind: "sep" },
            {
              kind: "action",
              label: tr(this.locale, "closeTab"),
              action: "close-tab",
              run: closeRootGroup,
            },
          );

          if (rootEntries.length > 1) {
            entries.push({
              kind: "action",
              label: tr(this.locale, "closeOtherTabs"),
              action: "close-other-tabs",
              run: () => {
                const before = getActiveThreadOfLeaf(findLeaf(this.state.root, leaf.id));
                this.state = closeOtherThreadsInProject(
                  this.state,
                  leaf.id,
                  activeProjTab.projectKey,
                  rid,
                );
                this.finishTabClose(leaf.id, before);
              },
            });
          }

          this.openContextMenu(e.clientX, e.clientY, entries);
        });

        if (isPinned) {
          threadPinnedList.append(group);
        } else {
          threadList.append(group);
        }
      }
    }

    // Segmented status sort toggle button for Row 2 Conversation Tabs
    const sortThreadBtn = document.createElement("button");
    sortThreadBtn.type = "button";
    sortThreadBtn.className = `remu-strip-sort-btn${threadSegmented ? " is-active" : ""}`;
    sortThreadBtn.dataset.remuSortRow = "threads";
    sortThreadBtn.setAttribute("aria-pressed", String(threadSegmented));
    const sortThreadTip = tr(
      this.locale,
      threadSegmented ? "sortThreadsRestore" : "sortThreadsByStatus",
    );
    sortThreadBtn.title = sortThreadTip;
    sortThreadBtn.setAttribute("aria-label", sortThreadTip);
    sortThreadBtn.append(createUiIconSvg("sortSegments", 13));
    sortThreadBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.callbacks.onToggleSortThreads();
    });

    const addThreadBtn = this.stripButton(scoped ? "newProjectChat" : "chooseChatProject", (anchor) => {
      if (scoped) this.startProjectChat(anchor, leaf.id, projectKey);
      else this.openProjectPickerPopover(anchor, leaf.id, true);
    }, false, projectName);
    const pickThreadBtn = this.stripButton("openThreadMenu", (anchor) =>
      this.openThreadPickerPopover(anchor, leaf.id, projectKey), true);

    if (drafting) {
      const draft = document.createElement("div");
      draft.className = "remu-thread-tab is-active";
      draft.dataset.remuDraft = "";
      const select = document.createElement("button");
      select.type = "button";
      select.className = "remu-thread-select";
      select.setAttribute("role", "tab");
      select.setAttribute("aria-selected", "true");
      select.title = `${addThreadBtn.title} · ${tr(this.locale, "tabDoubleClickCloseHint")}`;
      select.append(this.makeTabLabel(tr(this.locale, "newChat") + " · " + projectName));
      draft.append(select);
      const close = () => this.closeDraft(leaf.id);
      draft.addEventListener("click", (e) => {
        if (!this.ignoreTabClick(e) && this.consumeTabDoubleClick("draft", leaf.id, projectKey, e.detail)) close();
      });
      draft.addEventListener("auxclick", (e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        close();
      });
      draft.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openContextMenu(e.clientX, e.clientY, [
          { kind: "action", label: tr(this.locale, "closeTab"), action: "close-tab", run: close },
        ]);
      });
      applyConversationTabColors(draft, undefined, activeProjectStyle, this.settings.showStickersOnTabs, this.isDark);
      threadList.prepend(draft);
    }

    if (threadPinnedList.childElementCount > 0) {
      threadList.classList.add("has-pinned-sibling");
      this.enableWheelScroll(threadPinnedList, `${threadStripKey}:pinned`);
      threadRow.append(threadPinnedList);
      if (threadPinnedDivider) {
        if (threadSegmented) threadPinnedDivider.classList.add("is-segmented");
        threadRow.append(threadPinnedDivider);
      }
    }
    threadRow.append(threadList, sortThreadBtn, addThreadBtn, pickThreadBtn);
    if (opts.shared) threadRow.append(actions);
    wrap.append(threadRow);

    // ── ROW 3: Keep Main reachable while open branches scroll independently ──
    if (hasSubRow && activeProjTab && activeRootId) {
      const subRow = document.createElement("div");
      subRow.className = "remu-subthread-row";
      subRow.dataset.remuSubthreadRow = "1";
      subRow.setAttribute("role", "tablist");
      subRow.setAttribute("aria-label", tr(this.locale, "subtabRowLabel"));

      const subList = document.createElement("div");
      subList.className = "remu-tab-strip remu-subthread-strip";
      this.enableWheelScroll(subList, branchStripKey(activeRootId));

      for (const member of subMembers) {
        const mainLabel = tr(this.locale, "squadMain");
        const name = member.isRoot ? `${mainLabel} · ${member.title}` : member.title;
        const tabKey = `${leaf.id}:sub:${member.id}`;
        const subTab = this.makeTabButton(tabKey, name, member.isCurrent, !member.isRoot);
        subTab.className = `remu-sub-tab ${member.isCurrent ? "is-active" : ""} ${member.isRoot ? "is-root" : ""}`;
        subTab.dataset.remuThreadId = member.id;
        subTab.dataset.remuFocus = `branch:${member.id}`;
        subTab.dataset.remuSubDepth = String(member.depth);
        if (!member.isRoot) {
          subTab.append(createUiIconSvg(member.depth > 1 ? "branches" : "branch", 14, "remu-sub-depth-glyph"));
        }
        subTab.append(this.makeTabLabel(member.isRoot ? mainLabel : member.title));
        this.updateBadge(tabKey, { labelStatus: member.status });

        const deco = this.settings.threadDecorations[member.id];
        if (!member.isRoot && this.settings.showStickersOnTabs && deco?.sticker) {
          const sticker = document.createElement("span");
          sticker.className = "remu-tab-sticker";
          sticker.textContent = deco.sticker;
          subTab.append(sticker);
        }

        const closeBranch = (): void => {
          this.handleCloseSubTab(leaf.id, activeProjTab.projectKey, activeRootId, member.id, member.isCurrent);
        };

        // Support VS Code drag-to-split / cross-pane move directly from Row 3 sub-thread tabs!
        subTab.addEventListener("pointerdown", (e) => {
          if (e.button !== 0) return;
          if (e.pointerType === "mouse") e.preventDefault();
          if (e.altKey) {
            e.stopPropagation();
            this.callbacks.onCustomizeThread(member.id, activeProjTab.projectKey);
            return;
          }
          this.beginTabDrag(e, {
            kind: "thread",
            fromPaneId: leaf.id,
            projectKey: activeProjTab.projectKey,
            threadId: member.id,
            label: member.title,
          });
        });

        subTab.addEventListener("click", (e) => {
          if (this.ignoreTabClick(e)) return;
          if (!member.isRoot && this.consumeTabDoubleClick("sub", leaf.id, member.id, e.detail)) {
            closeBranch();
            return;
          }
          this.navigatePaneToThread(leaf.id, activeProjTab.projectKey, member.id);
        });

        subTab.addEventListener("auxclick", (e) => {
          if (e.button === 1 && !member.isRoot) {
            e.preventDefault();
            closeBranch();
          }
        });

        subTab.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const subEntries: ContextMenuEntry[] = [
            {
              kind: "action",
              label: tr(this.locale, "renameThread"),
              icon: "edit",
              action: "rename-thread",
              run: () => this.callbacks.onRenameThread(member.id),
            },
            {
              kind: "action",
              label: tr(this.locale, "threadAppearance"),
              icon: "palette",
              action: "customize-thread",
              run: () => this.callbacks.onCustomizeThread(member.id, activeProjTab.projectKey),
            },
            { kind: "sep" },
            {
              kind: "action",
              label: tr(this.locale, "popOutToFloating"),
              action: "pop-out",
              run: () =>
                this.callbacks.openThreadFloating(member.id, {
                  pinned: false,
                  isSubthread: !member.isRoot,
                }),
            },
            {
              kind: "action",
              label: tr(this.locale, "popOutAndPin"),
              action: "pop-out-pin",
              run: () =>
                this.callbacks.openThreadFloating(member.id, {
                  pinned: true,
                  isSubthread: !member.isRoot,
                }),
            },
            {
              kind: "action",
              label: tr(this.locale, "openInSplitRight"),
              action: "split-right",
              run: () =>
                this.handleSplitWithThread(leaf.id, "right", activeProjTab.projectKey, member.id),
            },
            {
              kind: "action",
              label: tr(this.locale, "openInSplitDown"),
              action: "split-down",
              run: () =>
                this.handleSplitWithThread(leaf.id, "bottom", activeProjTab.projectKey, member.id),
            },
          ];
          if (!member.isRoot) {
            subEntries.push(
              { kind: "sep" },
              {
                kind: "action",
                label: tr(this.locale, "closeSubtab"),
                action: "close-subtab",
                run: closeBranch,
              },
            );
          }
          this.openContextMenu(e.clientX, e.clientY, subEntries);
        });

        if (member.isRoot) subRow.append(subTab);
        else subList.append(subTab);
      }

      subRow.append(subList);
      wrap.append(subRow);
      this.restoreStripScroll(subList, branchStripKey(activeRootId), activeTid ?? "");
    }

    this.restoreStripScroll(threadPinnedList, `${threadStripKey}:pinned`, activeRootId ?? "");
    this.restoreStripScroll(threadList, threadStripKey, drafting ? "draft" : activeRootId ?? "");

    // A render replaces the header. Keep keyboard focus in this pane without stealing it from the editor.
    const focused = document.activeElement;
    const previous = focused?.closest<HTMLElement>(".remu-tabs-chrome");
    if (focused instanceof HTMLButtonElement && previous?.dataset.remuHeaderPane === leaf.id) {
      const focusKey = previous.dataset.remuActiveThread === wrap.dataset.remuActiveThread
        ? focused.dataset.remuFocus : undefined;
      const target = focused.closest(".remu-proj-row") ? ".remu-proj-tab.is-active .remu-proj-select"
        : focused.closest(".remu-subthread-row") || focused.matches(".remu-thread-subcount")
          ? ".remu-sub-tab.is-active" : ".remu-thread-tab.is-active .remu-thread-select";
      requestAnimationFrame(() => {
        if (!wrap.isConnected || document.activeElement !== document.body) return;
        const sameButton = focusKey && wrap.querySelector<HTMLButtonElement>(`[data-remu-focus="${CSS.escape(focusKey)}"]`);
        const button = sameButton || wrap.querySelector<HTMLButtonElement>(target) ||
          wrap.querySelector<HTMLButtonElement>(".remu-thread-tab.is-active .remu-thread-select");
        button?.focus({ preventScroll: true });
      });
    }

    return wrap;
  }

  private renderQuickSplitPicker(leaf: PaneLeafNode): HTMLElement {
    const box = document.createElement("div");
    box.className = "remu-empty-pane-picker";

    const heading = document.createElement("div");
    heading.className = "remu-picker-heading";
    heading.textContent = tr(this.locale, "pickToOpen");

    const search = document.createElement("input");
    search.type = "search";
    search.className = "remu-text-input remu-picker-search";
    search.placeholder = tr(this.locale, "searchProjectsOrThreads");

    const list = document.createElement("div");
    list.className = "remu-picker-list";

    const renderList = (): void => {
      list.replaceChildren();
      const q = search.value.trim().toLowerCase();
      const projects = [...this.index.projects.values()];
      let count = 0;

      for (const proj of projects) {
        const matchingSessions = proj.sessionIds
          .filter((id) => !this.index.isArchived(id))
          .map((id) => this.index.sessions.get(id))
          .filter((s): s is IndexedSession => {
            if (!s) return false;
            if (!q) return true;
            return (
              s.title.toLowerCase().includes(q) || proj.label.toLowerCase().includes(q)
            );
          })
          .slice(0, 8);

        if (matchingSessions.length === 0) continue;

        const groupHead = document.createElement("div");
        groupHead.className = "remu-picker-group-head";
        const iconStyle = this.callbacks.resolveProjectIcon(proj.key);
        if (iconStyle) {
          groupHead.append(createIconTileElement(iconStyle, { size: 16, shape: "squircle", isDark: this.isDark }));
        }
        const gLabel = document.createElement("span");
        const hostDisp = this.resolveHostLabel(proj.hostName);
        gLabel.textContent = hostDisp ? `${proj.label} · ${hostDisp}` : proj.label;
        groupHead.append(gLabel);
        list.append(groupHead);

        for (const sess of matchingSessions) {
          count += 1;
          const item = document.createElement("button");
          item.type = "button";
          item.className = "remu-picker-item";
          const tIcon = this.settings.threadIcons[sess.id];
          if (tIcon) {
            item.append(createIconTileElement(tIcon, { size: 16, shape: "circle", isDark: this.isDark }));
          }
          const lbl = document.createElement("span");
          lbl.className = "remu-picker-item-title";
          lbl.textContent = sess.title || tr(this.locale, "untitledThread");
          item.append(lbl);
          if (sess.status) {
            const dot = document.createElement("span");
            dot.className = `remu-status-dot is-${sess.status}`;
            item.append(dot);
          }
          item.addEventListener("click", () => {
            this.navigatePaneToThread(leaf.id, proj.key, sess.id);
          });
          list.append(item);
        }
      }

      if (count === 0) {
        const empty = document.createElement("div");
        empty.className = "remu-picker-empty";
        empty.textContent = tr(this.locale, "noMatchingItems");
        list.append(empty);
      }
    };

    search.addEventListener("input", renderList);
    renderList();

    box.append(heading, search, list);
    return box;
  }

  private hasArchivedNotOpenableToast(doc: Document): boolean {
    const candidates = doc.querySelectorAll<HTMLElement>(
      '[role="status"], [role="alert"], [data-sonner-toast], [class*="toast"], [class*="Toast"]',
    );
    for (const el of candidates) {
      if (el.closest(".remu-overlay-root, .remu-modal-host")) continue;
      const txt = el.textContent?.trim() ?? "";
      if (!txt || txt.length > 260) continue;
      if (/(?:已归档.*(?:无法|取消归档)|archived.*(?:cannot|unable|unarchive))/i.test(txt)) {
        return true;
      }
    }
    return false;
  }

  private pruneArchivedOpenedSubTabs(): boolean {
    let changed = false;
    for (const [rootId, subSet] of [...this.openedSubTabs.entries()]) {
      if (this.index.isArchived(rootId)) {
        this.openedSubTabs.delete(rootId);
        changed = true;
        continue;
      }
      for (const sid of [...subSet]) {
        if (this.index.isArchived(sid)) {
          subSet.delete(sid);
          changed = true;
        }
      }
      if (subSet.size === 0) {
        this.openedSubTabs.delete(rootId);
        changed = true;
      }
    }
    if (changed) this.saveOpenedSubTabs();
    return changed;
  }

  private openNativeThreadGuarded(paneId: string, projectKey: string, threadId: string): void {
    if (!threadId || this.index.isArchived(threadId)) return;
    this.pendingClosedSessions.delete(threadId);
    this.lastNativeSyncedId = threadId;
    this.lastAttemptedNativeOpen = {
      paneId,
      projectKey,
      threadId,
      at: Date.now(),
    };
    this.callbacks.openNativeThread(threadId);
  }

  private showHistory(paneId: string, projectKey: string): void {
    this.callbacks.onProjectHistory(
      projectKey,
      paneId === this.state.primaryPaneId ? undefined : (id) => this.navigatePaneToThread(paneId, projectKey, id),
    );
  }

  private navigatePaneToThread(paneId: string, projectKey: string, threadId: string): void {
    if (!threadId || this.index.isArchived(threadId)) {
      const pruned = pruneThreadsFromWorkspaceState(this.state, (tid) => this.index.isArchived(tid));
      if (pruned !== this.state) {
        this.state = pruned;
        this.saveState();
        this.forceRender = true;
        this.renderCurrent();
      }
      return;
    }
    // Suppress stale native echoes after close, but never suppress an explicit reopen.
    if (this.recentlyClosedSubTab?.id === threadId) this.recentlyClosedSubTab = null;
    this.draftProjects.delete(paneId);
    this.recordOpenedSubTab(threadId);
    this.state = openThreadInPane(this.state, paneId, { projectKey, threadId });
    this.saveState();
    this.forceRender = true;
    if (paneId === this.state.primaryPaneId) {
      this.openNativeThreadGuarded(paneId, projectKey, threadId);
    } else {
      const existing = this.iframes.get(paneId);
      if (existing && existing.ready) {
        this.postNavigateToIframe(paneId, existing, threadId);
      }
    }
    this.renderCurrent();
  }

  private handleSelectProjectTab(paneId: string, projectKey: string, anchor: HTMLElement): void {
    // Prune any newly archived threads first so switching projects NEVER targets an archived thread.
    const pruned = pruneThreadsFromWorkspaceState(this.state, (tid) => this.index.isArchived(tid));
    if (pruned !== this.state) {
      this.state = pruned;
    }
    const proj = this.index.projects.get(projectKey);
    const liveSeedIds = (proj?.sessionIds ?? []).filter((id) => !this.index.isArchived(id) && !this.index.sessions.get(id)?.isBlank);
    const existing = findLeaf(this.state.root, paneId)?.projects.find((p) => p.projectKey === projectKey);
    if (!existing?.threadIds.length && !liveSeedIds.length && projectKey !== UNGROUPED_PROJECT_KEY) {
      this.startProjectChat(anchor, paneId, projectKey);
      return;
    }
    this.draftProjects.delete(paneId);
    this.state = openProjectInPane(this.state, paneId, projectKey, liveSeedIds);
    const leaf = findLeaf(this.state.root, paneId);
    let activeTid = getActiveThreadOfLeaf(leaf);
    if (activeTid && this.index.isArchived(activeTid)) {
      this.state = closeThreadInPane(this.state, paneId, projectKey, activeTid);
      activeTid = liveSeedIds[0];
      if (activeTid) {
        this.state = openThreadInPane(this.state, paneId, { projectKey, threadId: activeTid });
      }
    }
    this.saveState();
    this.forceRender = true;
    if (activeTid && !this.index.isArchived(activeTid)) {
      if (paneId === this.state.primaryPaneId) {
        this.openNativeThreadGuarded(paneId, projectKey, activeTid);
      } else {
        const entry = this.iframes.get(paneId);
        if (entry?.ready) this.postNavigateToIframe(paneId, entry, activeTid);
      }
    }
    this.renderCurrent();
  }

  private handleCloseThreadTab(
    paneId: string, projectKey: string, threadIds: readonly string[], nextThreadId?: string, nextProjectKey?: string,
  ): void {
    const before = getActiveThreadOfLeaf(findLeaf(this.state.root, paneId));
    this.state = closeThreadGroupInPane(this.state, paneId, projectKey, threadIds, {
      nextThreadId, nextProjectKey, keepProject: this.draftProjects.get(paneId) === projectKey,
    });
    this.finishTabClose(paneId, before);
  }

  private handleCloseProjectTab(paneId: string, projectKey: string, nextProjectKey?: string): void {
    const before = getActiveThreadOfLeaf(findLeaf(this.state.root, paneId));
    this.state = closeProjectInPane(this.state, paneId, projectKey, nextProjectKey);
    if (this.draftProjects.get(paneId) === projectKey) this.closeDraft(paneId);
    else this.finishTabClose(paneId, before);
  }

  private closeDraft(paneId: string): void {
    if (this.draftProjects.delete(paneId)) this.finishTabClose(paneId, null);
  }

  // null identifies a project draft. undefined means there was no active conversation.
  private finishTabClose(paneId: string, before: string | null | undefined): void {
    this.lastTabClick = null;
    const leaf = findLeaf(this.state.root, paneId);
    const after = getActiveThreadOfLeaf(leaf);
    this.saveState();
    this.forceRender = true;
    if (after !== before && !this.draftProjects.has(paneId)) {
      if (paneId === this.state.primaryPaneId) {
        if (before !== undefined) this.pendingClosedSessions.add(before);
        this.closeSyncDeadline = Date.now() + 2500;
        if (after) {
          this.openNativeThreadGuarded(paneId, leaf?.activeProjectKey ?? UNGROUPED_PROJECT_KEY, after);
        } else {
          // A blank composer leaves the old conversation intact, even if a turn is running.
          this.lastAttemptedNativeOpen = null;
          this.lastNativeSyncedId = "";
          const newChat = document.querySelector<HTMLButtonElement>(
            'button[data-phone-new-session], [data-cx-region="sidebar"] button[class*="newSession"]:not([data-row-key] *)',
          );
          newChat?.click();
        }
      } else {
        const entry = this.iframes.get(paneId);
        // Let ensureSecondaryIframe navigate once, or show the empty pane picker.
        if (entry && after) entry.currentSessionId = undefined;
        if (entry && !after) {
          entry.wrapper.remove();
          this.iframes.delete(paneId);
        }
      }
    }
    this.renderCurrent();
  }

  private handleSplitAction(paneId: string, edge: "right" | "bottom"): void {
    // Open a clean empty split pane (with Quick Picker!) so user can immediately choose any project/thread.
    const result = splitPane(this.state, paneId, edge);
    this.state = result.state;
    this.saveState();
    this.forceRender = true;
    this.renderCurrent();
  }

  private handleSplitWithThread(
    paneId: string,
    edge: "right" | "bottom",
    projectKey: string,
    threadId: string,
  ): void {
    this.recordOpenedSubTab(threadId);
    const result = splitPane(this.state, paneId, edge, { projectKey, threadId });
    this.state = result.state;
    const source = findLeaf(this.state.root, paneId);
    const project = source?.projects.find(p => p.projectKey === projectKey);
    if (result.newPaneId && source && project && getActiveThreadOfLeaf(source) === threadId) {
      const rel = buildThreadRelations(this.index.tree);
      const root = rel.rootOf(threadId);
      const adjacent = adjacentTab(this.orderThreads(paneId, project, rel).orderedThreadEntries, root);
      const next = root === threadId ? adjacent?.data.rootEntry.memberThreadIds[0] : root;
      if (next && !this.index.isArchived(next)) {
        this.navigatePaneToThread(paneId, projectKey, next);
        return;
      }
    }
    this.saveState();
    this.forceRender = true;
    this.renderCurrent();
  }

  private handleSplitWithProject(
    paneId: string,
    edge: "right" | "bottom",
    projectKey: string,
    threadIds: readonly string[],
    activeThreadId?: string,
  ): void {
    const result = splitPane(this.state, paneId, edge, {
      project: { projectKey, threadIds: [...threadIds], activeThreadId: activeThreadId ?? threadIds[0] },
    });
    this.state = result.state;
    this.saveState();
    this.forceRender = true;
    this.renderCurrent();
  }

  private handleClosePane(paneId: string): void {
    const prevPrimary = this.state.primaryPaneId;
    this.draftProjects.delete(paneId);
    this.state = closePane(this.state, paneId);
    this.saveState();
    this.forceRender = true;
    if (this.state.primaryPaneId !== prevPrimary) {
      const primaryLeaf = findLeaf(this.state.root, this.state.primaryPaneId);
      const nextPrimaryThread = getActiveThreadOfLeaf(primaryLeaf);
      if (nextPrimaryThread && !this.index.isArchived(nextPrimaryThread)) {
        this.openNativeThreadGuarded(
          this.state.primaryPaneId,
          primaryLeaf?.activeProjectKey ?? UNGROUPED_PROJECT_KEY,
          nextPrimaryThread,
        );
      }
    }
    this.renderCurrent();
  }

  private stripButton(key: string, run: (anchor: HTMLButtonElement) => void, picker = false, name = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "remu-strip-add-btn";
    button.title = tr(this.locale, key, { name });
    button.setAttribute("aria-label", button.title);
    if (picker) button.setAttribute("aria-haspopup", "dialog");
    button.append(createUiIconSvg(picker ? "chevronDown" : "plus", picker ? 12 : 14));
    button.addEventListener("click", (e) => {
      e.stopPropagation();
      this.closePopover();
      run(button);
    });
    return button;
  }

  private showStripNotice(anchor: HTMLElement, key: string): void {
    const pop = document.createElement("div");
    pop.className = "remu-popover";
    pop.setAttribute("role", "status");
    pop.textContent = tr(this.locale, key);
    this.mountPopover(pop, anchor);
  }

  private async startProjectChat(anchor: HTMLElement, paneId: string, projectKey: string): Promise<void> {
    const entry = this.iframes.get(paneId);
    const doc = paneId === this.state.primaryPaneId ? document : entry?.iframe.contentDocument;
    if (!doc || projectKey === UNGROUPED_PROJECT_KEY || !(await this.callbacks.onNewChatInProject(projectKey, doc, this.abort.signal))) {
      if (this.abort.signal.aborted) return;
      this.showStripNotice(anchor, "chatUnavailable");
      return;
    }
    if (entry) {
      entry.bootTargetSessionId = undefined;
      entry.pendingSessionId = undefined;
    } else {
      this.lastAttemptedNativeOpen = null;
      this.pendingClosedSessions.delete(null);
    }
    this.activateDraft(paneId, projectKey);
    this.renderCurrent();
  }

  private activateDraft(paneId: string, projectKey: string): void {
    this.draftProjects.set(paneId, projectKey);
    this.state = openProjectInPane(this.state, paneId, projectKey);
    this.saveState();
    this.forceRender = true;
  }

  private openProjectPickerPopover(anchor: HTMLElement, paneId: string, startChat = false): void {
    this.closePopover();
    if (!this.overlayMount) return;

    const controller = new AbortController();
    let catalog: ProjectCatalog | undefined;
    let pending: string | undefined = tr(this.locale, "checkingProjects");
    const { pop, search, refresh } = createTabPicker({
      anchor,
      close: () => this.closePopover(),
      placeholder: tr(this.locale, "searchProjects"),
      empty: tr(this.locale, "noMatchingProjects"),
      noMatches: tr(this.locale, "noMatchingProjects"),
      pendingMessage: () => pending,
      items: () => pickerProjects(this.index.projects, catalog).map((project) => ({
        key: project.key,
        label: project.label,
        meta: this.resolveHostLabel(project.hostName),
        alias: project.hostName,
        icon: () => {
          const style = this.callbacks.resolveProjectIcon(project.key);
          return style && createIconTileElement(style, { size: 17, shape: "squircle", isDark: this.isDark });
        },
        select: () => {
          if (startChat) this.startProjectChat(anchor, paneId, project.key);
          else this.handleSelectProjectTab(paneId, project.key, anchor);
        },
      })),
    });
    this.tabPicker = { refresh, controller };
    this.mountPopover(pop, anchor);
    search.focus({ preventScroll: true });
    void readProjectCatalog(controller.signal).then((snapshot) => {
      catalog = snapshot;
      pending = undefined;
    }, () => {
      pending = tr(this.locale, "projectCheckUnavailable");
    }).finally(() => {
      if (this.popoverEl === pop) refresh();
    });
  }

  private openThreadPickerPopover(anchor: HTMLElement, paneId: string, projectKey?: string): void {
    this.closePopover();
    if (!this.overlayMount) return;

    const scoped = projectKey && projectKey !== UNGROUPED_PROJECT_KEY;
    const candidates = () => pickerSessions(this.index, projectKey);
    const cached = candidates().filter((s) => s.cacheOnly).map((s) => s.id);
    const controller = new AbortController();
    let confirmed = new Set<string>();
    let pending = cached.length ? tr(this.locale, "checkingThreads") : undefined;
    const { pop, search, refresh } = createTabPicker({
      anchor,
      close: () => this.closePopover(),
      placeholder: tr(this.locale, projectKey ? "searchThreadTitles" : "searchAllThreads"),
      empty: tr(this.locale, projectKey ? "noProjectChats" : "noMatchingThreads"),
      noMatches: tr(this.locale, "noMatchingThreads"),
      pendingMessage: () => pending,
      initialLimit: scoped ? undefined : 30,
      items: () => candidates().filter((s) => !s.cacheOnly || confirmed.has(s.id)).map((session) => ({
        key: session.id,
        label: session.title || tr(this.locale, "untitledThread"),
        meta: !projectKey ? this.index.projects.get(session.projectKey)?.label : undefined,
        status: this.sessionStatus(session.id),
        icon: () => {
          const style = this.settings.threadIcons[session.id];
          return style && createIconTileElement(style, { size: 16, shape: "circle", isDark: this.isDark });
        },
        select: () => this.navigatePaneToThread(paneId, session.projectKey || projectKey || UNGROUPED_PROJECT_KEY, session.id),
      })),
    });
    // Keep the history action outside the listbox so Enter always selects a search result.
    if (scoped) {
      const history = document.createElement("button");
      history.type = "button";
      history.className = "remu-popover-item remu-popover-item-accent";
      history.textContent = tr(this.locale, "projectHistory");
      history.onclick = () => {
        this.closePopover();
        this.showHistory(paneId, projectKey);
      };
      pop.append(history);
    }

    this.tabPicker = { refresh, controller };
    this.mountPopover(pop, anchor);
    search.focus({ preventScroll: true });
    if (cached.length) {
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      void confirmCachedSessions(cached, controller.signal).then((ids) => {
        confirmed = ids;
        pending = undefined;
      }, () => {
        pending = tr(this.locale, "threadCheckUnavailable");
      }).finally(() => {
        window.clearTimeout(timeout);
        if (this.popoverEl === pop) refresh();
      });
    }
  }

  private openLayoutPresetPopover(anchor: HTMLElement): void {
    this.closePopover();
    if (!this.overlayMount) return;

    const presets: ReadonlyArray<readonly [LayoutPresetId, string, UiIconId]> = [
      ["single", tr(this.locale, "presetSingle"), "layoutSingle"],
      ["cols2", tr(this.locale, "presetCols2"), "layoutCols2"],
      ["rows2", tr(this.locale, "presetRows2"), "layoutRows2"],
      ["cols3", tr(this.locale, "presetCols3"), "layoutCols3"],
      ["left1Right2", tr(this.locale, "presetLeft1Right2"), "layoutLeft1Right2"],
      ["grid2x2", tr(this.locale, "presetGrid2x2"), "layoutGrid2x2"],
    ];

    const pop = document.createElement("div");
    pop.className = "remu-popover remu-popover-compact";
    for (const [id, label, iconId] of presets) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "remu-popover-item";
      const glyphSpan = document.createElement("span");
      glyphSpan.className = "remu-preset-glyph";
      glyphSpan.append(createUiIconSvg(iconId, 14));
      const sp = document.createElement("span");
      sp.className = "remu-popover-item-label";
      sp.textContent = label;
      btn.append(glyphSpan, sp);
      btn.addEventListener("click", () => {
        this.closePopover();
        this.state = applyLayoutPreset(this.state, id);
        this.saveState();
        this.forceRender = true;
        this.renderCurrent();
      });
      pop.append(btn);
    }

    if (collectLeaves(this.state.root).length > 1) {
      const sep = document.createElement("hr");
      sep.className = "remu-popover-sep";
      const eq = document.createElement("button");
      eq.type = "button";
      eq.className = "remu-popover-item";
      eq.textContent = tr(this.locale, "equalizePanes");
      eq.addEventListener("click", () => {
        this.closePopover();
        this.state = equalizeTree(this.state);
        this.saveState();
        this.forceRender = true;
        this.renderCurrent();
      });
      pop.append(sep, eq);
    }

    this.mountPopover(pop, anchor, "right");
  }

  private openThemePopover(anchor: HTMLElement): void {
    this.closePopover();
    if (!this.overlayMount) return;

    const pop = document.createElement("div");
    pop.className = "remu-popover remu-popover-compact";

    for (const theme of THEMES) {
      const swatch = this.isDark ? theme.previewDark : theme.previewLight;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `remu-popover-item ${this.settings.theme === theme.id ? "is-active" : ""}`;
      btn.innerHTML = `<span class="remu-theme-dot" style="background:${swatch.bg};border-color:${swatch.accent}"><i style="background:${swatch.accent}"></i></span><span class="remu-popover-item-label"></span>`;
      const sp = btn.querySelector<HTMLElement>(".remu-popover-item-label");
      if (sp) sp.textContent = theme.name[this.locale];
      if (theme.darkCraft) {
        const tag = document.createElement("span");
        tag.className = "remu-theme-pop-tag";
        tag.textContent = tr(this.locale, "themeDarkBadge");
        btn.append(tag);
      }
      btn.addEventListener("click", () => {
        this.closePopover();
        this.callbacks.onChangeTheme(theme.id);
      });
      pop.append(btn);
    }

    this.mountPopover(pop, anchor, "right");
  }

  private mountPopover(pop: HTMLElement, anchor: HTMLElement, align: "left" | "right" = "left"): void {
    if (!this.overlayMount) return;
    this.overlayMount.container.append(pop);
    this.popoverEl = pop;
    const rect = anchor.getBoundingClientRect();
    const pr = pop.getBoundingClientRect();
    const left =
      align === "right"
        ? Math.max(8, Math.min(rect.right - pr.width, window.innerWidth - pr.width - 8))
        : Math.max(8, Math.min(rect.left, window.innerWidth - pr.width - 8));
    // A picker may open with a single loading row and grow as cached titles are confirmed.
    const picker = pop.classList.contains("remu-tab-picker");
    const height = picker ? Math.max(pr.height, 180) : pr.height;
    const top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - height - 8));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    if (picker) pop.style.maxHeight = `calc(100dvh - ${Math.round(top) + 8}px)`;
  }

  private closePopover(): void {
    this.tabPicker?.controller.abort();
    this.tabPicker = null;
    this.popoverEl?.remove();
    this.popoverEl = null;
  }

  private collectProjectRootConversations(projectKey: string): Array<{
    id: string;
    title: string;
    harnessId?: string;
    status: TabStatusKind;
  }> {
    const out: Array<{ id: string; title: string; harnessId?: string; status: TabStatusKind }> = [];
    const seen = new Set<string>();
    const addCandidate = (id: string, fallbackMeta?: { title?: string; harnessId?: string }): void => {
      if (!id || seen.has(id)) return;
      // Exclude child sub-threads (shown in Row 2's right-click menu under their parent conversation).
      if (this.index.tree.parents[id]) return;
      if (this.index.isArchived(id)) return;
      seen.add(id);
      const sess = this.index.sessions.get(id);
      const node = this.index.tree.nodes[id];
      const title = sess?.title || node?.title || fallbackMeta?.title || tr(this.locale, "untitledThread");
      const harnessId = sess?.harnessId || node?.harnessId || fallbackMeta?.harnessId;
      let status: TabStatusKind =
        this.sessionStatus(id) ||
        (node?.status === "waiting" ? "waiting" : node?.status === "running" ? "running" : "");
      if (!status && sess?.awaitingSubthreads) status = "awaiting-subs";
      out.push({ id, title, harnessId, status });
    };

    if (projectKey === UNGROUPED_PROJECT_KEY) {
      for (const s of this.index.sessions.values()) {
        if (s.projectKey === UNGROUPED_PROJECT_KEY) addCandidate(s.id);
      }
      return out.slice(0, 40);
    }

    const isFallbackTarget = isUnclassifiedProjectKey(projectKey, this.index.projects);
    const proj = this.index.projects.get(projectKey);
    for (const sid of proj?.sessionIds ?? []) {
      const s = this.index.sessions.get(sid);
      if (isFallbackTarget && s && !isUnclassifiedProjectKey(s.projectKey, this.index.projects)) {
        continue;
      }
      addCandidate(sid);
    }
    for (const s of this.index.sessions.values()) {
      if (s.projectKey === projectKey) addCandidate(s.id);
    }
    for (const pack of this.settings.taskPacks) {
      if (pack.projectKey !== projectKey) continue;
      for (const sid of pack.sessionIds) {
        addCandidate(sid, pack.sessionMeta?.[sid]);
      }
    }
    return out.slice(0, 40);
  }

  private makeMiniThreadIcon(sessionId: string, harnessId?: string): HTMLElement | undefined {
    const customIcon = this.settings.threadIcons[sessionId];
    if (customIcon) {
      return createIconTileElement(customIcon, { size: 15, shape: "circle", isDark: this.isDark });
    }
    const sess = this.index?.sessions.get(sessionId);
    if (harnessId || sess?.harnessId || sess?.harnessIconUrl || sess?.harnessIconSvg) {
      return this.buildHarnessBadge(sessionId, harnessId, 13);
    }
    return undefined;
  }

  private openContextMenu(x: number, y: number, entries: ContextMenuEntry[], trigger?: HTMLButtonElement): void {
    this.closeContextMenu();
    if (!this.overlayMount || entries.length === 0) return;

    const menu = document.createElement("div");
    menu.className = "remu-context-menu";
    menu.setAttribute("role", "menu");
    if (trigger) {
      this.branchTrigger = trigger;
      trigger.setAttribute("aria-expanded", "true");
      menu.classList.add("remu-branch-picker");
      menu.setAttribute("aria-label", trigger.title);
      menu.addEventListener("keydown", (event) => this.moveFocus(event, menu, "button", true));
      menu.addEventListener("focusout", (event) => {
        if (event.relatedTarget instanceof Node && !menu.contains(event.relatedTarget) && event.relatedTarget !== trigger) {
          this.closeContextMenu();
        }
      });
    }

    for (const entry of entries) {
      if (entry.kind === "sep") {
        const sep = document.createElement("div");
        sep.className = "remu-ctx-sep";
        sep.setAttribute("role", "separator");
        menu.append(sep);
        continue;
      }
      if (entry.kind === "header") {
        const h = document.createElement("div");
        h.className = "remu-ctx-header";
        h.textContent = entry.label;
        if (entry.meta) {
          const meta = document.createElement("span");
          meta.textContent = entry.meta;
          h.append(meta);
        }
        menu.append(h);
        continue;
      }
      if (entry.kind === "list") {
        const listEl = document.createElement("div");
        listEl.className = "remu-ctx-scroll";
        if (entry.items.length === 0) {
          const empty = document.createElement("div");
          empty.className = "remu-ctx-empty";
          empty.textContent = entry.emptyLabel ?? tr(this.locale, "noMatchingItems");
          listEl.append(empty);
        } else {
          for (const item of entry.items) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `remu-ctx-list-item ${item.checked ? "is-checked" : ""}`;
            btn.setAttribute("role", "menuitem");
            btn.title = item.label;
            if (trigger) {
              btn.tabIndex = -1;
              if (item.current) btn.setAttribute("aria-current", "true");
            }
            if (item.action) btn.dataset.remuMenuAction = item.action;
            if (item.dataId) btn.dataset.remuMenuTargetId = item.dataId;

            if (item.iconEl) btn.append(item.iconEl);
            if (item.status && trigger) {
              btn.append(this.makeTabStatus(item.status));
              btn.title += ` · ${this.tabStatusLabel(item.status)}`;
              btn.setAttribute("aria-label", btn.title);
            } else if (item.status) {
              const dot = document.createElement("span");
              dot.className = `remu-status-dot is-${item.status}`;
              btn.append(dot);
            }
            const lbl = document.createElement("span");
            lbl.className = "remu-ctx-item-label";
            lbl.textContent = item.label;
            btn.append(lbl);
            if (item.badge) {
              const b = document.createElement("span");
              b.className = "remu-proj-count";
              b.textContent = item.badge;
              btn.append(b);
            }
            if (trigger && (item.status === "waiting" || (item.checked && !item.current))) {
              const meta = document.createElement("span");
              meta.className = "remu-popover-item-meta";
              meta.textContent = tr(this.locale, item.status === "waiting" ? "squadWaiting" : "tabAlreadyOpen");
              btn.append(meta);
            }
            if (trigger ? item.current : item.checked) {
              const chk = document.createElement("span");
              chk.className = "remu-ctx-check";
              chk.append(createUiIconSvg("check", 12));
              btn.append(chk);
            }
            btn.addEventListener("click", (event) => {
              this.closeContextMenu(event.detail === 0);
              item.run();
            });
            listEl.append(btn);
          }
        }
        menu.append(listEl);
        continue;
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      if (entry.action) btn.dataset.remuMenuAction = entry.action;
      if (entry.accent) btn.classList.add("remu-popover-item-accent");
      if (entry.icon) {
        const ic = document.createElement("span");
        ic.className = "remu-ctx-icon";
        ic.append(createUiIconSvg(entry.icon, 13));
        const tx = document.createElement("span");
        tx.textContent = entry.label;
        btn.append(ic, tx);
      } else {
        btn.textContent = entry.label;
      }
      btn.addEventListener("click", () => {
        this.closeContextMenu();
        entry.run();
      });
      menu.append(btn);
    }

    this.overlayMount.container.append(menu);
    this.contextMenuEl = menu;
    const mr = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(6, Math.min(x, window.innerWidth - mr.width - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(y, window.innerHeight - mr.height - 6))}px`;
    if (trigger) {
      const current = menu.querySelector(".remu-tab-status.is-waiting")?.closest("button") ??
        menu.querySelector<HTMLButtonElement>('[aria-current="true"]') ?? menu.querySelector("button");
      current?.focus({ preventScroll: true });
      current?.scrollIntoView({ block: "nearest" });
    }
  }

  private closeContextMenu(restoreFocus = false): void {
    const trigger = this.branchTrigger;
    this.branchTrigger = null;
    trigger?.setAttribute("aria-expanded", "false");
    this.contextMenuEl?.remove();
    this.contextMenuEl = null;
    if (restoreFocus) trigger?.focus({ preventScroll: true });
    if (trigger) requestAnimationFrame(() => this.renderCurrent());
  }

  // ── Drag-to-Split Interaction (Project Tabs & Conversation Tabs -> Any Pane Edge/Center) ──

  private beginTabDrag(event: PointerEvent, payload: DragPayload): void {
    this.activeDrag = {
      payload,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
  }

  private readonly onGlobalPointerMove = (event: PointerEvent): void => {
    if (!event.buttons && this.pressedHeaderPointer === event.pointerId) this.releaseHeaderPress(event);
    const drag = this.activeDrag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!(event.buttons & 1)) {
      this.finishTabDrag(true);
      return;
    }
    const dist = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (!drag.moved) {
      if (dist < 10) return;
      drag.moved = true;
      beginGlobalDragLock(this.dom);
      if (this.centerCol) safeMark(this.dom, this.centerCol, "dragging-split");
      this.createDragVisuals(drag.payload.label);
    }

    event.preventDefault();
    if (this.ghostEl) {
      this.ghostEl.style.transform = `translate(${Math.round(event.clientX + 12)}px, ${Math.round(event.clientY + 10)}px)`;
    }

    this.updateDropTargetAt(event.clientX, event.clientY);
  };

  private readonly releaseHeaderPress = (event: PointerEvent | FocusEvent): void => {
    if (this.pressedHeaderPointer === null) return;
    if ("pointerId" in event && event.pointerId !== this.pressedHeaderPointer) return;
    this.pressedHeaderPointer = null;
    if (this.pendingHeaderRefresh) requestAnimationFrame(() => this.renderCurrent());
  };

  private readonly onGlobalPointerUp = (event: PointerEvent): void => {
    if (!this.activeDrag || event.pointerId !== this.activeDrag.pointerId) return;
    this.finishTabDrag(true);
  };

  private createDragVisuals(label: string): void {
    if (!this.overlayMount) return;
    this.ghostEl?.remove();
    this.dropOverlayEl?.remove();

    const ghost = document.createElement("div");
    ghost.className = "remu-drag-ghost";
    ghost.textContent = label;
    this.overlayMount.container.append(ghost);
    this.ghostEl = ghost;

    const drop = document.createElement("div");
    drop.className = "remu-drop-zone-preview";
    drop.hidden = true;
    this.overlayMount.container.append(drop);
    this.dropOverlayEl = drop;
  }

  private updateDropTargetAt(clientX: number, clientY: number): void {
    const drag = this.activeDrag;
    if (!drag || !this.centerCol || !this.dropOverlayEl) return;

    interface PaneDropCandidate {
      paneId: string;
      paneRect: DOMRect;
      headerEl: HTMLElement | null;
      headerRect: DOMRect | null;
      bodyRect: DOMRect;
    }

    const candidates: PaneDropCandidate[] = [];
    if (this.splitMount && !this.splitMount.container.hidden && !this.state.maximizedPaneId) {
      for (const headerEl of this.splitMount.container.querySelectorAll<HTMLElement>(".remu-shared-projects")) {
        const paneId = headerEl.dataset.remuHeaderPane;
        if (!paneId) continue;
        const rect = headerEl.getBoundingClientRect();
        candidates.push({ paneId, paneRect: rect, headerEl, headerRect: rect, bodyRect: rect });
      }
      for (const paneEl of this.splitMount.container.querySelectorAll<HTMLElement>("[data-remu-pane-id]")) {
        const id = paneEl.dataset.remuPaneId;
        if (!id) continue;
        const paneRect = paneEl.getBoundingClientRect();
        const headerEl = paneEl.querySelector<HTMLElement>(".remu-tabs-chrome");
        const headerRect = headerEl ? headerEl.getBoundingClientRect() : null;
        const bodyEl = paneEl.querySelector<HTMLElement>(".remu-pane-body");
        const bodyRect = bodyEl ? bodyEl.getBoundingClientRect() : paneRect;
        candidates.push({ paneId: id, paneRect, headerEl, headerRect, bodyRect });
      }
    } else {
      const centerRect = this.centerCol.getBoundingClientRect();
      const headerEl = this.singleMount?.container.querySelector<HTMLElement>(".remu-tabs-chrome") ?? null;
      const headerRect = headerEl ? headerEl.getBoundingClientRect() : null;
      const top = headerRect ? Math.min(headerRect.top, centerRect.top) : centerRect.top;
      const left = headerRect ? Math.min(headerRect.left, centerRect.left) : centerRect.left;
      const right = headerRect ? Math.max(headerRect.right, centerRect.right) : centerRect.right;
      const bottom = Math.max(centerRect.bottom, headerRect?.bottom ?? centerRect.bottom);
      const paneRect = new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
      const bodyTop = headerRect ? Math.max(centerRect.top, headerRect.bottom) : centerRect.top;
      const bodyRect = new DOMRect(
        centerRect.left,
        bodyTop,
        centerRect.width,
        Math.max(40, centerRect.bottom - bodyTop),
      );
      candidates.push({ paneId: this.state.primaryPaneId, paneRect, headerEl, headerRect, bodyRect });
    }

    const hit = candidates.find(
      ({ paneRect }) =>
        clientX >= paneRect.left &&
        clientX <= paneRect.right &&
        clientY >= paneRect.top &&
        clientY <= paneRect.bottom,
    );

    if (!hit || hit.paneRect.width <= 0 || hit.paneRect.height <= 0) {
      drag.targetPaneId = undefined;
      drag.zone = undefined;
      drag.insertIndex = undefined;
      this.dropOverlayEl.hidden = true;
      this.dropOverlayEl.classList.remove("is-insert-bar", "is-tabbar-drop");
      return;
    }

    const isOverHeader = Boolean(hit.headerRect && clientY <= hit.headerRect.bottom + 8);
    const samePane = hit.paneId === drag.payload.fromPaneId;

    // Priority 1: Dropping on ANY pane's tab bar header -> VS Code dock/move or intra-pane reorder!
    if (isOverHeader && hit.headerEl && hit.headerRect) {
      const rowSelector = drag.payload.kind === "project" ? ".remu-proj-row" : ".remu-thread-row";
      const stripSelector = drag.payload.kind === "project" ? ".remu-proj-strip" : ".remu-thread-strip";
      const itemSelector = drag.payload.kind === "project" ? ".remu-proj-tab" : ".remu-thread-tab";
      const rowEl = hit.headerEl.querySelector<HTMLElement>(rowSelector);
      const stripEl = hit.headerEl.querySelector<HTMLElement>(stripSelector);
      const items = rowEl
        ? Array.from(rowEl.querySelectorAll<HTMLElement>(itemSelector))
        : stripEl
          ? Array.from(stripEl.querySelectorAll<HTMLElement>(itemSelector))
          : [];

      let insertIndex = items.length;
      const stripLeft = stripEl?.getBoundingClientRect().left ?? hit.headerRect.left;
      let barX = stripLeft + 8;
      for (const item of items) {
        // Clipped pins can extend underneath the scrolling tabs. Drop against the model order.
        if (item.dataset.remuPinned && clientX >= stripLeft) continue;
        const ir = item.getBoundingClientRect();
        if (clientX < ir.left + ir.width / 2) {
          insertIndex = Number(item.dataset.remuOrderIndex);
          barX = ir.left - 1;
          break;
        }
        barX = ir.right + 1;
      }

      drag.targetPaneId = hit.paneId;
      drag.zone = "center";
      drag.insertIndex = insertIndex;

      if (samePane) {
        if (items.length <= 1) {
          drag.targetPaneId = undefined;
          drag.zone = undefined;
          drag.insertIndex = undefined;
          this.dropOverlayEl.hidden = true;
          this.dropOverlayEl.classList.remove("is-insert-bar", "is-tabbar-drop");
          return;
        }
        const rowRect =
          (stripEl?.parentElement ?? hit.headerEl).getBoundingClientRect();
        this.dropOverlayEl.hidden = false;
        this.dropOverlayEl.classList.add("is-insert-bar");
        this.dropOverlayEl.classList.remove("is-tabbar-drop");
        this.dropOverlayEl.style.left = `${Math.round(barX)}px`;
        this.dropOverlayEl.style.top = `${Math.round(rowRect.top + 4)}px`;
        this.dropOverlayEl.style.width = "3px";
        this.dropOverlayEl.style.height = `${Math.max(18, Math.round(rowRect.height - 8))}px`;
        this.dropOverlayEl.textContent = "";
        return;
      }

      // Cross-pane tab-bar dock! Highlight the target pane's tab strip clearly.
      this.dropOverlayEl.hidden = false;
      this.dropOverlayEl.classList.remove("is-insert-bar");
      this.dropOverlayEl.classList.add("is-tabbar-drop");
      this.dropOverlayEl.style.left = `${Math.round(hit.headerRect.left + 3)}px`;
      this.dropOverlayEl.style.top = `${Math.round(hit.headerRect.top + 3)}px`;
      this.dropOverlayEl.style.width = `${Math.max(60, Math.round(hit.headerRect.width - 6))}px`;
      this.dropOverlayEl.style.height = `${Math.max(28, Math.round(hit.headerRect.height - 6))}px`;
      this.dropOverlayEl.textContent = tr(this.locale, "dropCenter");
      return;
    }

    // Priority 2: Dropping on the pane BODY (below the tab bar) -> Center moves into pane; outer 22% splits!
    this.dropOverlayEl.classList.remove("is-insert-bar", "is-tabbar-drop");
    const r = hit.bodyRect;
    const normX = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    const normY = Math.max(0, Math.min(1, (clientY - r.top) / Math.max(1, r.height)));
    const zone = resolveDropZone(normX, normY, 0.22);

    if (zone === "center" && samePane) {
      drag.targetPaneId = undefined;
      drag.zone = undefined;
      drag.insertIndex = undefined;
      this.dropOverlayEl.hidden = true;
      return;
    }

    drag.targetPaneId = hit.paneId;
    drag.zone = zone;
    drag.insertIndex = undefined;

    let left = r.left + 6;
    let top = r.top + 6;
    let width = r.width - 12;
    let height = r.height - 12;

    if (zone === "left") {
      width = r.width * 0.5 - 8;
    } else if (zone === "right") {
      left = r.left + r.width * 0.5 + 2;
      width = r.width * 0.5 - 8;
    } else if (zone === "top") {
      height = r.height * 0.5 - 8;
    } else if (zone === "bottom") {
      top = r.top + r.height * 0.5 + 2;
      height = r.height * 0.5 - 8;
    }

    const labelKey =
      zone === "left"
        ? "dropLeft"
        : zone === "right"
          ? "dropRight"
          : zone === "top"
            ? "dropTop"
            : zone === "bottom"
              ? "dropBottom"
              : "dropCenter";

    this.dropOverlayEl.hidden = false;
    this.dropOverlayEl.style.left = `${Math.round(left)}px`;
    this.dropOverlayEl.style.top = `${Math.round(top)}px`;
    this.dropOverlayEl.style.width = `${Math.max(40, Math.round(width))}px`;
    this.dropOverlayEl.style.height = `${Math.max(40, Math.round(height))}px`;
    this.dropOverlayEl.textContent = tr(this.locale, labelKey);
  }

  private finishTabDrag(commit: boolean): void {
    const drag = this.activeDrag;
    this.activeDrag = null;
    if (drag?.moved) {
      this.suppressClickUntil = performance.now() + 200;
      endGlobalDragLock(this.dom);
    }
    if (this.centerCol) this.safeUnmark(this.centerCol, "dragging-split");
    this.ghostEl?.remove();
    this.ghostEl = null;
    this.dropOverlayEl?.remove();
    this.dropOverlayEl = null;

    if (!drag || !drag.moved || !commit || !drag.targetPaneId || !drag.zone) return;

    const prevSourcePaneId = drag.payload.fromPaneId;
    const prevSourceActive = getActiveThreadOfLeaf(findLeaf(this.state.root, prevSourcePaneId));
    const prevPrimaryPaneId = this.state.primaryPaneId;

    const result = dropTabOntoPane(this.state, drag.payload, drag.targetPaneId, drag.zone, {
      insertIndex: drag.insertIndex,
    });
    this.state = result.state;
    this.saveState();
    this.forceRender = true;

    const syncPaneThread = (paneId: string, threadId: string | undefined): void => {
      if (!threadId || this.index.isArchived(threadId)) return;
      if (paneId === this.state.primaryPaneId) {
        const pk = findLeaf(this.state.root, paneId)?.activeProjectKey ?? UNGROUPED_PROJECT_KEY;
        this.openNativeThreadGuarded(paneId, pk, threadId);
      } else {
        const entry = this.iframes.get(paneId);
        if (entry?.ready) this.postNavigateToIframe(paneId, entry, threadId);
        else if (entry) entry.pendingSessionId = threadId;
      }
    };

    const destActive = getActiveThreadOfLeaf(findLeaf(this.state.root, result.destinationPaneId));
    syncPaneThread(result.destinationPaneId, destActive);

    // If source pane survived with a different active thread (or primary pane changed after closing empty source), sync it too!
    if (prevSourcePaneId !== result.destinationPaneId) {
      const nextSourceActive = getActiveThreadOfLeaf(findLeaf(this.state.root, prevSourcePaneId));
      if (nextSourceActive && nextSourceActive !== prevSourceActive) {
        syncPaneThread(prevSourcePaneId, nextSourceActive);
      }
    }
    if (this.state.primaryPaneId !== prevPrimaryPaneId) {
      const nextPrimaryActive = getActiveThreadOfLeaf(findLeaf(this.state.root, this.state.primaryPaneId));
      syncPaneThread(this.state.primaryPaneId, nextPrimaryActive);
    }

    this.renderCurrent();
  }

  /** Aligns native primary pane and all persistent secondary iframe slots pixel-for-pixel with their viewport holes. */
  private syncPaneRects(): void {
    if (!this.centerCol || !this.splitMount || this.splitMount.container.hidden) {
      if (this.iframeMount) this.iframeMount.container.hidden = true;
      return;
    }

    const colRect = this.centerCol.getBoundingClientRect();

    // Measure all slots before writing layout properties.
    const nativeRect = this.splitMount.container.querySelector<HTMLElement>('[data-remu-native-hole="1"]')
      ?.getBoundingClientRect();
    const holeRects = new Map<string, DOMRect>();
    for (const el of this.splitMount.container.querySelectorAll<HTMLElement>("[data-remu-iframe-hole]")) {
      const id = el.dataset.remuIframeHole;
      if (id) holeRects.set(id, el.getBoundingClientRect());
    }

    const align = (el: HTMLElement, rect: DOMRect, prefix: string, minSize: number): void => {
      const set = (name: string, px: number): void => {
        const value = Math.round(px) + "px";
        if (el.style.getPropertyValue(prefix + name) !== value) el.style.setProperty(prefix + name, value);
      };
      set("left", rect.left - colRect.left);
      set("top", rect.top - colRect.top);
      set("width", Math.max(minSize, rect.width));
      set("height", Math.max(minSize, rect.height));
    };
    if (nativeRect) align(this.centerCol, nativeRect, "--remu-native-", 120);
    let visibleIframes = 0;
    for (const [paneId, entry] of this.iframes) {
      const rect = holeRects.get(paneId);
      if (rect && rect.width > 0 && rect.height > 0) {
        visibleIframes += 1;
        if (entry.wrapper.hidden) entry.wrapper.hidden = false;
        align(entry.wrapper, rect, "", 80);
      } else if (!entry.wrapper.hidden) {
        entry.wrapper.hidden = true;
      }
    }

    if (this.iframeMount && this.iframeMount.container.hidden !== (visibleIframes === 0)) {
      this.iframeMount.container.hidden = visibleIframes === 0;
    }
  }

  private clearNativeSlotVars(): void {
    if (!this.centerCol) return;
    this.centerCol.style.removeProperty("--remu-native-left");
    this.centerCol.style.removeProperty("--remu-native-top");
    this.centerCol.style.removeProperty("--remu-native-width");
    this.centerCol.style.removeProperty("--remu-native-height");
  }

  private trackSessionStatusTransitions(): void {
    const now = Date.now();
    for (const [sid, sess] of this.index.sessions) {
      const prev = this.lastSeenSessionStatus.get(sid);
      if (prev !== undefined && prev !== sess.status) {
        this.sessionStatusChangedAt.set(sid, now);
        this.syncActivity();
      }
      this.lastSeenSessionStatus.set(sid, sess.status);
    }
  }

  private getSessionActivityMs(sessionId: string): number {
    const changed = this.sessionStatusChangedAt.get(sessionId) ?? 0;
    const nodeTs = this.index.tree.nodes[sessionId]?.updatedAtMs ?? 0;
    return Math.max(changed, nodeTs);
  }

  private ignoreTabClick(event: MouseEvent): boolean {
    // A further click after closing may land on the title that slid under the pointer.
    if (performance.now() >= this.suppressClickUntil && (event.detail < 2 || this.lastTabClick)) return false;
    event.preventDefault();
    event.stopPropagation();
    this.lastTabClick = null;
    return true;
  }

  private consumeTabDoubleClick(
    kind: "project" | "thread" | "sub" | "draft",
    paneId: string,
    key: string,
    detail: number,
  ): boolean {
    // Enter / Space activate a native button with detail=0. They must never close a tab.
    if (!detail) return false;
    const now = performance.now();
    const prev = this.lastTabClick;
    if (
      prev &&
      prev.kind === kind &&
      prev.paneId === paneId &&
      prev.key === key &&
      (detail >= 2 || now - prev.at <= WorkspaceTabsController.DOUBLE_CLICK_MS)
    ) {
      this.lastTabClick = null;
      return true;
    }
    this.lastTabClick = { kind, paneId, key, at: now };
    return false;
  }

  private buildTabDividerElement(
    variant: "pinned" | "segment",
    beforeSegment: TabSegmentKind,
  ): HTMLSpanElement {
    const el = document.createElement("span");
    el.setAttribute("role", "separator");
    el.setAttribute("aria-hidden", "true");
    if (variant === "pinned") {
      el.className = "remu-pinned-divider";
      el.dataset.remuDivider = "pinned";
    } else {
      el.className = `remu-tab-seg-gap is-before-${beforeSegment}`;
      el.dataset.remuDivider = `segment-${beforeSegment}`;
      const labelKey =
        beforeSegment === "unread"
          ? "tabSegmentUnread"
          : beforeSegment === "running"
            ? "tabSegmentRunning"
            : "tabSegmentRead";
      el.title = tr(this.locale, labelKey);
    }
    return el;
  }

  private markStripEdges(el: Element): void {
    el.classList.toggle("can-scroll-start", el.scrollLeft > 1);
    el.classList.toggle("can-scroll-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }

  private enableWheelScroll(el: HTMLElement, stripKey?: string): void {
    this.stripObserver.observe(el);
    el.addEventListener(
      "wheel",
      (e: WheelEvent) => {
        if (e.ctrlKey || el.scrollWidth <= el.clientWidth + 1) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (delta === 0) return;
        e.preventDefault();
        el.scrollLeft += delta;
        if (stripKey) this.stripScrollPositions.set(stripKey, el.scrollLeft);
      },
      { passive: false },
    );
    el.addEventListener("scroll", () => {
      this.markStripEdges(el);
      if (stripKey) this.stripScrollPositions.set(stripKey, el.scrollLeft);
    }, { passive: true });
  }

  // scrollIntoView also scrolls ancestor panes and the document, shifting the conversation.
  private revealTab(tab: HTMLElement): void {
    const strip = tab.closest<HTMLElement>(".remu-tab-strip, .remu-pinned-strip");
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    const bounds = strip.getBoundingClientRect();
    const item = tab.getBoundingClientRect();
    if (item.left < bounds.left) strip.scrollLeft += item.left - bounds.left;
    else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right;
  }

  private restoreStripScroll(el: HTMLElement, stripKey: string, activeItemKey: string): void {
    const saved = this.stripScrollPositions.get(stripKey) ?? 0;
    const prevActive = this.lastActiveStripItem.get(stripKey);
    const activeEl = el.querySelector<HTMLElement>(".is-active");
    this.lastActiveStripItem.set(stripKey, activeEl ? activeItemKey : "");

    requestAnimationFrame(() => {
      if (!el.isConnected) return;
      if (saved > 0) el.scrollLeft = saved;
      if (activeEl && activeItemKey && activeItemKey !== prevActive) {
        this.revealTab(activeEl);
        this.stripScrollPositions.set(stripKey, el.scrollLeft);
      }
    });
  }

  private makeActionBtn(title: string, svg: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "remu-action-btn";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.innerHTML = svg;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  private hideChrome(): void {
    this.closeContextMenu();
    this.remoteActivity.pause();
    this.resetSortWindow();
    if (this.singleMount) this.singleMount.container.hidden = true;
    if (this.splitMount) this.splitMount.container.hidden = true;
    if (this.iframeMount) this.iframeMount.container.hidden = true;
    for (const entry of this.iframes.values()) {
      entry.wrapper.hidden = true;
    }
    if (this.appFrame) {
      this.safeUnmark(this.appFrame, "top-tabs-span");
    }
    if (this.centerCol) {
      this.safeUnmark(this.centerCol, "split-active");
      this.clearNativeSlotVars();
    }
    this.lastRenderSig = "";
  }

  private safeUnmark(el: HTMLElement, name: string): void {
    safeUnmark(this.dom, el, name);
  }

  private teardownMounts(): void {
    this.pressedHeaderPointer = null;
    this.pendingHeaderRefresh = false;
    this.stripObserver.disconnect();
    this.remoteActivity.pause();
    if (this.remoteFrame !== undefined) cancelAnimationFrame(this.remoteFrame);
    this.remoteFrame = undefined;
    this.resetSortWindow();
    this.tabButtons.clear();
    this.closePopover();
    this.closeContextMenu();
    this.finishTabDrag(false);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.appFrame) {
      this.safeUnmark(this.appFrame, "top-tabs-span");
      this.appFrame = null;
    }
    if (this.centerCol) {
      this.safeUnmark(this.centerCol, "split-active");
      this.safeUnmark(this.centerCol, "dragging-split");
      this.clearNativeSlotVars();
      this.centerCol = null;
    }
    this.singleMount?.dispose();
    this.singleMount = null;
    this.iframeMount?.dispose();
    this.iframeMount = null;
    this.splitMount?.dispose();
    this.splitMount = null;
    this.overlayMount?.dispose();
    this.overlayMount = null;
    for (const entry of this.iframes.values()) entry.wrapper.remove();
    this.iframes.clear();
    this.lastRenderSig = "";
  }

  dispose(): void {
    this.abort.abort();
    this.teardownMounts();
  }
}
