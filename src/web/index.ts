import { startNativeProjectChat } from "./project-chat.js";
/**
 * Main CodexHost Web extension entry (`web/index.mjs`) for reMU Studio UI.
 * Supports both:
 * 1) Normal main window mode: full iCodexHost themes, scrollable/customizable left server bar,
 *    custom 48-icon project (rounded-rect) & conversation (circle) studio, standalone inline numeric
 *    sub-thread folding + draggable floating sub-thread windows + Squad Bar,
 *    and right-panel connected browser-style two-level tabs + VS Code multi-pane splits.
 * 2) Chromeless secondary split-pane & floating-window iframe mode (`?cxRemuPane=<id>` or ANY nested iframe):
 *    hard-guarded via `window.self !== window.top` so nested iframes can NEVER recursively spawn splits.
 */
import { detectLocale, tr, type StudioLocale } from "../shared/i18n.js";
import { setActiveIconPackStyle } from "../shared/icons.js";
import { createUiIconSvg } from "../shared/ui-icons.js";
import { THEMES, WORKING_ANIMATIONS, type ThemeId } from "../shared/palette.js";
import {
  DEFAULT_SETTINGS,
  addProjectExtraDir,
  getProjectExtraDirs,
  normalizeDirPathKey,
  normalizeSettings,
  removeProjectExtraDir,
  serializeSettings,
  type RemuStudioSettings,
} from "../shared/settings.js";
import {
  assignSessionToTaskPack,
  createTaskPack,
  deleteTaskPack,
  findPackById,
  pruneSessionsFromTaskPacks,
  removeSessionFromTaskPacks,
  updateTaskPack,
} from "../shared/task-packs.js";
import { ServerScrollEnhancer } from "./server-scroll.js";
import { IconDecorationManager } from "./icon-decorations.js";
import { openProjectIconModal, openThreadStyleModal } from "./picker-modal.js";
import { openHostTagModal } from "./host-picker-modal.js";
import { openTaskPackModal } from "./task-pack-modal.js";
import { FloatingSubthreadManager } from "./floating-window.js";
import {
  TaskPackManager,
  collectProjectRenderedSessionIds,
  findProjectNewSessionButton,
  triggerNativeRename,
} from "./task-packs.js";
import { safeMark, safeUnmark, setExclusiveMark, toKebab, type DomBridge } from "./dom-marks.js";
import {
  SidebarIndex,
  UNGROUPED_PROJECT_KEY,
  type SessionLiveStatus,
  type ThreadTreeData,
  type WebActiveSessionInfo,
} from "./sidebar-index.js";
import { openProjectHistory } from "./project-history.js";
import { SidebarDedupManager } from "./sidebar-dedup.js";
import { PanelBackBarManager } from "./panel-back-bar.js";
import { SidebarHeaderFoldManager } from "./sidebar-header-fold.js";
import { SubthreadFoldManager } from "./subthreads.js";
import { PANE_QUERY_PARAM, WorkspaceTabsController } from "./workspace-tabs.js";
import { DocumentPreviewEnhancer } from "./document-enhancer.js";
import { QuotaOrbDockManager } from "./quota-orb-dock.js";
import { ContextLengthPillManager } from "./context-length-pill.js";
import { ComposerEnterGuard } from "./composer-enter-guard.js";
import { ComposerRefreshGuard } from "./composer-refresh.js";
import { AgentBrowserManager } from "./agent-browser.js";
import { WorkspaceIdeManager, insertFilePathsToChat } from "./workspace-ide.js";
import { openProjectDirsModal } from "./project-dirs-modal.js";
import { TabActivity, type TabActivitySnapshot } from "./tab-activity.js";

interface CodexHostWebApi {
  readonly id: string;
  readonly signal: AbortSignal;
  dom: DomBridge;
  session: {
    getActive(): WebActiveSessionInfo | null;
    onChange(listener: (session: WebActiveSessionInfo | null) => void): () => void;
  };
  threads?: {
    watchTree(listener: (tree: ThreadTreeData) => void): () => void;
  };
  navigate?: {
    openThread(threadId: string): Promise<void>;
  };
  harnesses?: {
    describe(harnessId: string): { name: string; icon?: string } | undefined;
  };
  backend?: {
    invoke(method: string, params?: unknown): Promise<unknown>;
  };
  storage: {
    get(): Promise<Record<string, unknown>>;
    set(values: Record<string, unknown>): Promise<Record<string, unknown>>;
    onChange(listener: (values: Record<string, unknown>) => void): () => void;
  };
  track(disposer: () => void): void;
}

const PANE_SESSION_STORAGE_KEY = "remu-studio:pane-id";
const LAST_SESSION_STORAGE_KEY = "remu-studio:last-session-id";

function detectPaneModeId(): string | null {
  try {
    const url = new URL(window.location.href);
    const param = url.searchParams.get(PANE_QUERY_PARAM);
    if (param) {
      window.sessionStorage.setItem(PANE_SESSION_STORAGE_KEY, param);
      return param;
    }
    if (window.self !== window.top) {
      // Hard recursion guard: ANY iframe must never activate main-window split/iframe spawning!
      return window.sessionStorage.getItem(PANE_SESSION_STORAGE_KEY) || "nested-guard";
    }
  } catch {
    if (window.self !== window.top) return "nested-guard";
  }
  return null;
}

function isDarkThemeActive(): boolean {
  return document.body?.hasAttribute("data-ds-dark-theme") ?? false;
}

const THEME_MARKS = THEMES.map((t) => `theme-${t.id}`);
const ANIM_MARKS = WORKING_ANIMATIONS.map((a) => `anim-${toKebab(a.id)}`);

function applyThemeMarks(dom: DomBridge, settings: RemuStudioSettings): void {
  setActiveIconPackStyle(settings.iconPackStyle);
  setExclusiveMark(dom, document.documentElement, `theme-${settings.theme}`, THEME_MARKS);
  setExclusiveMark(dom, document.documentElement, `anim-${toKebab(settings.workingAnimation)}`, ANIM_MARKS);
  if (settings.compactSidebarCards) {
    safeMark(dom, document.documentElement, "compact");
  } else {
    safeUnmark(dom, document.documentElement, "compact");
  }
}

// Chat rendering may replace many Markdown nodes per second. Only shell changes
// (e.g. replacing the composer or the chat surface) need a new layout scan.
function isContentMutation(record: MutationRecord): boolean {
  const target = record.target;
  if (!(target instanceof Element)) return false;
  if (record.attributeName === "aria-busy") {
    return !target.matches("[data-sidebar-browser-frame]") && !target.querySelector("[data-sidebar-browser-frame]");
  }
  if (!target.closest('[data-cx-region="conversation"]')) return false;
  if (target.closest("[data-chat-flow], [data-chat-flow-key], [contenteditable=true]")) return true;
  if (record.type !== "childList" || target.closest("[data-composer-dock], [data-cx-region=composer-dock]")) return false;
  const shell = "[data-composer-toolbar], [data-composer-dock], [data-cx-region], [data-sidebar-browser-frame], [data-document-preview], [data-files-state]";
  return ![...record.addedNodes, ...record.removedNodes].some(
    (node) => node instanceof Element && (node.matches(shell) || node.querySelector(shell)),
  );
}

function activateSecondaryPaneMode(api: CodexHostWebApi, paneId: string): () => void {
  const abort = new AbortController();
  safeMark(api.dom, document.documentElement, "pane-mode");

  let settings: RemuStudioSettings = { ...DEFAULT_SETTINGS };
  applyThemeMarks(api.dom, settings);

  const docEnhancer = new DocumentPreviewEnhancer({
    dom: api.dom,
    backend: api.backend,
    getActiveSessionId: () => api.session.getActive()?.id,
    getActiveCwd: () => api.session.getActive()?.cwd ?? undefined,
    isActiveSessionRemote: () => Boolean(api.session.getActive()?.isRemote),
  });
  // Secondary split panes NEVER show the global multi-harness Quota Orb (only the primary top-left
  // pane shows it); secondary panes show per-conversation stats (model quota, tok/s, and context length).
  const contextLenPill = new ContextLengthPillManager(api.dom);
  const enterGuard = new ComposerEnterGuard(document);
  const composerRefresh = new ComposerRefreshGuard(api.dom);
  enterGuard.setEnabled(settings.enterInsertsNewline);
  const paneBrowser = new AgentBrowserManager({ dom: api.dom, backend: api.backend });
  const paneModalHost = api.dom.mount(document.body, "append");
  if (paneModalHost) paneModalHost.container.className = "remu-modal-host";
  let paneModalClose: (() => void) | null = null;
  const persistPaneSettings = (
    updater: (cur: RemuStudioSettings) => RemuStudioSettings,
  ): void => {
    settings = updater(settings);
    applyThemeMarks(api.dom, settings);
    scheduleDocSync();
    void api.storage.set(serializeSettings(settings)).catch(() => undefined);
  };
  const paneIde = new WorkspaceIdeManager({
    pdfViewer: docEnhancer,
    dom: api.dom,
    backend: api.backend,
    getExtraDirs: (rootPath) =>
      getProjectExtraDirs(settings.projectExtraDirs, [rootPath], rootPath),
    onOpenProjectDirs: (rootPath) => {
      if (!paneModalHost) return;
      paneModalClose?.();
      const canonicalKey = normalizeDirPathKey(rootPath);
      const label = rootPath.replace(/[\\/]+$/u, "").split(/[\\/]/u).pop() || rootPath;
      paneModalClose = openProjectDirsModal({
        host: paneModalHost.container,
        projectLabel: label,
        primaryRoot: rootPath,
        initialExtraDirs: getProjectExtraDirs(settings.projectExtraDirs, [rootPath], rootPath),
        locale: detectLocale(),
        backend: api.backend,
        onAddDir: (dirPath) => {
          persistPaneSettings((cur) => ({
            ...cur,
            projectExtraDirs: addProjectExtraDir(
              cur.projectExtraDirs,
              canonicalKey,
              dirPath,
              rootPath,
            ),
          }));
        },
        onRemoveDir: (dirPath) => {
          persistPaneSettings((cur) => ({
            ...cur,
            projectExtraDirs: removeProjectExtraDir(
              cur.projectExtraDirs,
              [canonicalKey, rootPath],
              dirPath,
            ),
          }));
        },
        onSendPathsToChat: (paths) => {
          insertFilePathsToChat(document, paths);
        },
      });
    },
    onRemoveExtraDir: (rootPath, dirPath) => {
      persistPaneSettings((cur) => ({
        ...cur,
        projectExtraDirs: removeProjectExtraDir(
          cur.projectExtraDirs,
          [normalizeDirPathKey(rootPath), rootPath],
          dirPath,
        ),
      }));
    },
  });
  let docTimer: number | null = null;
  const syncDocPreview = (): void => {
    docTimer = null;
    if (abort.signal.aborted) return;
    const curLocale = detectLocale();
    const curDark = isDarkThemeActive();
    enterGuard.setEnabled(settings.enterInsertsNewline);
    docEnhancer.setConfig({
      enableEmbedPdf: settings.enableEmbedPdf,
      enableTextEditor: settings.enableTextEditor,
      isDark: curDark,
      locale: curLocale,
    });
    docEnhancer.sync(document);
    paneBrowser.setConfig(settings, curLocale);
    paneBrowser.sync(document);
    paneIde.setConfig(settings.enableWorkspaceIde, curDark, curLocale);
    paneIde.sync(document);
    const activeSession = api.session.getActive();
    composerRefresh.sync(activeSession);
    contextLenPill.sync(document, activeSession, curLocale);
  };
  const scheduleDocSync = (): void => {
    if (abort.signal.aborted || docTimer !== null) return;
    docTimer = window.setTimeout(syncDocPreview, 80);
  };

  void api.storage
    .get()
    .then((raw) => {
      if (abort.signal.aborted) return;
      settings = normalizeSettings(raw);
      applyThemeMarks(api.dom, settings);
      scheduleDocSync();
    })
    .catch(() => undefined);

  const stopStorage = api.storage.onChange((raw) => {
    settings = normalizeSettings(raw);
    applyThemeMarks(api.dom, settings);
    scheduleDocSync();
  });

  const paneDocObserver = new MutationObserver((records) => {
    for (const m of records) {
      if (isContentMutation(m)) continue;
      const target = m.target as Element;
      if (
        target instanceof HTMLElement &&
        target.closest(".remu-doc-tools-mount, .remu-embedpdf-overlay, .remu-editor-overlay, .remu-doc-toast, .remu-quota-dock-mount, .remu-copilot-quota-mount, .remu-context-len-mount, .remu-browser-mount, .remu-browser-shell, .remu-browser-quick-overlay, .remu-ide-mount, .remu-ide-shell, .remu-ide-ctx-menu, .remu-modal-host")
      ) {
        continue;
      }
      if (m.type === "attributes" && m.attributeName?.startsWith("data-cx-ext-remu-studio-")) {
        continue;
      }
      scheduleDocSync();
      return;
    }
  });
  paneDocObserver.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      "data-ds-dark-theme",
      "data-phone",
      "lang",
      "data-textpreview-url",
      "data-document-preview",
      "data-textpreview-state",
      "data-sidebar-browser-frame",
      "aria-busy",
      "inert",
      "data-files-state",
      "data-files-root",
    ],
  });
  scheduleDocSync();

  const post = (payload: Record<string, unknown>): void => {
    try {
      window.parent?.postMessage({ ...payload, paneId }, window.location.origin);
    } catch {
      // Ignore cross-origin errors.
    }
  };

  window.addEventListener(
    "message",
    (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.paneId !== paneId) return;
      if (
        data.type === "remu:pane-navigate" &&
        typeof data.sessionId === "string" &&
        data.sessionId
      ) {
        void api.navigate?.openThread(data.sessionId).catch(() => undefined);
      } else if (data.type === "remu:pane-theme") {
        if (typeof data.theme === "string") {
          setExclusiveMark(api.dom, document.documentElement, `theme-${data.theme}`, THEME_MARKS);
        }
        if (typeof data.isDark === "boolean") {
          if (data.isDark) document.body?.setAttribute("data-ds-dark-theme", "");
          else document.body?.removeAttribute("data-ds-dark-theme");
          scheduleDocSync();
        }
      }
    },
    { signal: abort.signal },
  );

  const notifyFocus = (): void => post({ type: "remu:pane-focus" });
  window.addEventListener("pointerdown", notifyFocus, { capture: true, signal: abort.signal });
  window.addEventListener("focusin", notifyFocus, { capture: true, signal: abort.signal });

  const stopSession = api.session.onChange((sess) => {
    composerRefresh.onSessionChange(sess);
    post({ type: "remu:pane-session", session: sess });
    scheduleDocSync();
  });

  post({ type: "remu:pane-ready" });
  const initial = api.session.getActive();
  if (initial) post({ type: "remu:pane-session", session: initial });

  const dispose = (): void => {
    abort.abort();
    if (docTimer !== null) window.clearTimeout(docTimer);
    paneDocObserver.disconnect();
    paneModalClose?.();
    paneModalHost?.dispose();
    enterGuard.dispose();
    composerRefresh.dispose();
    paneBrowser.dispose();
    paneIde.dispose();
    contextLenPill.dispose();
    docEnhancer.dispose();
    stopStorage();
    stopSession();
    for (const name of ["pane-mode", "compact", ...THEME_MARKS, ...ANIM_MARKS]) {
      safeUnmark(api.dom, document.documentElement, name);
    }
  };

  api.signal.addEventListener("abort", dispose, { once: true });
  return dispose;
}

export function activate(api: CodexHostWebApi): () => void {
  const paneModeId = detectPaneModeId();
  if (paneModeId) {
    return activateSecondaryPaneMode(api, paneModeId);
  }

  let disposed = false;
  let settings: RemuStudioSettings = { ...DEFAULT_SETTINGS };
  let locale: StudioLocale = detectLocale();
  let isDark = isDarkThemeActive();
  let refreshTimer: number | null = null;
  let activeModalClose: (() => void) | null = null;
  let lastActiveSessionId: string | null = null;
  let lastActiveSessionTitle = "";
  try {
    lastActiveSessionId = window.sessionStorage.getItem(LAST_SESSION_STORAGE_KEY) || null;
  } catch {
    lastActiveSessionId = null;
  }

  const rememberActiveSession = (session: WebActiveSessionInfo | null): void => {
    if (!session?.id) return;
    lastActiveSessionId = session.id;
    if (session.title) lastActiveSessionTitle = session.title;
    try {
      window.sessionStorage.setItem(LAST_SESSION_STORAGE_KEY, session.id);
    } catch {
      // Ignore restricted sessionStorage.
    }
  };

  const index = new SidebarIndex();
  const tabActivity = new TabActivity();
  const modalHost = api.dom.mount(document.body, "append");
  if (modalHost) modalHost.container.className = "remu-modal-host";

  const persistSettings = (updater: (current: RemuStudioSettings) => RemuStudioSettings): void => {
    settings = updater(settings);
    applyThemeMarks(api.dom, settings);
    scheduleRefresh();
    void api.storage
      .set(serializeSettings(settings))
      .catch((err) => console.error("[remu-studio] failed to persist settings:", err));
  };

  const showProjectHistory = (projectKey: string, navigate?: (id: string) => void): void => {
    if (!modalHost || !api.navigate) return;
    activeModalClose?.();
    activeModalClose = openProjectHistory(modalHost.container, index, projectKey, locale, async (id) => {
      if (navigate) navigate(id);
      else if (!workspaceTabs.focusThreadIfOpen(id)) await api.navigate!.openThread(id);
    });
  };

  const openProjectPicker = (projectKey: string): void => {
    if (!modalHost) return;
    activeModalClose?.();
    const project = index.projects.get(projectKey) ?? {
      key: projectKey,
      label: projectKey,
      isRemote: false,
      expanded: true,
      sessionIds: [],
    };
    const sampleTitles = project.sessionIds
      .slice(0, 5)
      .map((id) => index.sessions.get(id)?.title || "")
      .filter(Boolean);

    activeModalClose = openProjectIconModal({
      host: modalHost,
      project,
      displayIcon: projectKey === UNGROUPED_PROJECT_KEY ? undefined : decorations.resolveProjectIcon(projectKey, settings, index),
      sampleThreadTitles: sampleTitles,
      settings,
      locale,
      onSave: ({ icon, color, tabColors }) => {
        persistSettings((cur) => {
          const workspaceIcons = { ...cur.workspaceIcons };
          const workspaceColors = { ...cur.workspaceColors };
          const workspaceTabColors = { ...cur.workspaceTabColors };
          if (icon) workspaceIcons[projectKey] = icon;
          else delete workspaceIcons[projectKey];
          if (color) workspaceColors[projectKey] = color;
          else delete workspaceColors[projectKey];
          if (tabColors) workspaceTabColors[projectKey] = tabColors;
          else delete workspaceTabColors[projectKey];
          return { ...cur, workspaceIcons, workspaceColors, workspaceTabColors };
        });
      },
    });
  };

  const openThreadPicker = (sessionId: string, tabProjectKey?: string): void => {
    if (!modalHost) return;
    activeModalClose?.();
    const session = index.sessions.get(sessionId) ?? {
      id: sessionId,
      title: "",
      projectKey: "__ungrouped__",
      status: "" as const,
      isRemote: false,
    };
    const project = index.getProjectForSession(sessionId);
    const projectKey = tabProjectKey ?? project?.key ?? UNGROUPED_PROJECT_KEY;
    const projectIcon = projectKey === UNGROUPED_PROJECT_KEY ? undefined
      : decorations.resolveProjectIcon(projectKey, settings, index);
    const harnessId = session.harnessId ?? tabActivity.harnessId(sessionId) ?? index.tree.nodes[sessionId]?.harnessId;

    activeModalClose = openThreadStyleModal({
      host: modalHost,
      session,
      projectLabel: index.projects.get(projectKey)?.label ?? project?.label,
      projectTabAppearance: {
        colors: settings.workspaceTabColors[projectKey],
        fallbackAccent: settings.workspaceColors[projectKey] ?? projectIcon?.color,
      },
      projectIcon,
      harnessId,
      harnessIconUrl: session.harnessIconUrl ?? (harnessId ? api.harnesses?.describe(harnessId)?.icon : undefined),
      settings,
      locale,
      onSave: ({ icon, decoration, workingAnimation, tabLights }) => {
        persistSettings((cur) => {
          const threadIcons = { ...cur.threadIcons };
          const threadDecorations = { ...cur.threadDecorations };
          if (icon) threadIcons[sessionId] = icon;
          else delete threadIcons[sessionId];
          if (decoration) threadDecorations[sessionId] = decoration;
          else delete threadDecorations[sessionId];
          return {
            ...cur,
            ...tabLights,
            ...(workingAnimation ? { workingAnimation } : {}),
            threadIcons,
            threadDecorations,
          };
        });
      },
    });
  };

  const openHostPicker = (hostKey: string, defaultName: string): void => {
    if (!modalHost) return;
    activeModalClose?.();
    activeModalClose = openHostTagModal({
      host: modalHost,
      hostKey,
      defaultName,
      existing: settings.hostTagStyles[hostKey],
      isDark,
      locale,
      onSave: (nextStyle) => {
        persistSettings((cur) => {
          const hostTagStyles = { ...cur.hostTagStyles };
          if (nextStyle) hostTagStyles[hostKey] = nextStyle;
          else delete hostTagStyles[hostKey];
          return { ...cur, hostTagStyles };
        });
      },
    });
  };

  const captureSessionMeta = (sessionId?: string) => {
    if (!sessionId) return undefined;
    const s = index.sessions.get(sessionId);
    const n = index.tree.nodes[sessionId];
    const title = s?.title || n?.title;
    const harnessId = s?.harnessId || n?.harnessId;
    return title || harnessId ? { ...(title ? { title } : {}), ...(harnessId ? { harnessId } : {}) } : undefined;
  };

  const openCreateTaskPackModal = (projectKey: string, initialSessionId?: string): void => {
    if (!modalHost) return;
    activeModalClose?.();
    const projectLabel = index.projects.get(projectKey)?.label || projectKey;
    const seedMeta = captureSessionMeta(initialSessionId);
    const seedTitle = seedMeta?.title;
    activeModalClose = openTaskPackModal({
      host: modalHost,
      projectLabel,
      seedSessionTitle: seedTitle,
      isDark,
      locale,
      onSave: (result) => {
        persistSettings((cur) => ({
          ...cur,
          taskPacks: createTaskPack(cur.taskPacks, {
            projectKey,
            name: result.name,
            icon: result.icon,
            color: result.color,
            borderStyle: result.borderStyle,
            initialSessionId,
            initialSessionMeta: seedMeta,
          }).packs,
        }));
      },
    });
  };

  const openEditTaskPackModal = (packId: string): void => {
    if (!modalHost) return;
    const existing = findPackById(settings.taskPacks, packId);
    if (!existing) return;
    activeModalClose?.();
    const projectLabel = index.projects.get(existing.projectKey)?.label || existing.projectKey;
    activeModalClose = openTaskPackModal({
      host: modalHost,
      projectLabel,
      existing,
      isDark,
      locale,
      onSave: (result) => {
        persistSettings((cur) => ({
          ...cur,
          taskPacks: updateTaskPack(cur.taskPacks, packId, {
            name: result.name,
            icon: result.icon ?? null,
            color: result.color ?? null,
            borderStyle: result.borderStyle ?? null,
          }),
        }));
      },
      onDelete: () => {
        persistSettings((cur) => ({
          ...cur,
          taskPacks: deleteTaskPack(cur.taskPacks, packId),
        }));
      },
    });
  };

  const buildFloatingMeta = (sessionId: string) => {
    const sess = index.sessions.get(sessionId);
    const node = index.tree.nodes[sessionId];
    const harnessId = sess?.harnessId || node?.harnessId;
    const hInfo = harnessId ? api.harnesses?.describe(harnessId) : undefined;
    const status: SessionLiveStatus =
      sess?.status ||
      (node?.status === "waiting" ? "waiting" : node?.status === "running" ? "running" : "");
    return {
      sessionId,
      title: sess?.title || node?.title || sessionId.slice(0, 8),
      status,
      customIcon: settings.threadIcons[sessionId],
      harnessId,
      harnessIconUrl: sess?.harnessIconUrl || hInfo?.icon,
      harnessIconSvg: sess?.harnessIconSvg,
    };
  };

  let workspaceTabs!: WorkspaceTabsController;

  const floatingWindows = new FloatingSubthreadManager(api.dom, {
    onOpenInMain: (sessionId) => {
      void api.navigate?.openThread(sessionId).catch(() => undefined);
    },
    onSplitRight: (sessionId) => {
      workspaceTabs.openThreadInSplitRight(sessionId);
    },
  });

  const openThreadFloating = (
    sessionId: string,
    opts?: { pinned?: boolean; isSubthread?: boolean },
  ): void => {
    floatingWindows.syncContext(settings.theme, isDark, locale);
    floatingWindows.open({
      ...buildFloatingMeta(sessionId),
      isSubthread: opts?.isSubthread,
      pinned: opts?.pinned,
    });
  };

  /**
   * Clicking a sub-thread: if it has already been promoted/opened in ANY workspace Tab,
   * jump straight to that Tab instead of opening a floating window!
   */
  const openSubthreadSmart = (sessionId: string): void => {
    if (workspaceTabs.focusThreadIfOpen(sessionId)) {
      return;
    }
    openThreadFloating(sessionId, { pinned: false, isSubthread: true });
  };

  // Pending "New Chat in Task Pack" tracker: automatically files the next newly created
  // conversation in `projectKey` into `packId` (works for both immediate and lazy-draft sessions).
  let pendingNewPack: {
    projectKey: string;
    packId: string;
    packName: string;
    knownIds: Set<string>;
    createdAt: number;
  } | null = null;
  let pendingNewPackPillEl: HTMLElement | null = null;

  const clearPendingNewPack = (): void => {
    pendingNewPack = null;
    pendingNewPackPillEl?.remove();
    pendingNewPackPillEl = null;
  };

  const renderPendingNewPackPill = (): void => {
    pendingNewPackPillEl?.remove();
    pendingNewPackPillEl = null;
    if (!pendingNewPack || !modalHost) return;
    const pill = document.createElement("div");
    pill.className = "remu-new-in-pack-pill";
    pill.dataset.remuNewInPackId = pendingNewPack.packId;
    const iconEl = createUiIconSvg("folder", 13);
    const txt = document.createElement("span");
    txt.textContent = tr(locale, "taskPackNewChatArmed", { name: pendingNewPack.packName });
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "remu-new-in-pack-close";
    closeBtn.title = tr(locale, "cancel");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => clearPendingNewPack());
    pill.append(iconEl, txt, closeBtn);
    modalHost.container.append(pill);
    pendingNewPackPillEl = pill;
  };

  const startNewChatInPack = (projectKey: string, packId: string): void => {
    const pack = findPackById(settings.taskPacks, packId);
    if (!pack) return;
    if (pack.collapsed) {
      persistSettings((cur) => ({
        ...cur,
        taskPacks: updateTaskPack(cur.taskPacks, packId, { collapsed: false }),
      }));
    }
    const knownIds = new Set<string>([
      ...collectProjectRenderedSessionIds(document, projectKey),
      ...(index.projects.get(projectKey)?.sessionIds ?? []),
      ...pack.sessionIds,
    ]);
    pendingNewPack = {
      projectKey,
      packId,
      packName: pack.name,
      knownIds,
      createdAt: Date.now(),
    };
    renderPendingNewPackPill();

    const newBtn = findProjectNewSessionButton(document, projectKey);
    if (newBtn) {
      newBtn.click();
    }
  };

  const checkPendingNewPackSession = (activeSession: WebActiveSessionInfo | null): void => {
    if (!pendingNewPack) return;
    if (
      Date.now() - pendingNewPack.createdAt > 10 * 60 * 1000 ||
      !findPackById(settings.taskPacks, pendingNewPack.packId)
    ) {
      clearPendingNewPack();
      return;
    }

    const { projectKey, packId, knownIds } = pendingNewPack;

    // 1. Check active session transitioning from blank/absent to a brand-new real session in this project.
    if (activeSession && !activeSession.isBlank && activeSession.id && !knownIds.has(activeSession.id)) {
      const indexedProj = index.sessions.get(activeSession.id)?.projectKey;
      const wsId = activeSession.workspaceId;
      const matchesProject =
        indexedProj === projectKey ||
        Boolean(wsId && (wsId === projectKey || projectKey.endsWith(`:${wsId}`)));
      if (matchesProject) {
        const meta = captureSessionMeta(activeSession.id) ?? {
          ...(activeSession.title ? { title: activeSession.title } : {}),
        };
        clearPendingNewPack();
        persistSettings((cur) => ({
          ...cur,
          taskPacks: assignSessionToTaskPack(cur.taskPacks, projectKey, activeSession.id, packId, meta),
        }));
        return;
      }
    }

    // 2. Also detect any brand-new top-level conversation row rendered into this project's `groupSessions`.
    const currentDomIds = collectProjectRenderedSessionIds(document, projectKey);
    for (const sid of currentDomIds) {
      if (!knownIds.has(sid)) {
        const meta = captureSessionMeta(sid);
        clearPendingNewPack();
        persistSettings((cur) => ({
          ...cur,
          taskPacks: assignSessionToTaskPack(cur.taskPacks, projectKey, sid, packId, meta),
        }));
        return;
      }
    }
  };

  const serverScroll = new ServerScrollEnhancer(api.dom, {
    onCustomizeHost: openHostPicker,
    onToggleHostHidden: (hostKey, hidden) => {
      persistSettings((cur) => {
        const next = hidden
          ? cur.hiddenHosts.includes(hostKey)
            ? cur.hiddenHosts
            : [...cur.hiddenHosts, hostKey]
          : cur.hiddenHosts.filter((k) => k !== hostKey);
        return { ...cur, hiddenHosts: next };
      });
    },
    onShowAllHosts: () => {
      persistSettings((cur) =>
        cur.hiddenHosts.length === 0 ? cur : { ...cur, hiddenHosts: [] },
      );
    },
  });
  const sidebarDedup = new SidebarDedupManager(api.dom);
  const sidebarHeaderFold = new SidebarHeaderFoldManager(api.dom, (nextCollapsed) => {
    persistSettings((cur) =>
      cur.collapseNewSessionRow === nextCollapsed
        ? cur
        : { ...cur, collapseNewSessionRow: nextCollapsed },
    );
  });
  let panelBackBar!: PanelBackBarManager;
  const decorations = new IconDecorationManager(api.dom, {
    onCustomizeProject: openProjectPicker,
    onCustomizeThread: openThreadPicker,
  });
  const subthreads = new SubthreadFoldManager(api.dom, openSubthreadSmart);
  const isAbsoluteLocalPath = (v: string | undefined): v is string =>
    Boolean(v && (v.startsWith("/") || /^[A-Za-z]:[\\/]/u.test(v)));

  const resolveProjectDirBinding = (
    projectKeyOrRoot: string,
  ): {
    canonicalKey: string;
    lookupKeys: string[];
    primaryRoot?: string;
    projectLabel: string;
  } => {
    const active = api.session.getActive();
    let proj = index.projects.get(projectKeyOrRoot);
    const normInput = normalizeDirPathKey(projectKeyOrRoot);

    if (!proj) {
      for (const candidate of index.projects.values()) {
        if (
          (candidate.cwd && normalizeDirPathKey(candidate.cwd) === normInput) ||
          normalizeDirPathKey(candidate.key) === normInput
        ) {
          proj = candidate;
          break;
        }
      }
    }

    if (!proj && active?.cwd && normalizeDirPathKey(active.cwd) === normInput) {
      proj =
        (active.workspaceId ? index.projects.get(active.workspaceId) : undefined) ??
        index.getProjectForSession(active.id);
    }

    let primaryRoot: string | undefined =
      (proj?.cwd && isAbsoluteLocalPath(proj.cwd) ? proj.cwd : undefined) ??
      (isAbsoluteLocalPath(projectKeyOrRoot) ? projectKeyOrRoot : undefined);

    if (!primaryRoot && proj && active?.cwd && isAbsoluteLocalPath(active.cwd)) {
      const activeProjKey =
        active.workspaceId ?? index.sessions.get(active.id)?.projectKey;
      if (activeProjKey === proj.key) {
        primaryRoot = active.cwd;
      }
    }

    if (!primaryRoot && proj) {
      const filesEl = document.querySelector<HTMLElement>(
        '[data-files-state="tree"][data-files-root]',
      );
      const domRoot = filesEl?.getAttribute("data-files-root")?.trim();
      const activeProjKey =
        active?.workspaceId ?? (active ? index.sessions.get(active.id)?.projectKey : undefined);
      if (domRoot && isAbsoluteLocalPath(domRoot) && activeProjKey === proj.key) {
        primaryRoot = domRoot;
      }
    }

    const lookupKeys: string[] = [];
    const pushKey = (k?: string): void => {
      if (!k) return;
      if (!lookupKeys.includes(k)) lookupKeys.push(k);
      const nk = normalizeDirPathKey(k);
      if (nk && !lookupKeys.includes(nk)) lookupKeys.push(nk);
    };
    pushKey(primaryRoot);
    pushKey(proj?.key);
    pushKey(projectKeyOrRoot);

    const canonicalKey = primaryRoot
      ? normalizeDirPathKey(primaryRoot)
      : (proj?.key ?? projectKeyOrRoot);
    const projectLabel =
      proj?.label ||
      (primaryRoot
        ? primaryRoot.replace(/[\\/]+$/u, "").split(/[\\/]/u).pop() || primaryRoot
        : projectKeyOrRoot);

    return { canonicalKey, lookupKeys, primaryRoot, projectLabel };
  };

  const openManageProjectDirs = (projectKeyOrRoot: string): void => {
    if (!modalHost) return;
    activeModalClose?.();
    const binding = resolveProjectDirBinding(projectKeyOrRoot);
    activeModalClose = openProjectDirsModal({
      host: modalHost.container,
      projectLabel: binding.projectLabel,
      primaryRoot: binding.primaryRoot,
      initialExtraDirs: getProjectExtraDirs(
        settings.projectExtraDirs,
        binding.lookupKeys,
        binding.primaryRoot,
      ),
      locale,
      backend: api.backend,
      onAddDir: (dirPath) => {
        persistSettings((cur) => ({
          ...cur,
          projectExtraDirs: addProjectExtraDir(
            cur.projectExtraDirs,
            binding.canonicalKey,
            dirPath,
            binding.primaryRoot,
          ),
        }));
      },
      onRemoveDir: (dirPath) => {
        persistSettings((cur) => ({
          ...cur,
          projectExtraDirs: removeProjectExtraDir(
            cur.projectExtraDirs,
            binding.lookupKeys,
            dirPath,
          ),
        }));
      },
      onSendPathsToChat: (paths) => {
        insertFilePathsToChat(document, paths);
      },
    });
  };

  const taskPacks = new TaskPackManager(api.dom, {
    describeHarness: (id) => api.harnesses?.describe(id),
    onCreatePack: (projectKey, initialSessionId) =>
      openCreateTaskPackModal(projectKey, initialSessionId),
    onManageProjectDirs: (projectKey) => openManageProjectDirs(projectKey),
    onProjectHistory: showProjectHistory,
    onNewChatInPack: (projectKey, packId) => startNewChatInPack(projectKey, packId),
    onCustomizePack: (packId) => openEditTaskPackModal(packId),
    onRenamePack: (packId, nextName) => {
      persistSettings((cur) => ({
        ...cur,
        taskPacks: updateTaskPack(cur.taskPacks, packId, { name: nextName }),
      }));
    },
    onTogglePackCollapsed: (packId, collapsed) => {
      persistSettings((cur) => ({
        ...cur,
        taskPacks: updateTaskPack(cur.taskPacks, packId, { collapsed }),
      }));
    },
    onDeletePack: (packId) => {
      persistSettings((cur) => ({
        ...cur,
        taskPacks: deleteTaskPack(cur.taskPacks, packId),
      }));
    },
    onAssignSessionToPack: (projectKey, sessionId, packId) => {
      const meta = captureSessionMeta(sessionId);
      persistSettings((cur) => ({
        ...cur,
        taskPacks: assignSessionToTaskPack(cur.taskPacks, projectKey, sessionId, packId, meta),
      }));
    },
    onRemoveSessionFromPack: (projectKey, sessionId) => {
      persistSettings((cur) => ({
        ...cur,
        taskPacks: removeSessionFromTaskPacks(cur.taskPacks, projectKey, sessionId),
      }));
    },
    onOpenSession: (sessionId) => {
      if (workspaceTabs.focusThreadIfOpen(sessionId)) return;
      void api.navigate?.openThread(sessionId).catch(() => undefined);
    },
    onOpenFloating: openThreadFloating,
    onSplitRight: (sessionId) => workspaceTabs.openThreadInSplitRight(sessionId),
    onCustomizeThread: openThreadPicker,
    onRequestRefresh: () => scheduleRefresh(),
  });
  const docEnhancer = new DocumentPreviewEnhancer({
    dom: api.dom,
    backend: api.backend,
    getActiveSessionId: () => api.session.getActive()?.id,
    getActiveCwd: () => api.session.getActive()?.cwd ?? undefined,
    getSessionCwd: (sessionId) => {
      const sess = index.sessions.get(sessionId);
      if (sess?.projectKey) {
        const proj = index.projects.get(sess.projectKey);
        if (proj?.cwd) return proj.cwd;
      }
      const active = api.session.getActive();
      if (active?.id === sessionId && active.cwd) return active.cwd;
      return undefined;
    },
    isSessionRemote: (sessionId) => {
      const sess = index.sessions.get(sessionId);
      if (sess) return sess.isRemote;
      const active = api.session.getActive();
      if (active?.id === sessionId) return Boolean(active.isRemote);
      return false;
    },
    isActiveSessionRemote: () => Boolean(api.session.getActive()?.isRemote),
  });
  const quotaOrbDock = new QuotaOrbDockManager(api.dom, api.backend);
  const contextLenPill = new ContextLengthPillManager(api.dom);
  const enterGuard = new ComposerEnterGuard(document);
  const composerRefresh = new ComposerRefreshGuard(api.dom);
  enterGuard.setEnabled(settings.enterInsertsNewline);
  const agentBrowser = new AgentBrowserManager({
    dom: api.dom,
    backend: api.backend,
    onUpdateSettings: (patch) => {
      persistSettings((cur) => ({ ...cur, ...patch }));
    },
  });
  const workspaceIde = new WorkspaceIdeManager({
    pdfViewer: docEnhancer,
    dom: api.dom,
    backend: api.backend,
    getExtraDirs: (rootPath) => {
      const binding = resolveProjectDirBinding(rootPath);
      return getProjectExtraDirs(settings.projectExtraDirs, binding.lookupKeys, rootPath);
    },
    onOpenProjectDirs: (rootPath) => openManageProjectDirs(rootPath),
    onRemoveExtraDir: (rootPath, dirPath) => {
      const binding = resolveProjectDirBinding(rootPath);
      persistSettings((cur) => ({
        ...cur,
        projectExtraDirs: removeProjectExtraDir(
          cur.projectExtraDirs,
          binding.lookupKeys,
          dirPath,
        ),
      }));
    },
  });

  workspaceTabs = new WorkspaceTabsController(api.dom, {
    onRemoteProjectsRecovered: () => scheduleRefresh(),
    resolveProjectIcon: (projectKey) => decorations.resolveProjectIcon(projectKey, settings, index),
    describeHarness: (id) => api.harnesses?.describe(id),
    openNativeThread: (threadId) => {
      void api.navigate?.openThread(threadId).catch(() => undefined);
    },
    openSubthreadFloating: openSubthreadSmart,
    openThreadFloating,
    onCreateTaskPack: (projectKey) => openCreateTaskPackModal(projectKey),
    onManageProjectDirs: (projectKey) => openManageProjectDirs(projectKey),
    onProjectHistory: showProjectHistory,
    onNewChatInProject: (projectKey, doc, signal) =>
      startNativeProjectChat(doc, projectKey, index.projects.get(projectKey)?.hostName, signal),
    onRenameProject: (projectKey) => {
      triggerNativeRename(document, "project", projectKey);
    },
    onRenameThread: (sessionId) => {
      triggerNativeRename(document, "session", sessionId, {
        ensureActiveSession: () => {
          void api.navigate?.openThread(sessionId).catch(() => undefined);
        },
      });
    },
    onCustomizeProject: openProjectPicker,
    onCustomizeThread: openThreadPicker,
    onTogglePinProject: (projectKey) => {
      persistSettings((cur) => {
        const pinnedProjects = cur.pinnedProjects.includes(projectKey)
          ? cur.pinnedProjects.filter((k) => k !== projectKey)
          : [...cur.pinnedProjects, projectKey];
        return { ...cur, pinnedProjects };
      });
    },
    onTogglePinThread: (threadId) => {
      persistSettings((cur) => {
        const pinnedThreads = cur.pinnedThreads.includes(threadId)
          ? cur.pinnedThreads.filter((k) => k !== threadId)
          : [...cur.pinnedThreads, threadId];
        return { ...cur, pinnedThreads };
      });
    },
    onToggleSortProjects: () => {
      persistSettings((cur) => ({
        ...cur,
        sortProjectTabsByStatus: !cur.sortProjectTabsByStatus,
      }));
    },
    onToggleSortThreads: () => {
      persistSettings((cur) => ({
        ...cur,
        sortThreadTabsByStatus: !cur.sortThreadTabsByStatus,
      }));
    },
    onChangeTheme: (theme: ThemeId) => {
      persistSettings((cur) => ({ ...cur, theme }));
    },
    onToggleAgentBrowser: () => {
      agentBrowser.toggleQuickDrawer();
    },
    onArchivedSessionDetected: () => {
      scheduleRefresh();
    },
  });

  const fallbackReturnToChat = (preferredId?: string): void => {
    if (preferredId) {
      const targetRow = document.querySelector<HTMLElement>(
        `[data-cx-region="sidebar"] [data-row-key="session:${CSS.escape(preferredId)}"], ` +
          `[data-cx-region="sidebar"] [data-row-key="recent:${CSS.escape(preferredId)}"]`,
      );
      if (targetRow) {
        targetRow.click();
        return;
      }
    }
    const sidebarRow = document.querySelector<HTMLElement>(
      '[data-cx-region="sidebar"] [data-row-key^="session:"][aria-selected="true"], ' +
        '[data-cx-region="sidebar"] [data-row-key^="session:"], ' +
        '[data-cx-region="sidebar"] [data-row-key^="recent:"]',
    );
    if (sidebarRow) {
      sidebarRow.click();
      return;
    }
    const newChatBtn = document.querySelector<HTMLButtonElement>(
      '[data-cx-region="sidebar"] button[class*="newSession"], ' +
        '[data-cx-region="sidebar"] button[aria-label*="新会话"], ' +
        '[data-cx-region="sidebar"] button[aria-label*="新对话"], ' +
        '[data-cx-region="sidebar"] button[aria-label*="New thread"], ' +
        '[data-cx-region="sidebar"] button[aria-label*="New session"], ' +
        '[data-cx-region="sidebar"] button[aria-label*="New chat"]',
    );
    if (newChatBtn) {
      newChatBtn.click();
    } else if (window.history.length > 1) {
      window.history.back();
    }
  };

  const returnToPreviousConversation = (): void => {
    const candidates: string[] = [];
    if (lastActiveSessionId && !index.isArchived(lastActiveSessionId)) {
      candidates.push(lastActiveSessionId);
    }
    try {
      const stored = window.sessionStorage.getItem(LAST_SESSION_STORAGE_KEY);
      if (stored && !index.isArchived(stored)) candidates.push(stored);
    } catch {
      // Ignore storage failures.
    }
    for (const sid of index.sessions.keys()) {
      if (!index.isArchived(sid)) {
        candidates.push(sid);
        break;
      }
    }
    const targetId = candidates.find((id) => typeof id === "string" && id.trim().length > 0);
    if (targetId && api.navigate) {
      void api.navigate.openThread(targetId).catch(() => {
        fallbackReturnToChat(targetId);
      });
      // Safety net: if `openThread` didn't exit the panel (e.g. archived/deleted target), fall back cleanly.
      window.setTimeout(() => {
        if (disposed) return;
        const hasConv = Boolean(
          document.querySelector('[data-cx-region="conversation"], [data-split-workspace]'),
        );
        if (!hasConv) fallbackReturnToChat(targetId);
      }, 140);
      return;
    }
    fallbackReturnToChat(targetId);
  };

  panelBackBar = new PanelBackBarManager(api.dom, returnToPreviousConversation);

  const visibleThreadIdFor = (session: WebActiveSessionInfo | null): string | undefined =>
    document.visibilityState === "visible" && document.querySelector('[data-split-workspace], [data-cx-region="conversation"]')
      ? session?.id : undefined;

  const runRefresh = (): void => {
    refreshTimer = null;
    if (disposed) return;

    locale = detectLocale();
    isDark = isDarkThemeActive();
    applyThemeMarks(api.dom, settings);
    enterGuard.setEnabled(settings.enterInsertsNewline);

    const activeSession = api.session.getActive();
    composerRefresh.sync(activeSession);
    const visibleThreadId = visibleThreadIdFor(activeSession);
    if (visibleThreadId) tabActivity.markRead(visibleThreadId);
    index.scan(document, activeSession);
    if (activeSession && !index.isArchived(activeSession.id)) {
      rememberActiveSession(activeSession);
    }
    if (lastActiveSessionId && index.isArchived(lastActiveSessionId)) {
      lastActiveSessionId = null;
      lastActiveSessionTitle = "";
      try {
        window.sessionStorage.removeItem(LAST_SESSION_STORAGE_KEY);
      } catch {
        // Ignore restricted sessionStorage.
      }
    }

    // Automatically prune archived conversations from Task Packs & pinned thread tabs!
    const prunedPacks = pruneSessionsFromTaskPacks(settings.taskPacks, (sid) =>
      index.isArchived(sid),
    );
    const prunedPinnedThreads = settings.pinnedThreads.filter((sid) => !index.isArchived(sid));
    const packsChanged = prunedPacks !== settings.taskPacks;
    const pinnedChanged = prunedPinnedThreads.length !== settings.pinnedThreads.length;
    if (packsChanged || pinnedChanged) {
      settings = {
        ...settings,
        ...(packsChanged ? { taskPacks: prunedPacks } : {}),
        ...(pinnedChanged ? { pinnedThreads: prunedPinnedThreads } : {}),
      };
      void api.storage
        .set(serializeSettings(settings))
        .catch((err) => console.error("[remu-studio] failed to persist pruned archived items:", err));
    }

    checkPendingNewPackSession(activeSession);

    if (lastActiveSessionId) {
      const idxSess = index.sessions.get(lastActiveSessionId);
      if (idxSess?.title) lastActiveSessionTitle = idxSess.title;
    }

    serverScroll.setConfig(
      settings.enableServerScroll,
      locale,
      settings.hostTagStyles,
      isDark,
      settings.hiddenHosts,
    );
    serverScroll.sync(document);

    sidebarHeaderFold.sync(document, settings.collapseNewSessionRow, locale);
    decorations.sync(document, settings, index, isDark, locale);

    taskPacks.sync(document, settings, index, activeSession?.id, isDark, locale);
    subthreads.setConfig(settings.enableSubthreadFolding, settings.openSubthreadsInFloatingWindow);
    subthreads.sync(document, index, activeSession?.id, locale, scheduleRefresh);
    sidebarDedup.sync(document);

    floatingWindows.syncContext(settings.theme, isDark, locale);

    workspaceTabs.sync({
      doc: document,
      settings,
      index,
      activeSession,
      visibleThreadId,
      tabActivity,
      isDark,
      locale,
    });

    panelBackBar.sync(document, locale, lastActiveSessionTitle);

    docEnhancer.setConfig({
      enableEmbedPdf: settings.enableEmbedPdf,
      enableTextEditor: settings.enableTextEditor,
      isDark,
      locale,
    });
    docEnhancer.sync(document);

    agentBrowser.setConfig(settings, locale);
    agentBrowser.sync(document);

    workspaceIde.setConfig(settings.enableWorkspaceIde, isDark, locale);
    workspaceIde.sync(document);

    quotaOrbDock.setConfig(settings.dockQuotaOrbInFooter, locale);
    quotaOrbDock.sync(document);
    contextLenPill.sync(document, activeSession, locale);
  };

  const scheduleRefresh = (): void => {
    if (disposed || refreshTimer !== null) return;
    refreshTimer = window.setTimeout(runRefresh, 60);
  };

  // Load persisted settings from shared Host storage.
  void api.storage
    .get()
    .then((raw) => {
      if (disposed) return;
      settings = normalizeSettings(raw);
      runRefresh();
    })
    .catch(() => {
      if (!disposed) runRefresh();
    });

  const stopStorage = api.storage.onChange((raw) => {
    settings = normalizeSettings(raw);
    scheduleRefresh();
  });

  const stopSession = api.session.onChange((next) => {
    composerRefresh.onSessionChange(next);
    rememberActiveSession(next);
    checkPendingNewPackSession(next);
    scheduleRefresh();
  });

  const onExitExtensionPage = (event: Event): void => {
    event.preventDefault();
    returnToPreviousConversation();
  };
  window.addEventListener("remu-studio:exit-page", onExitExtensionPage);

  // A menu click may be cancelled or fail. Only act on confirmed archive state.
  const stopTree = api.threads?.watchTree((tree) => {
    const change = index.updateTree(tree);
    if (change === "tree") scheduleRefresh();
    else if (change === "activity") workspaceTabs.syncActivity();
  });

  // Watch DOM changes in sidebar, theme attributes, live status dots, and panel transitions.
  const OWN_CONTAINERS =
    ".remu-single-chrome, .remu-iframe-layer, .remu-split-shell, .remu-overlay-root, .remu-modal-host, .remu-float-layer, .remu-subcount-mount, .remu-work-ring-mount, .remu-icon-slot-mount, .remu-sticker-mount, .remu-customize-trigger-mount, .remu-host-tab-icon, .remu-host-tab-alias, .remu-host-meta-chip, .remu-host-visibility-section, .remu-panel-back-bar, .remu-new-session-fold-slot, .remu-server-scroll-slot, .remu-doc-tools-mount, .remu-embedpdf-overlay, .remu-editor-overlay, .remu-doc-toast, .remu-pack-list, .remu-native-menu-ext, .remu-new-in-pack-pill, .remu-quota-dock-mount, .remu-copilot-quota-mount, .remu-context-len-mount, .remu-browser-mount, .remu-browser-shell, .remu-browser-quick-overlay, .remu-ide-mount, .remu-ide-shell, .remu-ide-ctx-menu";

  const domObserver = new MutationObserver((records) => {
    for (const m of records) {
      if (isContentMutation(m)) continue;
      const target = m.target as Element;
      if (target instanceof HTMLElement && target.closest(OWN_CONTAINERS) !== null) {
        continue;
      }
      if (m.type === "attributes" && m.attributeName?.startsWith("data-cx-ext-remu-studio-")) {
        continue;
      }
      if (m.type === "childList") {
        // Expiring a held unread dot also releases its title weight and icon glow.
        if (m.removedNodes.length && target instanceof HTMLElement && target.matches('[data-project-activity="ongoing"]')) {
          scheduleRefresh();
          return;
        }
        // Ignore pure extension mount insertions/removals inside foreign parents.
        const touched = [...m.addedNodes, ...m.removedNodes];
        if (
          touched.length > 0 &&
          touched.every(
            (n) => n instanceof HTMLElement && n.hasAttribute("data-cx-web-ext-mount"),
          )
        ) {
          continue;
        }
      }
      scheduleRefresh();
      return;
    }
  });
  domObserver.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      "data-ds-dark-theme",
      "data-phone",
      "data-sidebar-collapsed",
      "lang",
      "aria-expanded",
      "aria-selected",
      "data-state",
      "data-session-status",
      "data-project-activity",
      "data-textpreview-url",
      "data-document-preview",
      "data-textpreview-state",
      "data-sidebar-browser-frame",
      "aria-busy",
      "inert",
      "data-files-state",
      "data-files-root",
    ],
  });

  let readingActivity = false;
  const refreshActivity = async (): Promise<void> => {
    if (disposed || document.hidden || readingActivity || !api.backend || !settings.enableTwoLevelTabs) return;
    readingActivity = true;
    try {
      const snapshot = await api.backend.invoke("tabs.activity") as TabActivitySnapshot | null;
      if (!disposed && !document.hidden && snapshot) {
        if (!tabActivity.update(snapshot)) return;
        const visible = visibleThreadIdFor(api.session.getActive());
        if (visible) tabActivity.markRead(visible);
        // Activity updates need only the tab strip. A pending full refresh already covers it.
        if (refreshTimer === null) workspaceTabs.syncActivity("host");
      }
    } catch {
      // Keep native sidebar and thread tree status available if activity RPC fails.
    } finally {
      readingActivity = false;
    }
  };
  const onVisibilityChange = (): void => {
    scheduleRefresh();
    if (!document.hidden) void refreshActivity();
  };
  const activityTimer = window.setInterval(refreshActivity, 2000);
  document.addEventListener("visibilitychange", onVisibilityChange, { signal: api.signal });
  void refreshActivity();

  // Refresh usage counters without rescanning the shell or sidebar.
  const periodicTimer = window.setInterval(() => {
    if (disposed || document.hidden) return;
    contextLenPill.sync(document, api.session.getActive(), locale);
    quotaOrbDock.sync(document);
  }, 4000);

  applyThemeMarks(api.dom, settings);
  scheduleRefresh();

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (refreshTimer !== null) window.clearTimeout(refreshTimer);
    window.clearInterval(periodicTimer);
    domObserver.disconnect();
    window.removeEventListener("remu-studio:exit-page", onExitExtensionPage);
    window.clearInterval(activityTimer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    stopStorage();
    stopSession();
    stopTree?.();
    clearPendingNewPack();
    activeModalClose?.();
    enterGuard.dispose();
    composerRefresh.dispose();
    agentBrowser.dispose();
    workspaceIde.dispose();
    quotaOrbDock.dispose();
    contextLenPill.dispose();
    docEnhancer.dispose();
    taskPacks.dispose();
    floatingWindows.dispose();
    serverScroll.detach();
    sidebarHeaderFold.dispose();
    sidebarDedup.dispose();
    panelBackBar.dispose();
    decorations.dispose();
    subthreads.dispose();
    workspaceTabs.dispose();
    index.dispose();
    modalHost?.dispose();
    for (const name of ["compact", "dragging-any", ...THEME_MARKS, ...ANIM_MARKS]) {
      safeUnmark(api.dom, document.documentElement, name);
    }
  };

  api.signal.addEventListener("abort", dispose, { once: true });
  return dispose;
}
