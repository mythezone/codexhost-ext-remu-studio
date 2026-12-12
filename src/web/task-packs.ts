/**
 * Sidebar Project Task Packs ("任务包") Container Manager:
 * - Treats each Task Pack strictly as a visual container around CodexHost's REAL native
 *   `[data-thread-branch]` conversation rows using `display: contents` + CSS flex `order`
 *   inside `groupSessions` (zero React DOM reparenting!).
 * - Because packed conversations remain CodexHost's actual native DOM rows, they keep 100%
 *   parity with loose conversations: all 10 SVG working animations, circular icons, card
 *   borders/tints/stickers, native inline rename/pin/archive/delete, native `⋯` & context
 *   menus, native sub-thread folding/badges/floating windows (local & remote), timestamps,
 *   and native drag-and-drop.
 * - For packed sessions currently hidden behind CodexHost's "Show more" overflow button,
 *   renders lightweight fallback rows in the pack's tail slot using persisted `sessionMeta`.
 * - Adds "New Chat in This Pack" (right-click & hover `+`), CJK-IME-safe inline rename,
 *   and project/session native portal menu augmentation.
 */
import { createIconTileElement } from "../shared/icons.js";
import { createHarnessIconElement, createUiIconSvg, type UiIconId } from "../shared/ui-icons.js";
import {
  buildSubagentRelayRingElement,
  buildUnreadGlowRingElement,
  buildWorkingRingElement,
} from "../shared/working-rings.js";
import { getColorMeta, hexToRgba } from "../shared/palette.js";
import { tr, type StudioLocale } from "../shared/i18n.js";
import type { RemuStudioSettings } from "../shared/settings.js";
import {
  findPackContainingSession,
  getPacksForProject,
  type TaskPack,
} from "../shared/task-packs.js";
import { safeMark, safeUnmark, toKebab, type DomBridge } from "./dom-marks.js";
import { attachImeInputKeys, installSidebarRenameImeGuard } from "./ime-guard.js";
import {
  UNGROUPED_PROJECT_KEY,
  extractSessionIdFromRowKey,
  extractWorkspaceKeyFromRowKey,
  findProjectGroupSessions,
  findProjectSection,
  type SessionLiveStatus,
  type SidebarIndex,
} from "./sidebar-index.js";

export interface TaskPackCallbacks {
  describeHarness(harnessId: string): { name: string; icon?: string } | undefined;
  onCreatePack(projectKey: string, initialSessionId?: string): void;
  onManageProjectDirs?(projectKey: string): void;
  onProjectHistory(projectKey: string): void;
  onNewChatInPack(projectKey: string, packId: string): void;
  onCustomizePack(packId: string): void;
  onRenamePack(packId: string, nextName: string): void;
  onTogglePackCollapsed(packId: string, collapsed: boolean): void;
  onDeletePack(packId: string): void;
  onAssignSessionToPack(projectKey: string, sessionId: string, packId: string): void;
  onRemoveSessionFromPack(projectKey: string, sessionId: string): void;
  onOpenSession(sessionId: string): void;
  onOpenFloating(sessionId: string, opts?: { pinned?: boolean; isSubthread?: boolean }): void;
  onSplitRight(sessionId: string): void;
  onCustomizeThread(sessionId: string): void;
  onRequestRefresh(): void;
}

interface PendingSidebarContext {
  readonly kind: "project" | "session";
  readonly projectKey: string;
  readonly sessionId?: string;
  readonly x: number;
  readonly y: number;
  readonly fromContextMenu: boolean;
  readonly at: number;
}

interface ActivePackDrag {
  readonly sessionId: string;
  readonly projectKey: string;
  readonly fromPackId: string | null;
}

interface BranchPackBinding {
  readonly packId: string;
  readonly projectKey: string;
}

function defaultFolderSvg(): string {
  return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/><path d="M3 10h18" opacity="0.45"/></svg>';
}

function findEnclosingProjectKey(el: Element, index: SidebarIndex, sid?: string): string | null {
  const sidebarGroup = el.closest<HTMLElement>("[data-sidebar-group]");
  const groupKeyAttr = sidebarGroup?.getAttribute("data-sidebar-group");
  if (groupKeyAttr && groupKeyAttr !== UNGROUPED_PROJECT_KEY) {
    return groupKeyAttr;
  }
  const groupSessions =
    el.closest<HTMLElement>('[role="group"][class*="groupSessions"]') ??
    el.closest<HTMLElement>('[role="group"]:not(.remu-pack-children)');
  const groupSection =
    groupSessions?.closest<HTMLElement>('[class*="groupSection"]') ?? groupSessions?.parentElement;
  const projectRow = groupSection?.querySelector<HTMLElement>(':scope > [data-row-key^="workspace:"], [data-row-key^="workspace:"]');
  if (projectRow) {
    const k = extractWorkspaceKeyFromRowKey(projectRow.getAttribute("data-row-key"));
    if (k) return k;
  }
  if (sid) {
    const indexed = index.sessions.get(sid)?.projectKey;
    if (indexed && indexed !== UNGROUPED_PROJECT_KEY) return indexed;
  }
  return null;
}

function closeNativeOpenMenu(menuEl?: HTMLElement | null): void {
  const evt = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  menuEl?.dispatchEvent(evt);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}

/** Find a project's native CodexHost "New session" (`+`) button inside its sidebar workspace row. */
export function findProjectNewSessionButton(
  doc: Document,
  projectKey: string,
): HTMLButtonElement | null {
  const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');
  if (!sidebar) return null;
  for (const row of sidebar.querySelectorAll<HTMLElement>('[data-row-key^="workspace:"]')) {
    if (extractWorkspaceKeyFromRowKey(row.getAttribute("data-row-key")) !== projectKey) continue;
    const actions = row.querySelector<HTMLElement>('[class*="rowActions"]');
    if (!actions) return null;
    const btn = actions.querySelector<HTMLButtonElement>(
      'button[class*="iconButton"]:not([aria-haspopup])',
    );
    if (btn) return btn;
    // Fallback: last non-extension button without aria-haspopup inside rowActions
    const fallback = [...actions.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => !b.classList.contains("remu-customize-trigger") && !b.getAttribute("aria-haspopup"),
    );
    return fallback ?? null;
  }
  return null;
}

/**
 * Programmatically trigger CodexHost's native Rename modal for a sidebar Project (`workspace:<key>`)
 * or Conversation (`session:<id>`). For sessions not currently rendered in the sidebar (e.g., folded
 * sub-threads or older sessions behind "Show more"), activates the session first and dispatches
 * CodexHost's native `session.rename` shortcut (`Alt+Meta+G` / `Alt+Ctrl+G`).
 */
export function triggerNativeRename(
  doc: Document,
  kind: "project" | "session",
  key: string,
  opts?: { ensureActiveSession?: () => void },
): void {
  const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');

  const findVisibleRow = (): HTMLElement | null => {
    if (!sidebar) return null;
    if (kind === "project") {
      for (const row of sidebar.querySelectorAll<HTMLElement>('[data-row-key^="workspace:"]')) {
        if (extractWorkspaceKeyFromRowKey(row.getAttribute("data-row-key")) !== key) continue;
        const r = row.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return row;
      }
      return null;
    }
    for (const row of sidebar.querySelectorAll<HTMLElement>(
      ':is([data-row-key^="session:"], [data-row-key^="recent:"])',
    )) {
      if (extractSessionIdFromRowKey(row.getAttribute("data-row-key")) !== key) continue;
      const r = row.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return row;
    }
    return null;
  };

  const dispatchRenameShortcut = (): void => {
    const isMac = /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
    const evt = new KeyboardEvent("keydown", {
      key: "g",
      code: "KeyG",
      altKey: true,
      metaKey: isMac,
      ctrlKey: !isMac,
      bubbles: true,
      cancelable: true,
    });
    (doc.activeElement instanceof HTMLElement ? doc.activeElement : doc.body).dispatchEvent(evt);
  };

  const row = findVisibleRow();
  if (!row) {
    if (kind === "session") {
      opts?.ensureActiveSession?.();
      window.setTimeout(dispatchRenameShortcut, 200);
    }
    return;
  }

  // Open the native Radix DropdownMenu (`⋯`) or ContextMenu on the sidebar row.
  const triggerBtn = [...row.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')].find(
    (b) => !b.closest(".remu-pack-header-slot, .remu-pack-tail-slot, .remu-customize-trigger-mount"),
  );
  const openMenu = (useClickFallback: boolean): void => {
    if (triggerBtn) {
      if (!useClickFallback) {
        triggerBtn.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: 1,
            pointerType: "mouse",
          }),
        );
        triggerBtn.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: 0,
            pointerType: "mouse",
          }),
        );
      } else {
        triggerBtn.click();
      }
    } else {
      const r = row.getBoundingClientRect();
      row.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: Math.round(r.left + 12),
          clientY: Math.round(r.top + r.height / 2),
        }),
      );
    }
  };

  openMenu(false);

  let attempts = 0;
  let triedClickFallback = false;
  const pollForRenameItem = (): void => {
    attempts += 1;
    const menus = [...doc.querySelectorAll<HTMLElement>('[role="menu"]')].filter((m) => {
      if (m.classList.contains("remu-context-menu")) return false;
      const r = m.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    const nativeMenu = menus[menus.length - 1];
    if (nativeMenu) {
      const renameItem = [
        ...nativeMenu.querySelectorAll<HTMLElement>('[role="menuitem"]:not(.remu-native-menu-item)'),
      ].find((el) => {
        const txt = el.textContent?.trim() ?? "";
        return /^(?:重命名|rename)\b/i.test(txt) || /(?:^|\s)(?:重命名|rename)(?:\s|$)/i.test(txt);
      });
      if (renameItem) {
        renameItem.click();
        return;
      }
      if (attempts >= 5) {
        // Menu opened without a Rename entry (e.g. remote read-only workspace); dismiss cleanly.
        closeNativeOpenMenu(nativeMenu);
        return;
      }
    } else if (attempts === 3 && !triedClickFallback && triggerBtn) {
      triedClickFallback = true;
      openMenu(true);
    }

    if (attempts < 16) {
      window.setTimeout(pollForRenameItem, 25);
    } else if (kind === "session") {
      opts?.ensureActiveSession?.();
      window.setTimeout(dispatchRenameShortcut, 180);
    }
  };

  window.setTimeout(pollForRenameItem, 25);
}

/** Collect all currently rendered top-level session IDs inside a project's sidebar `groupSessions`. */
export function collectProjectRenderedSessionIds(doc: Document, projectKey: string): Set<string> {
  const out = new Set<string>();
  const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');
  if (!sidebar) return out;
  for (const row of sidebar.querySelectorAll<HTMLElement>('[data-row-key^="workspace:"]')) {
    if (extractWorkspaceKeyFromRowKey(row.getAttribute("data-row-key")) !== projectKey) continue;
    const section = findProjectSection(row);
    const gs = findProjectGroupSessions(section);
    if (!gs) break;
    for (const child of Array.from(gs.children) as HTMLElement[]) {
      if (child.classList.contains("remu-pack-list")) continue;
      const bid = child.getAttribute("data-thread-branch");
      if (bid) {
        out.add(bid);
        continue;
      }
      const sRow = child.matches('[data-row-key^="session:"]')
        ? child
        : child.querySelector<HTMLElement>('[data-row-key^="session:"]');
      const sid = extractSessionIdFromRowKey(sRow?.getAttribute("data-row-key") ?? null);
      if (sid) out.add(sid);
    }
    break;
  }
  return out;
}

export class TaskPackManager {
  private readonly packMounts = new Map<HTMLElement, { container: HTMLElement; dispose(): void }>();
  private readonly mountSigs = new WeakMap<HTMLElement, string>();
  private readonly packGroupSessions = new Set<HTMLElement>();
  private readonly inPackEls = new Set<HTMLElement>();
  private readonly hiddenRows = new Set<HTMLElement>();
  private readonly branchPackMap = new WeakMap<HTMLElement, BranchPackBinding>();
  private readonly projectDropBound = new WeakSet<HTMLElement>();
  private readonly groupSessionsDropBound = new WeakSet<HTMLElement>();
  private readonly abort = new AbortController();

  private overlayMount: { container: HTMLElement; dispose(): void } | null = null;
  private contextMenuEl: HTMLElement | null = null;
  private pendingCtx: PendingSidebarContext | null = null;
  private activeDrag: ActivePackDrag | null = null;
  private hoverDropPackId: string | null = null;
  private inlineRenamePackId: string | null = null;

  private latestSettings: RemuStudioSettings | null = null;
  private latestIndex: SidebarIndex | null = null;
  private latestLocale: StudioLocale = "zh-CN";
  private menuObserver: MutationObserver | null = null;

  constructor(
    private readonly dom: DomBridge,
    private readonly callbacks: TaskPackCallbacks,
  ) {
    installSidebarRenameImeGuard(this.abort.signal);
    this.wireGlobalListeners();
  }

  private wireGlobalListeners(): void {
    const sig = this.abort.signal;

    // 1. Track right-clicks & `⋯` clicks on Sidebar Project/Session rows to augment native menus!
    document.addEventListener(
      "contextmenu",
      (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        if (!target || !this.latestIndex) return;
        const sidebar = target.closest('[data-cx-region="sidebar"]');
        if (!sidebar) return;
        // Let our own Task Pack header/fallback rows handle their own contextmenu directly.
        if (target.closest(".remu-pack-header-slot, .remu-pack-tail-slot")) return;

        const projectRow = target.closest<HTMLElement>('[data-row-key^="workspace:"]');
        if (projectRow) {
          const projectKey = extractWorkspaceKeyFromRowKey(projectRow.getAttribute("data-row-key"));
          if (projectKey && projectKey !== UNGROUPED_PROJECT_KEY) {
            this.recordPendingContext({
              kind: "project",
              projectKey,
              x: event.clientX,
              y: event.clientY,
              fromContextMenu: true,
              at: Date.now(),
            });
          }
          return;
        }

        const sessionRow = target.closest<HTMLElement>('[data-row-key^="session:"]');
        if (sessionRow) {
          // Do not inject Task Pack actions onto nested sub-thread rows; only top-level conversations.
          if (sessionRow.closest('[data-thread-branch] > [role="group"]')) return;
          const sid = extractSessionIdFromRowKey(sessionRow.getAttribute("data-row-key"));
          if (!sid) return;
          const projectKey = findEnclosingProjectKey(sessionRow, this.latestIndex, sid);
          if (projectKey && projectKey !== UNGROUPED_PROJECT_KEY) {
            this.recordPendingContext({
              kind: "session",
              projectKey,
              sessionId: sid,
              x: event.clientX,
              y: event.clientY,
              fromContextMenu: true,
              at: Date.now(),
            });
          }
        }
      },
      { capture: true, signal: sig },
    );

    // Also augment when user opens a Project/Session row menu via its native `⋯` button!
    document.addEventListener(
      "click",
      (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        if (!target || !this.latestIndex) return;
        const menuTrigger = target.closest<HTMLElement>(
          '[data-cx-region="sidebar"] button[aria-haspopup="menu"]',
        );
        if (!menuTrigger || menuTrigger.closest(".remu-pack-header-slot, .remu-pack-tail-slot")) {
          return;
        }

        const projectRow = menuTrigger.closest<HTMLElement>('[data-row-key^="workspace:"]');
        if (projectRow) {
          const projectKey = extractWorkspaceKeyFromRowKey(projectRow.getAttribute("data-row-key"));
          if (projectKey && projectKey !== UNGROUPED_PROJECT_KEY) {
            const rect = menuTrigger.getBoundingClientRect();
            this.recordPendingContext({
              kind: "project",
              projectKey,
              x: rect.left,
              y: rect.bottom + 4,
              fromContextMenu: false,
              at: Date.now(),
            });
          }
          return;
        }

        const sessionRow = menuTrigger.closest<HTMLElement>('[data-row-key^="session:"]');
        if (sessionRow) {
          if (sessionRow.closest('[data-thread-branch] > [role="group"]')) return;
          const sid = extractSessionIdFromRowKey(sessionRow.getAttribute("data-row-key"));
          if (!sid) return;
          const projectKey = findEnclosingProjectKey(sessionRow, this.latestIndex, sid);
          if (projectKey && projectKey !== UNGROUPED_PROJECT_KEY) {
            const rect = menuTrigger.getBoundingClientRect();
            this.recordPendingContext({
              kind: "session",
              projectKey,
              sessionId: sid,
              x: rect.left,
              y: rect.bottom + 4,
              fromContextMenu: false,
              at: Date.now(),
            });
          }
        }
      },
      { capture: true, signal: sig },
    );

    // 2. Watch for CodexHost native portal `[role="menu"]` opening to inject Task Pack menu items!
    this.menuObserver = new MutationObserver(() => {
      if (!this.pendingCtx) return;
      if (Date.now() - this.pendingCtx.at > 450) {
        this.pendingCtx = null;
        return;
      }
      this.tryAugmentNativeMenu();
    });
    this.menuObserver.observe(document.body, { childList: true, subtree: true });

    // 3. Track HTML5 dragstart on native sidebar session rows (both loose AND inside Task Packs!).
    document.addEventListener(
      "dragstart",
      (event: DragEvent) => {
        const target = event.target as HTMLElement | null;
        if (!target || !this.latestIndex) return;
        if (target.closest(".remu-pack-fallback-row")) return; // handled directly by fallback row
        const sessionRow = target.closest<HTMLElement>(
          '[data-cx-region="sidebar"] [data-row-key^="session:"]',
        );
        if (!sessionRow) return;
        // Nested sub-threads are not individually packable; only top-level conversations.
        if (sessionRow.closest('[data-thread-branch] > [role="group"]')) return;
        const sid = extractSessionIdFromRowKey(sessionRow.getAttribute("data-row-key"));
        if (!sid) return;
        const projectKey = findEnclosingProjectKey(sessionRow, this.latestIndex, sid);
        if (!projectKey || projectKey === UNGROUPED_PROJECT_KEY) return;

        const branch = sessionRow.closest<HTMLElement>("[data-thread-branch]");
        const boundPackId =
          (branch ? this.branchPackMap.get(branch)?.packId : undefined) ??
          (this.latestSettings
            ? findPackContainingSession(this.latestSettings.taskPacks, projectKey, sid)?.id
            : undefined) ??
          null;

        this.activeDrag = { sessionId: sid, projectKey, fromPackId: boundPackId };
      },
      { capture: true, signal: sig },
    );

    document.addEventListener(
      "dragend",
      () => {
        this.activeDrag = null;
        this.clearAllDropHighlights();
      },
      { capture: true, signal: sig },
    );

    // 4. Close our own floating context menu on outside pointerdown or Escape.
    document.addEventListener(
      "pointerdown",
      (event: PointerEvent) => {
        const target = event.target as Node | null;
        if (this.contextMenuEl && target && !this.contextMenuEl.contains(target)) {
          this.closeContextMenu();
        }
      },
      { capture: true, signal: sig },
    );
    window.addEventListener(
      "keydown",
      (event: KeyboardEvent) => {
        if (event.key === "Escape") this.closeContextMenu();
      },
      { capture: true, signal: sig },
    );
  }

  private setPackDropHighlight(packId: string | null): void {
    if (this.hoverDropPackId === packId) return;
    if (this.hoverDropPackId) {
      for (const el of document.querySelectorAll(
        `.remu-pack-header-slot[data-remu-pack-id="${CSS.escape(this.hoverDropPackId)}"].is-drop-target`,
      )) {
        el.classList.remove("is-drop-target");
      }
      for (const el of this.inPackEls) {
        if (this.branchPackMap.get(el)?.packId === this.hoverDropPackId) {
          safeUnmark(this.dom, el, "pack-drop-hover");
        }
      }
    }
    this.hoverDropPackId = packId;
    if (packId) {
      for (const el of document.querySelectorAll(
        `.remu-pack-header-slot[data-remu-pack-id="${CSS.escape(packId)}"]`,
      )) {
        el.classList.add("is-drop-target");
      }
      for (const el of this.inPackEls) {
        if (this.branchPackMap.get(el)?.packId === packId) {
          safeMark(this.dom, el, "pack-drop-hover");
        }
      }
    }
  }

  private clearAllDropHighlights(): void {
    this.setPackDropHighlight(null);
    for (const el of document.querySelectorAll(".is-drop-target, .is-pack-drop-out")) {
      el.classList.remove("is-drop-target", "is-pack-drop-out");
    }
  }

  private recordPendingContext(ctx: PendingSidebarContext): void {
    this.pendingCtx = ctx;
    this.closeContextMenu();
    requestAnimationFrame(() => {
      if (this.pendingCtx !== ctx) return;
      if (this.tryAugmentNativeMenu()) return;
      window.setTimeout(() => {
        if (this.pendingCtx !== ctx) return;
        if (this.tryAugmentNativeMenu()) return;
        this.pendingCtx = null;
        if (ctx.fromContextMenu) {
          this.openFallbackRowMenu(ctx);
        }
      }, 60);
    });
  }

  private tryAugmentNativeMenu(): boolean {
    const ctx = this.pendingCtx;
    if (!ctx || !this.latestSettings) return false;
    const menus = [...document.querySelectorAll<HTMLElement>('[role="menu"]')].filter((m) => {
      if (m.classList.contains("remu-context-menu")) return false;
      const r = m.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    const nativeMenu = menus[menus.length - 1];
    if (!nativeMenu) return false;
    if (nativeMenu.querySelector('[data-remu-injected-menu="1"]')) {
      this.pendingCtx = null;
      return true;
    }

    this.pendingCtx = null;
    const locale = this.latestLocale;
    const frag = document.createElement("div");
    frag.className = "remu-native-menu-ext";
    frag.dataset.remuInjectedMenu = "1";

    const sep = document.createElement("div");
    sep.className = "remu-native-menu-sep";
    sep.setAttribute("role", "separator");
    frag.append(sep);

    if (ctx.kind === "project") {
      frag.append(this.makeNativeMenuButton(
        tr(locale, "projectHistory"),
        "project-history",
        () => {
          closeNativeOpenMenu(nativeMenu);
          this.callbacks.onProjectHistory(ctx.projectKey);
        },
        "search",
      ));
      const btn = this.makeNativeMenuButton(
        tr(locale, "taskPackNew"),
        "new-task-pack",
        () => {
          closeNativeOpenMenu(nativeMenu);
          this.callbacks.onCreatePack(ctx.projectKey);
        },
        "folderPlus",
      );
      frag.append(btn);
      const proj = this.latestIndex?.projects.get(ctx.projectKey);
      if (!proj?.isRemote && this.callbacks.onManageProjectDirs) {
        frag.append(
          this.makeNativeMenuButton(
            tr(locale, "projectDirsManage"),
            "manage-project-dirs",
            () => {
              closeNativeOpenMenu(nativeMenu);
              this.callbacks.onManageProjectDirs?.(ctx.projectKey);
            },
            "folderOpen",
          ),
        );
      }
    } else if (ctx.kind === "session" && ctx.sessionId) {
      const sid = ctx.sessionId;
      const packs = getPacksForProject(this.latestSettings.taskPacks, ctx.projectKey);
      const currentPack = findPackContainingSession(
        this.latestSettings.taskPacks,
        ctx.projectKey,
        sid,
      );

      if (packs.length > 0) {
        const subWrap = document.createElement("div");
        subWrap.className = "remu-native-menu-subwrap";

        const toggleBtn = this.makeNativeMenuButton(
          tr(locale, currentPack ? "taskPackMoveTo" : "taskPackAddTo"),
          "toggle-pack-list",
          () => {
            listEl.hidden = !listEl.hidden;
          },
          "folder",
          "chevronDown",
        );

        const listEl = document.createElement("div");
        listEl.className = "remu-native-menu-packlist";
        listEl.hidden = packs.length > 4;

        for (const pack of packs) {
          const isMember = currentPack?.id === pack.id;
          const item = document.createElement("button");
          item.type = "button";
          item.className = `remu-native-menu-item remu-native-menu-pack-opt ${isMember ? "is-current" : ""}`;
          item.setAttribute("role", "menuitem");
          item.dataset.remuMenuAction = "assign-task-pack";
          item.dataset.remuPackId = pack.id;
          const ic = document.createElement("span");
          ic.className = "remu-ctx-icon";
          ic.append(createUiIconSvg(isMember ? "check" : "branch", 12));
          const tx = document.createElement("span");
          tx.textContent = `${pack.name} (${pack.sessionIds.length})`;
          item.append(ic, tx);
          item.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            closeNativeOpenMenu(nativeMenu);
            if (!isMember) {
              this.callbacks.onAssignSessionToPack(ctx.projectKey, sid, pack.id);
            }
          });
          listEl.append(item);
        }

        subWrap.append(toggleBtn, listEl);
        frag.append(subWrap);
      }

      if (currentPack) {
        frag.append(
          this.makeNativeMenuButton(
            tr(locale, "taskPackRemoveFrom"),
            "remove-from-pack",
            () => {
              closeNativeOpenMenu(nativeMenu);
              this.callbacks.onRemoveSessionFromPack(ctx.projectKey, sid);
            },
            "return",
          ),
        );
      }

      frag.append(
        this.makeNativeMenuButton(
          tr(locale, "taskPackNewWithChat"),
          "new-task-pack-with-chat",
          () => {
            closeNativeOpenMenu(nativeMenu);
            this.callbacks.onCreatePack(ctx.projectKey, sid);
          },
          "sparkles",
        ),
      );
    }

    nativeMenu.append(frag);
    return true;
  }

  private makeNativeMenuButton(
    label: string,
    action: string,
    onClick: () => void,
    icon?: UiIconId,
    trailingIcon?: UiIconId,
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "remu-native-menu-item";
    btn.setAttribute("role", "menuitem");
    btn.dataset.remuMenuAction = action;
    if (icon) {
      const ic = document.createElement("span");
      ic.className = "remu-ctx-icon";
      ic.append(createUiIconSvg(icon, 13));
      btn.append(ic);
    }
    const tx = document.createElement("span");
    tx.className = "remu-ctx-item-label";
    tx.textContent = label;
    btn.append(tx);
    if (trailingIcon) {
      const trIc = document.createElement("span");
      trIc.className = "remu-ctx-icon remu-ctx-trailing-icon";
      trIc.append(createUiIconSvg(trailingIcon, 12));
      btn.append(trIc);
    }
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  private openFallbackRowMenu(ctx: PendingSidebarContext): void {
    const locale = this.latestLocale;
    const items: Array<{ label: string; icon?: UiIconId; run: () => void }> = [];
    if (ctx.kind === "project") {
      items.push({
        label: tr(locale, "projectHistory"),
        icon: "search",
        run: () => this.callbacks.onProjectHistory(ctx.projectKey),
      });
      items.push({
        label: tr(locale, "taskPackNew"),
        icon: "folderPlus",
        run: () => this.callbacks.onCreatePack(ctx.projectKey),
      });
      const proj = this.latestIndex?.projects.get(ctx.projectKey);
      if (!proj?.isRemote && this.callbacks.onManageProjectDirs) {
        items.push({
          label: tr(locale, "projectDirsManage"),
          icon: "folderOpen",
          run: () => this.callbacks.onManageProjectDirs?.(ctx.projectKey),
        });
      }
    } else if (ctx.kind === "session" && ctx.sessionId && this.latestSettings) {
      const sid = ctx.sessionId;
      const packs = getPacksForProject(this.latestSettings.taskPacks, ctx.projectKey);
      const currentPack = findPackContainingSession(this.latestSettings.taskPacks, ctx.projectKey, sid);
      for (const pack of packs) {
        if (currentPack?.id === pack.id) continue;
        items.push({
          label: `${tr(locale, "taskPackAddTo")}「${pack.name}」`,
          icon: "folder",
          run: () => this.callbacks.onAssignSessionToPack(ctx.projectKey, sid, pack.id),
        });
      }
      if (currentPack) {
        items.push({
          label: tr(locale, "taskPackRemoveFrom"),
          icon: "return",
          run: () => this.callbacks.onRemoveSessionFromPack(ctx.projectKey, sid),
        });
      }
      items.push({
        label: tr(locale, "taskPackNewWithChat"),
        icon: "sparkles",
        run: () => this.callbacks.onCreatePack(ctx.projectKey, sid),
      });
    }
    if (items.length > 0) this.openContextMenu(ctx.x, ctx.y, items);
  }

  sync(
    doc: Document,
    settings: RemuStudioSettings,
    index: SidebarIndex,
    activeSessionId: string | undefined,
    isDark: boolean,
    locale: StudioLocale,
  ): void {
    this.latestSettings = settings;
    this.latestIndex = index;
    this.latestLocale = locale;

    const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');
    if (!sidebar) return;

    const liveContainers = new Set<HTMLElement>();
    const nextPackGroupSessions = new Set<HTMLElement>();
    const nextInPackEls = new Set<HTMLElement>();
    const nextHidden = new Set<HTMLElement>();

    const projectRows = sidebar.querySelectorAll<HTMLElement>('[data-row-key^="workspace:"]');
    for (const projectRow of projectRows) {
      const projectKey = extractWorkspaceKeyFromRowKey(projectRow.getAttribute("data-row-key"));
      if (!projectKey || projectKey === UNGROUPED_PROJECT_KEY) continue;

      this.ensureProjectDropOutBinding(projectRow, projectKey);

      const packs = getPacksForProject(settings.taskPacks, projectKey);
      const groupSection = findProjectSection(projectRow);
      if (!groupSection) continue;
      const expanded = projectRow.getAttribute("aria-expanded") !== "false";
      const groupSessions = findProjectGroupSessions(groupSection);
      if (groupSessions) {
        this.ensureGroupSessionsDropBinding(groupSessions, projectKey);
      }

      if (packs.length === 0 || !expanded) continue;

      // Index all real native top-level session branches inside this project's `groupSessions`.
      const nativeBranchBySid = new Map<string, HTMLElement>();
      if (groupSessions) {
        safeMark(this.dom, groupSessions, "has-packs");
        nextPackGroupSessions.add(groupSessions);

        for (const child of Array.from(groupSessions.children) as HTMLElement[]) {
          if (child.classList.contains("remu-pack-list")) continue;
          const branchId = child.getAttribute("data-thread-branch");
          if (branchId) {
            nativeBranchBySid.set(branchId, child);
            continue;
          }
          const sRow = child.matches('[data-row-key^="session:"]')
            ? child
            : child.querySelector<HTMLElement>('[data-row-key^="session:"]');
          const sid = extractSessionIdFromRowKey(sRow?.getAttribute("data-row-key") ?? null);
          if (sid) nativeBranchBySid.set(sid, child);
        }
      }

      // Position real native `[data-thread-branch]` rows directly beneath their owning Task Pack
      // header via CSS flex `order` (zero DOM reparenting!). Collect overflow sessions not yet in DOM.
      const overflowSidsByPack = new Map<string, string[]>();
      const visibleCountByPack = new Map<string, number>();

      for (let pIdx = 0; pIdx < packs.length; pIdx += 1) {
        const pack = packs[pIdx];
        const baseOrder = (pIdx + 1) * 1000;
        const accentColor = pack.color
          ? getColorMeta(pack.color).swatch
          : pack.icon
            ? getColorMeta(pack.icon.color).swatch
            : "";

        const overflowSids: string[] = [];
        let visibleNativeCount = 0;

        for (let sIdx = 0; sIdx < pack.sessionIds.length; sIdx += 1) {
          const sid = pack.sessionIds[sIdx];
          if (index.isArchived(sid)) continue;
          const branch = nativeBranchBySid.get(sid);
          if (branch) {
            this.branchPackMap.set(branch, { packId: pack.id, projectKey });
            if (pack.collapsed) {
              safeMark(this.dom, branch, "packed-hidden");
              nextHidden.add(branch);
              safeUnmark(this.dom, branch, "in-pack");
              branch.style.removeProperty("order");
              branch.style.removeProperty("--remu-pack-accent");
            } else {
              safeUnmark(this.dom, branch, "packed-hidden");
              safeMark(this.dom, branch, "in-pack");
              branch.style.order = String(baseOrder + 1 + sIdx);
              if (accentColor) branch.style.setProperty("--remu-pack-accent", accentColor);
              else branch.style.removeProperty("--remu-pack-accent");
              nextInPackEls.add(branch);
              visibleNativeCount += 1;
            }
          } else {
            overflowSids.push(sid);
          }
        }

        overflowSidsByPack.set(pack.id, overflowSids);
        visibleCountByPack.set(pack.id, visibleNativeCount);
      }

      // Mount ONE `.remu-pack-list` container inside `groupSessions` (`display: contents` so each
      // pack header/tail participates directly in `groupSessions`'s flex column `order`!),
      // or inside `groupSection` when the project currently has 0 native sessions.
      const hostTarget = groupSessions ?? groupSection;
      liveContainers.add(hostTarget);

      let mount = this.packMounts.get(hostTarget);
      if (!mount || !mount.container.isConnected || mount.container.parentElement !== hostTarget) {
        mount?.dispose();
        mount = this.dom.mount(hostTarget, "append") ?? undefined;
        if (mount) {
          mount.container.className = "remu-pack-list";
          if (!groupSessions) {
            mount.container.classList.add("is-standalone-host");
          }
          this.packMounts.set(hostTarget, mount);
          this.mountSigs.delete(hostTarget);
        }
      }
      if (!mount) continue;

      const sig = JSON.stringify({
        isDark,
        locale,
        iconPackStyle: settings.iconPackStyle,
        activeSessionId: activeSessionId ?? "",
        renaming: this.inlineRenamePackId ?? "",
        standalone: !groupSessions,
        packs: packs.map((p, pIdx) => ({
          idx: pIdx,
          id: p.id,
          name: p.name,
          icon: p.icon,
          color: p.color,
          borderStyle: p.borderStyle,
          collapsed: p.collapsed,
          totalCount: p.sessionIds.filter((sid) => !index.isArchived(sid)).length,
          visibleNative: visibleCountByPack.get(p.id) ?? 0,
          packStatus: this.aggregatePackStatus(p, index),
          overflow: (overflowSidsByPack.get(p.id) ?? []).map((sid) => {
            const s = index.sessions.get(sid);
            const n = index.tree.nodes[sid];
            const meta = p.sessionMeta?.[sid];
            return {
              sid,
              t: s?.title ?? n?.title ?? meta?.title ?? "",
              st: s?.status ?? n?.status ?? "",
              h: s?.harnessId ?? n?.harnessId ?? meta?.harnessId ?? "",
              ic: settings.threadIcons[sid],
              dc: settings.threadDecorations[sid],
            };
          }),
        })),
      });

      if (this.mountSigs.get(hostTarget) === sig) continue;
      this.mountSigs.set(hostTarget, sig);

      const frag = document.createDocumentFragment();
      for (let pIdx = 0; pIdx < packs.length; pIdx += 1) {
        const pack = packs[pIdx];
        const baseOrder = (pIdx + 1) * 1000;
        const overflowSids = overflowSidsByPack.get(pack.id) ?? [];

        frag.append(
          this.renderPackHeaderSlot(
            pack,
            baseOrder,
            settings,
            index,
            activeSessionId,
            isDark,
            locale,
          ),
        );

        if (!pack.collapsed) {
          frag.append(
            this.renderPackTailSlot(
              pack,
              baseOrder + 990,
              overflowSids,
              settings,
              index,
              activeSessionId,
              isDark,
              locale,
            ),
          );
        }
      }
      mount.container.replaceChildren(frag);
    }

    // Reset any branches that left a Task Pack or were expanded/unpacked.
    for (const oldEl of this.inPackEls) {
      if (!nextInPackEls.has(oldEl)) {
        safeUnmark(this.dom, oldEl, "in-pack");
        safeUnmark(this.dom, oldEl, "pack-drop-hover");
        oldEl.style.removeProperty("order");
        oldEl.style.removeProperty("--remu-pack-accent");
        this.branchPackMap.delete(oldEl);
      }
    }
    this.inPackEls.clear();
    for (const el of nextInPackEls) this.inPackEls.add(el);

    for (const oldEl of this.hiddenRows) {
      if (!nextHidden.has(oldEl)) {
        safeUnmark(this.dom, oldEl, "packed-hidden");
      }
    }
    this.hiddenRows.clear();
    for (const el of nextHidden) this.hiddenRows.add(el);

    for (const oldGs of this.packGroupSessions) {
      if (!nextPackGroupSessions.has(oldGs)) {
        safeUnmark(this.dom, oldGs, "has-packs");
      }
    }
    this.packGroupSessions.clear();
    for (const gs of nextPackGroupSessions) this.packGroupSessions.add(gs);

    for (const [hostTarget, mount] of this.packMounts) {
      if (!liveContainers.has(hostTarget) || !hostTarget.isConnected) {
        mount.dispose();
        this.packMounts.delete(hostTarget);
        this.mountSigs.delete(hostTarget);
      }
    }
  }

  private aggregatePackStatus(
    pack: TaskPack,
    index: SidebarIndex,
  ): SessionLiveStatus | "awaiting-subs" {
    let status: SessionLiveStatus | "awaiting-subs" = "";
    for (const sid of pack.sessionIds) {
      if (index.isArchived(sid)) continue;
      const s = index.sessions.get(sid);
      const st = s?.status ?? "";
      if (st === "waiting") return "waiting";
      if (st === "running") status = "running";
      else if (s?.awaitingSubthreads && status !== "running") status = "awaiting-subs";
      else if ((st === "done" || s?.hasUnreadSubthreads) && !status) status = "done";
    }
    return status;
  }

  private ensureProjectDropOutBinding(projectRow: HTMLElement, projectKey: string): void {
    if (this.projectDropBound.has(projectRow)) return;
    this.projectDropBound.add(projectRow);

    projectRow.addEventListener(
      "dragover",
      (e: DragEvent) => {
        if (!this.activeDrag || !this.activeDrag.fromPackId || this.activeDrag.projectKey !== projectKey) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        this.setPackDropHighlight(null);
        projectRow.classList.add("is-pack-drop-out");
      },
      { signal: this.abort.signal },
    );

    projectRow.addEventListener(
      "dragleave",
      () => {
        projectRow.classList.remove("is-pack-drop-out");
      },
      { signal: this.abort.signal },
    );

    projectRow.addEventListener(
      "drop",
      (e: DragEvent) => {
        projectRow.classList.remove("is-pack-drop-out");
        if (!this.activeDrag || !this.activeDrag.fromPackId || this.activeDrag.projectKey !== projectKey) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const { sessionId } = this.activeDrag;
        this.activeDrag = null;
        this.clearAllDropHighlights();
        this.callbacks.onRemoveSessionFromPack(projectKey, sessionId);
      },
      { signal: this.abort.signal },
    );
  }

  /**
   * Capture-phase dragover/drop on `groupSessions` handles:
   * 1) Dropping a same-project conversation onto any real native row currently inside a Task Pack
   *    (moves it into that Task Pack!).
   * 2) Dropping a packed conversation back onto a loose native row / empty space in `groupSessions`
   *    (removes it from its Task Pack and restores it to the project root!).
   */
  private ensureGroupSessionsDropBinding(groupSessions: HTMLElement, projectKey: string): void {
    if (this.groupSessionsDropBound.has(groupSessions)) return;
    this.groupSessionsDropBound.add(groupSessions);

    const resolveTargetBranch = (target: EventTarget | null): HTMLElement | null => {
      if (!(target instanceof HTMLElement)) return null;
      if (target.closest(".remu-pack-header-slot, .remu-pack-tail-slot")) return null;
      let cur: HTMLElement | null = target;
      while (cur && cur !== groupSessions) {
        if (cur.parentElement === groupSessions) return cur;
        cur = cur.parentElement;
      }
      return null;
    };

    groupSessions.addEventListener(
      "dragover",
      (e: DragEvent) => {
        if (!this.activeDrag || this.activeDrag.projectKey !== projectKey) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest(".remu-pack-header-slot, .remu-pack-tail-slot")) return;

        const branch = resolveTargetBranch(target);
        const targetPack = branch ? this.branchPackMap.get(branch) : undefined;

        if (targetPack && targetPack.projectKey === projectKey) {
          if (this.activeDrag.fromPackId === targetPack.packId) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
          groupSessions.classList.remove("is-pack-drop-out");
          this.setPackDropHighlight(targetPack.packId);
          return;
        }

        // Loose area drop-out for a packed conversation!
        if (this.activeDrag.fromPackId) {
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
          this.setPackDropHighlight(null);
          groupSessions.classList.add("is-pack-drop-out");
        }
      },
      { capture: true, signal: this.abort.signal },
    );

    groupSessions.addEventListener(
      "dragleave",
      (e: DragEvent) => {
        const next = e.relatedTarget as Node | null;
        if (next && groupSessions.contains(next)) return;
        groupSessions.classList.remove("is-pack-drop-out");
        this.setPackDropHighlight(null);
      },
      { capture: true, signal: this.abort.signal },
    );

    groupSessions.addEventListener(
      "drop",
      (e: DragEvent) => {
        if (!this.activeDrag || this.activeDrag.projectKey !== projectKey) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest(".remu-pack-header-slot, .remu-pack-tail-slot")) return;

        const branch = resolveTargetBranch(target);
        const targetPack = branch ? this.branchPackMap.get(branch) : undefined;

        if (targetPack && targetPack.projectKey === projectKey) {
          if (this.activeDrag.fromPackId === targetPack.packId) return;
          e.preventDefault();
          e.stopPropagation();
          const { sessionId } = this.activeDrag;
          this.activeDrag = null;
          this.clearAllDropHighlights();
          this.callbacks.onAssignSessionToPack(projectKey, sessionId, targetPack.packId);
          return;
        }

        if (this.activeDrag.fromPackId) {
          e.preventDefault();
          e.stopPropagation();
          const { sessionId } = this.activeDrag;
          this.activeDrag = null;
          this.clearAllDropHighlights();
          this.callbacks.onRemoveSessionFromPack(projectKey, sessionId);
        }
      },
      { capture: true, signal: this.abort.signal },
    );
  }

  private renderPackHeaderSlot(
    pack: TaskPack,
    order: number,
    settings: RemuStudioSettings,
    index: SidebarIndex,
    activeSessionId: string | undefined,
    isDark: boolean,
    locale: StudioLocale,
  ): HTMLElement {
    const slot = document.createElement("div");
    slot.className = `remu-pack-header-slot remu-pack-item ${pack.collapsed ? "is-collapsed" : "is-expanded"}`;
    slot.style.order = String(order);
    slot.dataset.remuPackId = pack.id;
    slot.dataset.remuPackProject = pack.projectKey;

    const accentColor = pack.color
      ? getColorMeta(pack.color).swatch
      : pack.icon
        ? getColorMeta(pack.icon.color).swatch
        : undefined;
    if (accentColor) {
      slot.style.setProperty("--remu-pack-accent", accentColor);
    }

    const canAcceptDrag = (): boolean =>
      Boolean(
        this.activeDrag &&
          this.activeDrag.projectKey === pack.projectKey &&
          this.activeDrag.fromPackId !== pack.id,
      );

    slot.addEventListener("dragover", (e: DragEvent) => {
      if (!canAcceptDrag()) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      this.setPackDropHighlight(pack.id);
    });

    slot.addEventListener("dragleave", (e: DragEvent) => {
      const nextTarget = e.relatedTarget as Node | null;
      if (nextTarget && slot.contains(nextTarget)) return;
      if (this.hoverDropPackId === pack.id) this.setPackDropHighlight(null);
    });

    slot.addEventListener("drop", (e: DragEvent) => {
      if (!canAcceptDrag() || !this.activeDrag) return;
      e.preventDefault();
      e.stopPropagation();
      const { sessionId } = this.activeDrag;
      this.activeDrag = null;
      this.clearAllDropHighlights();
      this.callbacks.onAssignSessionToPack(pack.projectKey, sessionId, pack.id);
    });

    // ── Folder Header Row ──
    const liveCount = pack.sessionIds.filter((sid) => !index.isArchived(sid)).length;
    const row = document.createElement("div");
    row.className = "remu-pack-row";
    row.setAttribute("role", "treeitem");
    row.setAttribute("aria-expanded", String(!pack.collapsed));
    row.title = `${pack.name} · ${tr(locale, "taskPackCountLabel", { count: liveCount })}`;

    if (pack.color) {
      const meta = getColorMeta(pack.color);
      row.classList.add("is-tinted");
      row.style.setProperty("--remu-pack-tint", isDark ? meta.darkTint : meta.lightTint);
      row.style.setProperty("--remu-pack-border", hexToRgba(meta.swatch, isDark ? 0.5 : 0.4));
    }
    if (pack.borderStyle && pack.borderStyle !== "standard") {
      row.classList.add(`remu-pack-border-${toKebab(pack.borderStyle)}`);
      const bColor = accentColor ?? (isDark ? "#6366f1" : "#4f46e5");
      row.style.setProperty("--remu-card-border", bColor);
      row.style.setProperty("--remu-card-border-soft", hexToRgba(bColor, 0.4));
    }

    const chev = document.createElement("span");
    chev.className = "remu-pack-chev";
    chev.append(createUiIconSvg(pack.collapsed ? "chevronRight" : "chevronDown", 11));

    const iconSlot = document.createElement("span");
    iconSlot.className = "remu-pack-icon-slot";
    if (pack.icon) {
      iconSlot.append(createIconTileElement(pack.icon, { size: 19, shape: "squircle", isDark }));
    } else {
      iconSlot.classList.add("is-default-folder");
      iconSlot.innerHTML = defaultFolderSvg();
    }

    row.append(chev, iconSlot);

    if (this.inlineRenamePackId === pack.id) {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "remu-pack-rename-input";
      input.value = pack.name;
      input.maxLength = 80;
      let finished = false;
      const commit = (): void => {
        if (finished) return;
        finished = true;
        const next = input.value.trim();
        this.inlineRenamePackId = null;
        if (next && next !== pack.name) {
          this.callbacks.onRenamePack(pack.id, next);
        } else {
          for (const host of this.packMounts.keys()) this.mountSigs.delete(host);
          this.callbacks.onRequestRefresh();
        }
      };
      const cancel = (): void => {
        if (finished) return;
        finished = true;
        this.inlineRenamePackId = null;
        for (const host of this.packMounts.keys()) this.mountSigs.delete(host);
        this.callbacks.onRequestRefresh();
      };
      // Full CJK IME guard (handles macOS Safari/WKWebView compositionend-before-Enter!)
      attachImeInputKeys(input, { onCommit: commit, onCancel: cancel, stopPropagation: true });
      input.addEventListener("blur", commit);
      input.addEventListener("click", (e) => e.stopPropagation());
      row.append(input);
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
    } else {
      const nameEl = document.createElement("span");
      nameEl.className = "remu-pack-name";
      nameEl.textContent = pack.name;
      nameEl.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.inlineRenamePackId = pack.id;
        for (const host of this.packMounts.keys()) this.mountSigs.delete(host);
        this.callbacks.onRequestRefresh();
      });
      row.append(nameEl);
    }

    // Aggregate live status dot across packed conversations (especially useful when collapsed!)
    const packStatus = this.aggregatePackStatus(pack, index);
    if (packStatus === "done" && settings.enableUnreadGlow) {
      iconSlot.classList.add("is-unread");
      row.classList.add("is-unread");
    }
    if (packStatus) {
      const dot = document.createElement("span");
      dot.className = `remu-status-dot is-${packStatus}`;
      row.append(dot);
    }

    // Hover quick actions (`+` New Chat in Pack, `🎨` Customize, `⋯` Menu)
    const actions = document.createElement("span");
    actions.className = "remu-pack-actions";

    const newChatBtn = document.createElement("button");
    newChatBtn.type = "button";
    newChatBtn.className = "remu-pack-act-btn";
    newChatBtn.dataset.remuPackNewChat = "1";
    newChatBtn.title = tr(locale, "taskPackNewChat");
    newChatBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>';
    newChatBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onNewChatInPack(pack.projectKey, pack.id);
    });

    const styleBtn = document.createElement("button");
    styleBtn.type = "button";
    styleBtn.className = "remu-pack-act-btn";
    styleBtn.title = tr(locale, "taskPackCustomize");
    styleBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r="1.1"/><circle cx="17.5" cy="10.5" r="1.1"/><circle cx="8.5" cy="7.5" r="1.1"/><circle cx="6.5" cy="12.5" r="1.1"/><path d="M12 2a10 10 0 0 0 0 20c1.4 0 2-.9 2-1.9 0-.5-.2-.9-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a5 5 0 0 0 5-5c0-4.9-4.5-8.7-10-8.7z"/></svg>';
    styleBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onCustomizePack(pack.id);
    });

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "remu-pack-act-btn";
    moreBtn.title = tr(locale, "taskPackCustomize");
    moreBtn.append(createUiIconSvg("ellipsis", 13));
    moreBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = moreBtn.getBoundingClientRect();
      this.openPackContextMenu(pack, rect.left, rect.bottom + 4, settings, index, activeSessionId, isDark, locale);
    });
    actions.append(newChatBtn, styleBtn, moreBtn);

    const countPill = document.createElement("span");
    countPill.className = "remu-pack-count-pill";
    countPill.dataset.remuPackCount = String(liveCount);
    countPill.textContent = String(liveCount);

    row.append(actions, countPill);

    row.addEventListener("click", (e) => {
      if ((e.target as HTMLElement)?.closest("button, input")) return;
      this.callbacks.onTogglePackCollapsed(pack.id, !pack.collapsed);
    });

    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openPackContextMenu(pack, e.clientX, e.clientY, settings, index, activeSessionId, isDark, locale);
    });

    slot.append(row);
    return slot;
  }

  /**
   * Tail slot placed immediately after a Task Pack's real native `[data-thread-branch]` rows:
   * - Shows the empty-pack drag hint if 0 sessions.
   * - Renders fallback rows ONLY for packed sessions hidden behind CodexHost's "Show more" overflow.
   * - Adds clean bottom spacing before the next Task Pack or loose session list.
   */
  private renderPackTailSlot(
    pack: TaskPack,
    order: number,
    overflowSids: readonly string[],
    settings: RemuStudioSettings,
    index: SidebarIndex,
    activeSessionId: string | undefined,
    isDark: boolean,
    locale: StudioLocale,
  ): HTMLElement {
    const tail = document.createElement("div");
    tail.className = "remu-pack-tail-slot";
    tail.style.order = String(order);
    tail.dataset.remuPackId = pack.id;

    const accentColor = pack.color
      ? getColorMeta(pack.color).swatch
      : pack.icon
        ? getColorMeta(pack.icon.color).swatch
        : undefined;
    if (accentColor) {
      tail.style.setProperty("--remu-pack-accent", accentColor);
    }

    const canAcceptDrag = (): boolean =>
      Boolean(
        this.activeDrag &&
          this.activeDrag.projectKey === pack.projectKey &&
          this.activeDrag.fromPackId !== pack.id,
      );

    tail.addEventListener("dragover", (e: DragEvent) => {
      if (!canAcceptDrag()) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      this.setPackDropHighlight(pack.id);
    });

    tail.addEventListener("drop", (e: DragEvent) => {
      if (!canAcceptDrag() || !this.activeDrag) return;
      e.preventDefault();
      e.stopPropagation();
      const { sessionId } = this.activeDrag;
      this.activeDrag = null;
      this.clearAllDropHighlights();
      this.callbacks.onAssignSessionToPack(pack.projectKey, sessionId, pack.id);
    });

    const liveCount = pack.sessionIds.filter((sid) => !index.isArchived(sid)).length;
    if (liveCount === 0) {
      const wrap = document.createElement("div");
      wrap.className = "remu-pack-children";
      const empty = document.createElement("div");
      empty.className = "remu-pack-empty";
      empty.textContent = tr(locale, "taskPackEmptyHint");
      wrap.append(empty);
      tail.append(wrap);
    } else if (overflowSids.length > 0) {
      const wrap = document.createElement("div");
      wrap.className = "remu-pack-children is-overflow-tail";
      for (const sid of overflowSids) {
        wrap.append(
          this.renderOverflowFallbackRow(pack, sid, settings, index, activeSessionId, isDark, locale),
        );
      }
      tail.append(wrap);
    }

    const spacer = document.createElement("div");
    spacer.className = "remu-pack-spacer";
    tail.append(spacer);
    return tail;
  }

  private renderOverflowFallbackRow(
    pack: TaskPack,
    sid: string,
    settings: RemuStudioSettings,
    index: SidebarIndex,
    activeSessionId: string | undefined,
    isDark: boolean,
    locale: StudioLocale,
  ): HTMLElement {
    const sess = index.sessions.get(sid);
    const node = index.tree.nodes[sid];
    const savedMeta = pack.sessionMeta?.[sid];
    const title = sess?.title || node?.title || savedMeta?.title || sid.slice(0, 12);
    const status: SessionLiveStatus | "awaiting-subs" =
      sess?.status ||
      (node?.status === "waiting" ? "waiting" : node?.status === "running" ? "running" : "") ||
      (sess?.awaitingSubthreads ? "awaiting-subs" : "");
    const customIcon = settings.threadIcons[sid];
    const deco = settings.threadDecorations[sid];
    const harnessId = sess?.harnessId || node?.harnessId || savedMeta?.harnessId;
    const hInfo = harnessId ? this.callbacks.describeHarness(harnessId) : undefined;

    const row = document.createElement("div");
    row.className = `remu-pack-session-row remu-pack-fallback-row ${sid === activeSessionId ? "is-selected" : ""}`;
    row.dataset.remuPackSessionId = sid;
    row.dataset.remuPackId = pack.id;
    row.draggable = true;
    row.title = title;

    if (deco?.backgroundColor) {
      const m = getColorMeta(deco.backgroundColor);
      row.style.background = isDark ? m.darkTint : m.lightTint;
    }

    const isUnreadFallback =
      settings.enableUnreadGlow &&
      status !== "running" &&
      status !== "awaiting-subs" &&
      (status === "done" || Boolean(sess?.hasUnreadSubthreads));
    const avatar = document.createElement("span");
    avatar.className = `remu-pack-session-avatar ${status === "running" ? "is-running" : status === "awaiting-subs" ? "is-awaiting-subs" : isUnreadFallback ? "is-unread" : ""}`;
    if (isUnreadFallback) row.classList.add("is-unread");
    if (customIcon) {
      avatar.append(createIconTileElement(customIcon, { size: 22, shape: "circle", isDark }));
    } else if (harnessId || sess?.harnessIconUrl || sess?.harnessIconSvg || hInfo?.icon) {
      avatar.append(
        createHarnessIconElement({
          harnessId,
          capturedSvg: sess?.harnessIconSvg,
          iconUrl: sess?.harnessIconUrl || hInfo?.icon,
          size: 13,
          className: "remu-pack-harness-badge",
        }),
      );
    } else {
      const dot = document.createElement("span");
      dot.className = "remu-pack-session-dot";
      avatar.append(dot);
    }
    if (status === "running") {
      const accent = customIcon
        ? getColorMeta(customIcon.color).swatch
        : deco?.borderColor || deco?.backgroundColor
          ? getColorMeta(deco.borderColor ?? deco.backgroundColor).swatch
          : isDark
            ? "#4ea98f"
            : "#2d6e5e";
      const ringHost = document.createElement("span");
      ringHost.className = "remu-work-ring-mount";
      ringHost.append(buildWorkingRingElement(settings.workingAnimation, accent, { sizePx: 28, innerSizePx: 22 }));
      avatar.append(ringHost);
    } else if (status === "awaiting-subs") {
      const ringHost = document.createElement("span");
      ringHost.className = "remu-work-ring-mount";
      ringHost.append(buildSubagentRelayRingElement(isDark, 28));
      avatar.append(ringHost);
    } else if (isUnreadFallback) {
      const ringHost = document.createElement("span");
      ringHost.className = "remu-work-ring-mount";
      ringHost.append(buildUnreadGlowRingElement(isDark, { subtle: status !== "done", sizePx: 28 }));
      avatar.append(ringHost);
    }

    const titleEl = document.createElement("span");
    titleEl.className = "remu-pack-session-title";
    titleEl.textContent = title;
    row.append(avatar, titleEl);

    if (deco?.sticker) {
      const st = document.createElement("span");
      st.className = "remu-tab-sticker";
      st.textContent = deco.sticker;
      row.append(st);
    }
    if (status) {
      const stDot = document.createElement("span");
      stDot.className = `remu-status-dot is-${status}`;
      row.append(stDot);
    }

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "remu-pack-session-remove";
    removeBtn.title = tr(locale, "taskPackRemoveFrom");
    removeBtn.append(createUiIconSvg("return", 12));
    removeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onRemoveSessionFromPack(pack.projectKey, sid);
    });
    row.append(removeBtn);

    row.addEventListener("click", (e) => {
      if ((e.target as HTMLElement)?.closest("button")) return;
      this.callbacks.onOpenSession(sid);
    });

    row.addEventListener("dragstart", (e: DragEvent) => {
      this.activeDrag = { sessionId: sid, projectKey: pack.projectKey, fromPackId: pack.id };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", sid);
      }
    });

    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const siblingPacks = getPacksForProject(settings.taskPacks, pack.projectKey).filter(
        (p) => p.id !== pack.id,
      );
      this.openContextMenu(e.clientX, e.clientY, [
        { label: tr(locale, "taskPackOpenChat"), run: () => this.callbacks.onOpenSession(sid) },
        {
          label: tr(locale, "popOutToFloating"),
          run: () => this.callbacks.onOpenFloating(sid, { pinned: false, isSubthread: false }),
        },
        {
          label: tr(locale, "popOutAndPin"),
          run: () => this.callbacks.onOpenFloating(sid, { pinned: true, isSubthread: false }),
        },
        {
          label: tr(locale, "openInSplitRight"),
          run: () => this.callbacks.onSplitRight(sid),
        },
        ...siblingPacks.map((other) => ({
          label: `${tr(locale, "taskPackMoveTo")}「${other.name}」`,
          icon: "folder" as UiIconId,
          run: () => this.callbacks.onAssignSessionToPack(pack.projectKey, sid, other.id),
        })),
        {
          label: tr(locale, "taskPackRemoveFrom"),
          icon: "return",
          run: () => this.callbacks.onRemoveSessionFromPack(pack.projectKey, sid),
        },
        {
          label: tr(locale, "customizeThread"),
          icon: "palette",
          run: () => this.callbacks.onCustomizeThread(sid),
        },
      ]);
    });

    return row;
  }

  private openPackContextMenu(
    pack: TaskPack,
    x: number,
    y: number,
    settings: RemuStudioSettings,
    index: SidebarIndex,
    activeSessionId: string | undefined,
    isDark: boolean,
    locale: StudioLocale,
  ): void {
    this.openContextMenu(x, y, [
      {
        label: tr(locale, "taskPackNewChat"),
        icon: "plus",
        action: "new-chat-in-pack",
        run: () => this.callbacks.onNewChatInPack(pack.projectKey, pack.id),
      },
      {
        label: tr(locale, "taskPackRename"),
        icon: "edit",
        action: "rename-pack",
        run: () => {
          this.inlineRenamePackId = pack.id;
          for (const host of this.packMounts.keys()) this.mountSigs.delete(host);
          this.sync(document, settings, index, activeSessionId, isDark, locale);
        },
      },
      {
        label: tr(locale, "taskPackCustomize"),
        icon: "palette",
        action: "customize-pack",
        run: () => this.callbacks.onCustomizePack(pack.id),
      },
      {
        label: tr(locale, pack.collapsed ? "taskPackExpand" : "taskPackCollapse"),
        icon: pack.collapsed ? "chevronRight" : "chevronDown",
        action: "toggle-pack",
        run: () => this.callbacks.onTogglePackCollapsed(pack.id, !pack.collapsed),
      },
      {
        label: tr(locale, "taskPackDelete"),
        icon: "return",
        action: "delete-pack",
        run: () => {
          if (window.confirm(tr(locale, "taskPackDeleteConfirm", { name: pack.name }))) {
            this.callbacks.onDeletePack(pack.id);
          }
        },
      },
    ]);
  }

  private ensureOverlayMount(): void {
    if (this.overlayMount && this.overlayMount.container.isConnected) return;
    this.overlayMount?.dispose();
    this.overlayMount = this.dom.mount(document.body, "append");
    if (this.overlayMount) {
      this.overlayMount.container.className = "remu-overlay-root";
    }
  }

  private openContextMenu(
    x: number,
    y: number,
    items: Array<{ label: string; icon?: UiIconId; action?: string; run: () => void }>,
  ): void {
    this.closeContextMenu();
    this.ensureOverlayMount();
    if (!this.overlayMount || items.length === 0) return;

    const menu = document.createElement("div");
    menu.className = "remu-context-menu";
    menu.setAttribute("role", "menu");
    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      if (item.action) btn.dataset.remuMenuAction = item.action;
      if (item.icon) {
        const ic = document.createElement("span");
        ic.className = "remu-ctx-icon";
        ic.append(createUiIconSvg(item.icon, 13));
        const tx = document.createElement("span");
        tx.textContent = item.label;
        btn.append(ic, tx);
      } else {
        btn.textContent = item.label;
      }
      btn.addEventListener("click", () => {
        this.closeContextMenu();
        item.run();
      });
      menu.append(btn);
    }
    this.overlayMount.container.append(menu);
    this.contextMenuEl = menu;
    const mr = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(6, Math.min(x, window.innerWidth - mr.width - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(y, window.innerHeight - mr.height - 6))}px`;
  }

  private closeContextMenu(): void {
    this.contextMenuEl?.remove();
    this.contextMenuEl = null;
  }

  dispose(): void {
    this.abort.abort();
    this.menuObserver?.disconnect();
    this.menuObserver = null;
    this.closeContextMenu();
    this.clearAllDropHighlights();
    for (const el of this.inPackEls) {
      safeUnmark(this.dom, el, "in-pack");
      safeUnmark(this.dom, el, "pack-drop-hover");
      el.style.removeProperty("order");
      el.style.removeProperty("--remu-pack-accent");
    }
    this.inPackEls.clear();
    for (const el of this.hiddenRows) safeUnmark(this.dom, el, "packed-hidden");
    this.hiddenRows.clear();
    for (const gs of this.packGroupSessions) safeUnmark(this.dom, gs, "has-packs");
    this.packGroupSessions.clear();
    for (const mount of this.packMounts.values()) mount.dispose();
    this.packMounts.clear();
    this.overlayMount?.dispose();
    this.overlayMount = null;
  }
}
