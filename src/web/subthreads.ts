/**
 * Standalone iCodexHost-style Sub-Thread Folding + Inline Numeric Badge + Floating Window Intercept.
 * - Hides sub-threads by default (and hides the bulky native bottom `[data-thread-summary]` row).
 * - Places a compact inline numeric badge (`10` / `▾ 10`) right next to the parent conversation title;
 *   clicking the badge expands/collapses its children on demand.
 * - Clicking any sub-thread row intercepts navigation and opens it inside a draggable Floating Window
 *   so the user stays grounded in the main conversation.
 */
import { tr, type StudioLocale } from "../shared/i18n.js";
import { uiIconMarkup } from "../shared/ui-icons.js";
import { safeMark, safeUnmark, setExclusiveMark, type DomBridge } from "./dom-marks.js";
import {
  extractSessionIdFromRowKey,
  type SessionLiveStatus,
  type SidebarIndex,
  type ThreadTreeData,
} from "./sidebar-index.js";

const FOLD_STATE_KEY = "remu-studio:subthread-folds:v1";
const DEPTH_MARKS = ["child-depth-1", "child-depth-2", "child-depth-3"] as const;

export interface SquadMemberItem {
  readonly id: string;
  readonly title: string;
  readonly harnessId?: string;
  readonly status: SessionLiveStatus;
  readonly isRoot: boolean;
  readonly isCurrent: boolean;
  readonly depth: number;
}

export interface DescendantStats {
  readonly total: number;
  readonly waiting: number;
  readonly running: number;
  readonly unread: number;
}

/** Pure helper: build parent -> direct children and handoff predecessor chains from ThreadTreeData. */
export function buildThreadRelations(tree: ThreadTreeData): {
  childrenByParent: Map<string, string[]>;
  handoffPredecessorsByTarget: Map<string, string[]>;
  rootOf: (id: string) => string;
  ancestorsOf: (id: string) => string[];
  descendantsOf: (id: string) => Array<{ id: string; depth: number }>;
} {
  const childrenByParent = new Map<string, string[]>();
  const parents = tree.parents ?? {};
  const nodes = tree.nodes ?? {};

  for (const [childId, parentId] of Object.entries(parents)) {
    if (!childId || !parentId || childId === parentId) continue;
    if (nodes[childId]?.archived) continue;
    let list = childrenByParent.get(parentId);
    if (!list) {
      list = [];
      childrenByParent.set(parentId, list);
    }
    if (!list.includes(childId)) list.push(childId);
  }

  for (const list of childrenByParent.values()) {
    list.sort((a, b) => (nodes[b]?.updatedAtMs ?? 0) - (nodes[a]?.updatedAtMs ?? 0));
  }

  const handoffSource = new Map<string, string>();
  const hasSuccessor = new Set<string>();
  for (const [target, entry] of Object.entries(tree.handoffs ?? {})) {
    const source = entry?.sourceThreadId;
    if (!target || !source || target === source) continue;
    if (nodes[target]?.archived || nodes[source]?.archived) continue;
    if ((parents[target] ?? "") !== (parents[source] ?? "")) continue;
    handoffSource.set(target, source);
    hasSuccessor.add(source);
  }

  const handoffPredecessorsByTarget = new Map<string, string[]>();
  for (const target of handoffSource.keys()) {
    if (hasSuccessor.has(target)) continue;
    const chain: string[] = [];
    const seen = new Set<string>([target]);
    let cur = handoffSource.get(target);
    while (cur && !seen.has(cur) && chain.length < 16) {
      seen.add(cur);
      chain.push(cur);
      cur = handoffSource.get(cur);
    }
    if (chain.length > 0) handoffPredecessorsByTarget.set(target, chain);
  }

  const ancestorsOf = (id: string): string[] => {
    const out: string[] = [];
    const seen = new Set<string>([id]);
    let cur = parents[id];
    while (cur && !seen.has(cur) && out.length < 12) {
      seen.add(cur);
      out.push(cur);
      cur = parents[cur];
    }
    return out;
  };

  const rootOf = (id: string): string => {
    const anc = ancestorsOf(id);
    return anc.length > 0 ? anc[anc.length - 1] : id;
  };

  const descendantsOf = (id: string): Array<{ id: string; depth: number }> => {
    const result: Array<{ id: string; depth: number }> = [];
    const seen = new Set<string>([id]);
    const walk = (parentId: string, depth: number): void => {
      if (depth > 4) return;
      for (const childId of childrenByParent.get(parentId) ?? []) {
        if (seen.has(childId)) continue;
        seen.add(childId);
        result.push({ id: childId, depth });
        walk(childId, depth + 1);
      }
    };
    walk(id, 1);
    return result;
  };

  return { childrenByParent, handoffPredecessorsByTarget, rootOf, ancestorsOf, descendantsOf };
}

/** Build Squad Bar members for a given active thread (returns empty when thread is standalone). */
export function buildSquadMembers(
  activeThreadId: string | undefined,
  index: SidebarIndex,
  rel = buildThreadRelations(index.tree),
): SquadMemberItem[] {
  if (!activeThreadId) return [];
  const rootId = rel.rootOf(activeThreadId);
  const descendants = rel.descendantsOf(rootId);
  if (descendants.length === 0) return [];

  const toItem = (id: string, depth: number): SquadMemberItem => {
    const sess = index.sessions.get(id);
    const node = index.tree.nodes[id];
    const status: SessionLiveStatus =
      sess?.status ||
      (node?.status === "waiting" ? "waiting" : node?.status === "running" ? "running" : "");
    return {
      id,
      title: sess?.title || node?.title || id.slice(0, 8),
      harnessId: sess?.harnessId || node?.harnessId,
      status,
      isRoot: depth === 0,
      isCurrent: id === activeThreadId,
      depth,
    };
  };

  return [toItem(rootId, 0), ...descendants.map((d) => toItem(d.id, d.depth))];
}

/** Keep open tabs in opening order, even when activity changes the tree's sort order. */
export function visibleSubthreadTabs(
  members: readonly SquadMemberItem[],
  opened: ReadonlySet<string> | undefined,
): SquadMemberItem[] {
  const main = members.find((member) => member.isRoot);
  if (!main) return [];
  const children = new Map(members.filter((member) => !member.isRoot).map((member) => [member.id, member]));
  const visible = [main];
  for (const id of opened ?? []) {
    const child = children.get(id);
    if (child) visible.push(child);
  }
  const current = members.find((member) => member.isCurrent && !member.isRoot);
  if (current && !opened?.has(current.id)) visible.push(current);
  return visible.length > 1 ? visible : [];
}

export function summarizeStatus(ids: readonly string[], index: SidebarIndex): DescendantStats {
  let waiting = 0;
  let running = 0;
  let unread = 0;
  for (const id of ids) {
    const s = index.sessions.get(id)?.status || "";
    const n = index.tree.nodes[id]?.status;
    if (s === "waiting" || n === "waiting") waiting += 1;
    else if (s === "running" || n === "running") running += 1;
    else if (s === "done") unread += 1;
  }
  return { total: ids.length, waiting, running, unread };
}

function parseCountFromSummary(summaryBtn: HTMLElement | null): number {
  const txt = summaryBtn?.textContent ?? "";
  const match = txt.match(/\d+/);
  return match ? Number.parseInt(match[0], 10) : 0;
}

export class SubthreadFoldManager {
  private expandedFlat = new Set<string>();
  private expandedHandoffs = new Set<string>();
  private readonly badgeMounts = new Map<HTMLElement, { container: HTMLElement; dispose(): void }>();
  private readonly markedEls = new Set<HTMLElement>();
  private readonly knownChildIds = new Set<string>();
  private readonly abort = new AbortController();
  private enabled = true;
  private floatingInterceptEnabled = true;

  constructor(
    private readonly dom: DomBridge,
    private readonly onOpenSubthreadFloating?: (sessionId: string) => void,
  ) {
    this.loadState();

    // Intercept clicks on any sub-thread row -> open in draggable Floating Window instead of displacing main pane.
    document.addEventListener(
      "click",
      (event: MouseEvent) => {
        if (!this.floatingInterceptEnabled || !this.onOpenSubthreadFloating) return;
        if (event.button !== 0 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
        const target = event.target as HTMLElement | null;
        if (!target) return;
        const sidebar = target.closest('[data-cx-region="sidebar"]');
        if (!sidebar) return;
        // Let interactive controls (expand badge, customize button, `...` menu, native icon toggle) work normally.
        if (
          target.closest(
            'button, a, input, [role="menuitem"], [data-row-actions], .remu-subcount-mount, .remu-customize-trigger-mount',
          )
        ) {
          return;
        }
        const row = target.closest<HTMLElement>(':is([data-row-key^="session:"], [data-row-key^="recent:"])');
        if (!row) return;
        const sid = extractSessionIdFromRowKey(row.getAttribute("data-row-key"));
        if (!sid) return;

        const isNestedNativeChild =
          row.closest('[data-thread-branch] > [role="group"]') !== null;
        const isMarkedSub =
          row.hasAttribute("data-cx-ext-remu-studio-is-subthread-row") ||
          row.parentElement?.hasAttribute("data-cx-ext-remu-studio-is-subthread-row") === true;
        const isKnownChild = this.knownChildIds.has(sid);

        if (isNestedNativeChild || isMarkedSub || isKnownChild) {
          event.preventDefault();
          event.stopPropagation();
          this.onOpenSubthreadFloating(sid);
        }
      },
      { capture: true, signal: this.abort.signal },
    );
  }

  setConfig(enabled: boolean, floatingInterceptEnabled: boolean): void {
    this.enabled = enabled;
    this.floatingInterceptEnabled = floatingInterceptEnabled;
    if (!enabled) this.clearAll();
  }

  private loadState(): void {
    try {
      const raw = window.localStorage.getItem(FOLD_STATE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { flat?: string[]; handoffs?: string[] };
      if (Array.isArray(parsed.flat)) this.expandedFlat = new Set(parsed.flat.slice(-120));
      if (Array.isArray(parsed.handoffs)) this.expandedHandoffs = new Set(parsed.handoffs.slice(-120));
    } catch {
      // Ignore.
    }
  }

  private saveState(): void {
    try {
      window.localStorage.setItem(
        FOLD_STATE_KEY,
        JSON.stringify({
          flat: [...this.expandedFlat].slice(-120),
          handoffs: [...this.expandedHandoffs].slice(-120),
        }),
      );
    } catch {
      // Ignore.
    }
  }

  sync(
    doc: Document,
    index: SidebarIndex,
    activeThreadId: string | undefined,
    locale: StudioLocale,
    onRequestRefresh: () => void,
  ): void {
    const rel = buildThreadRelations(index.tree);
    this.knownChildIds.clear();
    for (const childId of Object.keys(index.tree.parents ?? {})) {
      if (childId && index.tree.parents[childId]) this.knownChildIds.add(childId);
    }

    if (!this.enabled) {
      this.clearAll();
      return;
    }

    const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');
    if (!sidebar) return;

    const activeAncestry = new Set<string>(
      activeThreadId ? [activeThreadId, ...rel.ancestorsOf(activeThreadId)] : [],
    );

    const activeBadgeHosts = new Set<HTMLElement>();
    const activeMarked = new Set<HTMLElement>();

    // 1. Hide ALL bulky native bottom `[data-thread-summary]` rows; we replace them with crisp inline count badges!
    const summaries = sidebar.querySelectorAll<HTMLElement>("[data-thread-summary]");
    for (const summaryBtn of summaries) {
      safeMark(this.dom, summaryBtn, "subthread-summary-hidden");
      this.markedEls.add(summaryBtn);
      activeMarked.add(summaryBtn);
    }

    // 2. For every native `[data-thread-branch]`, attach an inline numeric badge right on the parent row!
    const handledParentRows = new Set<HTMLElement>();
    const branches = sidebar.querySelectorAll<HTMLElement>("[data-thread-branch]");
    for (const branch of branches) {
      const bid = branch.getAttribute("data-thread-branch");
      if (!bid) continue;

      if (activeAncestry.has(bid)) {
        safeMark(this.dom, branch, "active-branch");
        this.markedEls.add(branch);
        activeMarked.add(branch);
      } else {
        safeUnmark(this.dom, branch, "active-branch");
      }

      // `parentRow` may be wrapped (e.g. HoverCard) or use `session:` / `recent:` row keys.
      const parentRow =
        Array.from(
          branch.querySelectorAll<HTMLElement>(':is([data-row-key^="session:"], [data-row-key^="recent:"])'),
        ).find((el) => el.closest("[data-thread-branch]") === branch) ?? null;
      if (!parentRow) continue;

      const sessionMain =
        parentRow.querySelector<HTMLElement>('[class*="sessionMain"]') ??
        parentRow.querySelector<HTMLElement>(":scope > div") ??
        parentRow;
      const summaryBtn = parentRow.querySelector<HTMLElement>("[data-thread-summary]");
      const childGroup =
        Array.from(branch.querySelectorAll<HTMLElement>('[role="group"]')).find(
          (g) => g.closest("[data-thread-branch]") === branch,
        ) ?? null;
      const iconToggle = parentRow.querySelector<HTMLElement>("[data-thread-icon-toggle]");

      // Mark nested children so clicking them opens the floating sub-thread window.
      if (childGroup) {
        for (const childRow of childGroup.querySelectorAll<HTMLElement>(
          ':is([data-row-key^="session:"], [data-row-key^="recent:"])',
        )) {
          safeMark(this.dom, childRow, "is-subthread-row");
          this.markedEls.add(childRow);
          activeMarked.add(childRow);
        }
      }

      const descendants = rel.descendantsOf(bid);
      const count = descendants.length > 0 ? descendants.length : parseCountFromSummary(summaryBtn);
      if (count <= 0 || (!summaryBtn && !childGroup)) continue;

      handledParentRows.add(parentRow);
      const isNativeExpanded = Boolean(childGroup && !childGroup.hidden);
      const stats: DescendantStats =
        descendants.length > 0
          ? summarizeStatus(
              descendants.map((d) => d.id),
              index,
            )
          : { total: count, waiting: 0, running: 0, unread: 0 };

      activeBadgeHosts.add(sessionMain);
      this.renderInlineCountBadge(sessionMain, {
        kind: "children",
        count,
        expanded: isNativeExpanded,
        stats,
        locale,
        onClick: () => {
          if (!isNativeExpanded && summaryBtn) {
            summaryBtn.click();
          } else if (iconToggle) {
            iconToggle.click();
          } else if (summaryBtn) {
            summaryBtn.click();
          }
        },
      });
    }

    // Fallback: any `[data-thread-summary]` outside a `[data-thread-branch]` still gets an inline numeric badge!
    for (const summaryBtn of summaries) {
      const parentRow = summaryBtn.closest<HTMLElement>("[data-row-key]");
      if (!parentRow || handledParentRows.has(parentRow)) continue;
      const count = parseCountFromSummary(summaryBtn);
      if (count <= 0) continue;
      const sessionMain =
        parentRow.querySelector<HTMLElement>('[class*="sessionMain"]') ??
        parentRow.querySelector<HTMLElement>(":scope > div") ??
        parentRow;
      if (activeBadgeHosts.has(sessionMain)) continue;
      handledParentRows.add(parentRow);
      activeBadgeHosts.add(sessionMain);
      this.renderInlineCountBadge(sessionMain, {
        kind: "children",
        count,
        expanded: false,
        stats: { total: count, waiting: 0, running: 0, unread: 0 },
        locale,
        onClick: () => summaryBtn.click(),
      });
    }

    // 3. Fold flat sibling children & handoff chains (when not already inside a native branch).
    const listContainers = new Set<HTMLElement>();
    for (const row of sidebar.querySelectorAll<HTMLElement>(
      ':is([data-row-key^="session:"], [data-row-key^="recent:"])',
    )) {
      const container = row.closest("[data-thread-branch]")?.parentElement ?? row.parentElement;
      if (container) listContainers.add(container);
    }

    for (const container of listContainers) {
      const rowById = new Map<string, HTMLElement>();
      for (const child of Array.from(container.children) as HTMLElement[]) {
        const row = child.matches("[data-row-key]")
          ? child
          : child.querySelector<HTMLElement>(":scope > [data-row-key]");
        if (!row) continue;
        const sid = extractSessionIdFromRowKey(row.getAttribute("data-row-key"));
        if (sid) rowById.set(sid, child);
      }

      for (const [parentId, parentItem] of rowById) {
        if (
          parentItem.matches("[data-thread-branch]") &&
          parentItem.querySelector(':scope > [role="group"]')
        ) {
          continue;
        }
        const flatDescendants = rel.descendantsOf(parentId).filter((d) => rowById.has(d.id));
        if (flatDescendants.length === 0) continue;

        const expanded = this.expandedFlat.has(parentId);
        const stats = summarizeStatus(
          flatDescendants.map((d) => d.id),
          index,
        );

        for (const desc of flatDescendants) {
          const childEl = rowById.get(desc.id);
          if (!childEl) continue;
          safeMark(this.dom, childEl, "is-subthread-row");
          this.markedEls.add(childEl);
          activeMarked.add(childEl);
          if (!expanded) {
            safeMark(this.dom, childEl, "folded-child");
            setExclusiveMark(this.dom, childEl, null, DEPTH_MARKS);
          } else {
            safeUnmark(this.dom, childEl, "folded-child");
            const dMark = `child-depth-${Math.min(desc.depth, 3)}` as (typeof DEPTH_MARKS)[number];
            setExclusiveMark(this.dom, childEl, dMark, DEPTH_MARKS);
          }
        }

        const parentSessionMain =
          parentItem.querySelector<HTMLElement>('[class*="sessionMain"]') ??
          parentItem.querySelector<HTMLElement>("[data-row-key]") ??
          parentItem;
        if (!activeBadgeHosts.has(parentSessionMain)) {
          activeBadgeHosts.add(parentSessionMain);
          this.renderInlineCountBadge(parentSessionMain, {
            kind: "children",
            count: flatDescendants.length,
            expanded,
            stats,
            locale,
            onClick: () => {
              if (this.expandedFlat.has(parentId)) this.expandedFlat.delete(parentId);
              else this.expandedFlat.add(parentId);
              this.saveState();
              onRequestRefresh();
            },
          });
        }
      }

      for (const [headId, predecessors] of rel.handoffPredecessorsByTarget) {
        const headEl = rowById.get(headId);
        if (!headEl) continue;
        const presentPreds = predecessors.filter((pid) => rowById.has(pid));
        if (presentPreds.length === 0) continue;

        const expanded = this.expandedHandoffs.has(headId);
        const stats = summarizeStatus(presentPreds, index);

        for (const pid of presentPreds) {
          const predEl = rowById.get(pid);
          if (!predEl) continue;
          if (!expanded) {
            safeMark(this.dom, predEl, "folded-handoff");
            safeUnmark(this.dom, predEl, "handoff-item");
            this.markedEls.add(predEl);
            activeMarked.add(predEl);
          } else {
            safeUnmark(this.dom, predEl, "folded-handoff");
            safeMark(this.dom, predEl, "handoff-item");
            this.markedEls.add(predEl);
            activeMarked.add(predEl);
          }
        }

        const headSessionMain =
          headEl.querySelector<HTMLElement>('[class*="sessionMain"]') ??
          headEl.querySelector<HTMLElement>("[data-row-key]") ??
          headEl;
        if (!activeBadgeHosts.has(headSessionMain)) {
          activeBadgeHosts.add(headSessionMain);
          this.renderInlineCountBadge(headSessionMain, {
            kind: "handoff",
            count: presentPreds.length,
            expanded,
            stats,
            locale,
            onClick: () => {
              if (this.expandedHandoffs.has(headId)) this.expandedHandoffs.delete(headId);
              else this.expandedHandoffs.add(headId);
              this.saveState();
              onRequestRefresh();
            },
          });
        }
      }
    }

    for (const [host, mount] of this.badgeMounts) {
      if (!host.isConnected || !activeBadgeHosts.has(host)) {
        mount.dispose();
        this.badgeMounts.delete(host);
      }
    }
    for (const el of [...this.markedEls]) {
      if (!el.isConnected || !activeMarked.has(el)) {
        for (const attr of [
          "active-branch",
          "subthread-summary-hidden",
          "is-subthread-row",
          "folded-child",
          ...DEPTH_MARKS,
          "folded-handoff",
          "handoff-item",
        ]) {
          safeUnmark(this.dom, el, attr);
        }
        this.markedEls.delete(el);
      }
    }
  }

  /** Renders a crisp right-aligned numeric badge directly before `.trailing` so counts form one neat column. */
  private renderInlineCountBadge(
    sessionMain: HTMLElement,
    opts: {
      kind: "children" | "handoff";
      count: number;
      expanded: boolean;
      stats: DescendantStats;
      locale: StudioLocale;
      onClick: () => void;
    },
  ): void {
    let mount = this.badgeMounts.get(sessionMain);
    if (!mount || !mount.container.isConnected || mount.container.parentElement !== sessionMain) {
      mount?.dispose();
      const created = this.dom.mount(sessionMain, "append");
      if (!created) return;
      created.container.className = "remu-subcount-mount";
      const anchor =
        sessionMain.querySelector<HTMLElement>(':scope > [class*="trailing"]') ??
        sessionMain.querySelector<HTMLElement>(':scope > [class*="rowActions"]');
      if (anchor && anchor.parentElement === sessionMain) {
        sessionMain.insertBefore(created.container, anchor);
      }
      mount = created;
      this.badgeMounts.set(sessionMain, mount);
    }

    const { kind, count, expanded, stats, locale, onClick } = opts;
    const tone =
      stats.waiting > 0
        ? "waiting"
        : stats.running > 0
          ? "running"
          : stats.unread > 0
            ? "unread"
            : "idle";

    const sig = `${kind}|${count}|${expanded ? 1 : 0}|${tone}|${locale}`;
    if (mount.container.dataset.remuSubSig === sig) return;
    mount.container.dataset.remuSubSig = sig;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `remu-subcount-badge remu-subcount-${tone}${expanded ? " is-expanded" : ""}`;
    btn.dataset.expanded = expanded ? "true" : "false";
    btn.title = expanded
      ? tr(locale, "subcountCollapseTitle", { count })
      : tr(locale, "subcountExpandTitle", { count });
    btn.setAttribute("aria-label", btn.title);
    btn.setAttribute("aria-expanded", String(expanded));

    const prefixSvg =
      kind === "handoff"
        ? uiIconMarkup("handoff", 10)
        : expanded
          ? uiIconMarkup("chevronDown", 10)
          : "";
    btn.innerHTML =
      (stats.running > 0 || stats.waiting > 0
        ? `<span class="remu-subcount-dot is-${stats.waiting > 0 ? "waiting" : "running"}"></span>`
        : "") +
      (prefixSvg ? `<span class="remu-subcount-prefix">${prefixSvg}</span>` : "") +
      `<span class="remu-subcount-num">${count}</span>`;

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });

    mount.container.replaceChildren(btn);
  }

  clearAll(): void {
    for (const mount of this.badgeMounts.values()) mount.dispose();
    this.badgeMounts.clear();
    for (const el of this.markedEls) {
      for (const attr of [
        "active-branch",
        "subthread-summary-hidden",
        "is-subthread-row",
        "folded-child",
        ...DEPTH_MARKS,
        "folded-handoff",
        "handoff-item",
      ]) {
        safeUnmark(this.dom, el, attr);
      }
    }
    this.markedEls.clear();
  }

  dispose(): void {
    this.abort.abort();
    this.clearAll();
  }
}
