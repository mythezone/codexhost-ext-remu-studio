/**
 * Non-destructive sidebar DOM deduplicator:
 * Prevents conversations that already belong to a live real Project from showing up a second time
 * inside external unclassified / fallback groups (e.g. remote "未归类" or local ungrouped sections).
 * Never touches Pinned (`置顶`), real project sections, Flat List view, or Search results,
 * and never mutates React-owned nodes (uses reversible `api.dom.mark` attributes only).
 */
import type { RemuStudioSettings } from "../shared/settings.js";
import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";
import {
  UNGROUPED_PROJECT_KEY,
  extractSessionIdFromRowKey,
  isRemoteFallbackWorkspaceKey,
  isUnclassifiedProjectKey,
  type SidebarIndex,
  type WebActiveSessionInfo,
} from "./sidebar-index.js";

const UNCLASSIFIED_TITLE_RE = /^(?:未归类|未分组|uncategorized|ungrouped)$/iu;

/**
 * Returns true if a `[data-sidebar-group]` container represents an external unclassified /
 * fallback bucket (CodexHost local `UNGROUPED_KEY=""` or remote `"未归类"` fallback workspace).
 */
export function isUnclassifiedSidebarGroup(section: HTMLElement): boolean {
  const groupKey = section.getAttribute("data-sidebar-group");
  if (groupKey === null) return false;
  if (groupKey === "" || groupKey === UNGROUPED_PROJECT_KEY) return true;
  if (isRemoteFallbackWorkspaceKey(groupKey)) return true;

  // Fallback title check ONLY for the section's direct workspace header row (never descendant projects).
  const headerRow = Array.from(section.querySelectorAll<HTMLElement>('[data-row-key^="workspace:"]')).find(
    (row) => row.closest<HTMLElement>("[data-sidebar-group]") === section,
  );
  if (!headerRow) return false;
  const titleEl =
    headerRow.querySelector<HTMLElement>('[class*="titleText"]') ??
    headerRow.querySelector<HTMLElement>('[class*="title"]');
  const titleText = titleEl?.textContent?.trim() ?? "";
  return titleText.length > 0 && UNCLASSIFIED_TITLE_RE.test(titleText);
}

/**
 * Find the direct `[role="group"]` container holding this section's own session rows
 * (skipping nested sub-workspace `[role="group"]` containers).
 */
function findDirectSessionsGroup(section: HTMLElement): HTMLElement | null {
  const groups = section.querySelectorAll<HTMLElement>(':scope > [role="group"], [role="group"]');
  for (const group of groups) {
    if (group.closest<HTMLElement>("[data-sidebar-group]") !== section) continue;
    // Skip child-workspace wrapper groups that contain nested `[data-sidebar-group]`.
    if (group.querySelector("[data-sidebar-group]")) continue;
    if (group.closest("[data-thread-branch]")) continue;
    return group;
  }
  return null;
}

export class SidebarDedupManager {
  private readonly hiddenRows = new Set<HTMLElement>();
  private readonly hiddenGroups = new Set<HTMLElement>();

  constructor(private readonly dom: DomBridge) {}

  sync(
    doc: Document,
    index: SidebarIndex,
    settings: RemuStudioSettings,
    activeSession: WebActiveSessionInfo | null,
  ): void {
    const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');
    const nextHiddenRows = new Set<HTMLElement>();
    const nextHiddenGroups = new Set<HTMLElement>();

    if (sidebar) {
      const allSections = Array.from(sidebar.querySelectorAll<HTMLElement>("[data-sidebar-group]"));
      const realSections: HTMLElement[] = [];
      const unclassifiedSections: HTMLElement[] = [];
      const liveRealProjectKeys = new Set<string>();

      for (const section of allSections) {
        if (isUnclassifiedSidebarGroup(section)) {
          unclassifiedSections.push(section);
        } else {
          realSections.push(section);
          const key = section.getAttribute("data-sidebar-group");
          if (key) liveRealProjectKeys.add(key);
        }
      }

      if (unclassifiedSections.length > 0 && liveRealProjectKeys.size > 0) {
        // Build the authoritative set of conversations currently belonging to a LIVE real project.
        const classifiedSessionIds = new Set<string>();

        // 1. Every session rendered inside a real project section (including nested sub-threads & TaskPack items).
        for (const section of realSections) {
          const groupKey = section.getAttribute("data-sidebar-group") || undefined;
          const rows = section.querySelectorAll<HTMLElement>(
            ':is([data-row-key^="session:"], [data-row-key^="linked:"], [data-remu-pack-session])',
          );
          for (const row of rows) {
            if (row.closest<HTMLElement>("[data-sidebar-group]") !== section) continue;
            const sid =
              row.dataset.remuPackSession ||
              extractSessionIdFromRowKey(row.getAttribute("data-row-key"), groupKey);
            if (sid) classifiedSessionIds.add(sid);
          }
        }

        // 2. Every session resolved by SidebarIndex to a real project currently present in the sidebar
        //    (covers collapsed real projects without ever hiding orphans from deleted projects!).
        for (const session of index.sessions.values()) {
          if (
            !isUnclassifiedProjectKey(session.projectKey, index.projects) &&
            liveRealProjectKeys.has(session.projectKey)
          ) {
            classifiedSessionIds.add(session.id);
          }
        }

        // 3. Every session filed into a TaskPack belonging to a live real project.
        for (const pack of settings.taskPacks) {
          if (!liveRealProjectKeys.has(pack.projectKey)) continue;
          for (const sid of pack.sessionIds) {
            if (sid) classifiedSessionIds.add(sid);
          }
        }

        // 4. Authoritative active session if its workspace is a live real project.
        if (
          activeSession?.id &&
          activeSession.workspaceId &&
          liveRealProjectKeys.has(activeSession.workspaceId)
        ) {
          classifiedSessionIds.add(activeSession.id);
        }

        // Deduplicate rows inside every unclassified / fallback section.
        for (const section of unclassifiedSections) {
          const groupKey = section.getAttribute("data-sidebar-group") || undefined;
          const sessionsGroup = findDirectSessionsGroup(section);
          if (!sessionsGroup) continue;

          const topBranches = Array.from(
            sessionsGroup.querySelectorAll<HTMLElement>("[data-thread-branch]"),
          ).filter(
            (branch) =>
              branch.parentElement?.closest("[data-thread-branch]") === null &&
              branch.closest<HTMLElement>("[data-sidebar-group]") === section,
          );

          const candidateTargets: Array<{ el: HTMLElement; sid: string }> = [];
          if (topBranches.length > 0) {
            for (const branch of topBranches) {
              const primaryRow = branch.querySelector<HTMLElement>(
                ':is([data-row-key^="session:"], [data-row-key^="recent:"], [data-row-key^="linked:"])',
              );
              const sid =
                branch.getAttribute("data-thread-branch") ||
                extractSessionIdFromRowKey(primaryRow?.getAttribute("data-row-key") ?? null, groupKey);
              if (sid) candidateTargets.push({ el: branch, sid });
            }
          }

          // Also catch any unbranched direct session rows inside the unclassified group.
          const directRows = Array.from(
            sessionsGroup.querySelectorAll<HTMLElement>(
              ':is([data-row-key^="session:"], [data-row-key^="recent:"], [data-row-key^="linked:"])',
            ),
          ).filter(
            (row) =>
              row.closest("[data-thread-branch]") === null &&
              row.closest<HTMLElement>("[data-sidebar-group]") === section,
          );
          for (const row of directRows) {
            const sid = extractSessionIdFromRowKey(row.getAttribute("data-row-key"), groupKey);
            if (sid) candidateTargets.push({ el: row, sid });
          }

          let hiddenCount = 0;
          for (const target of candidateTargets) {
            if (classifiedSessionIds.has(target.sid)) {
              safeMark(this.dom, target.el, "dup-hidden");
              nextHiddenRows.add(target.el);
              hiddenCount += 1;
            }
          }

          // If EVERY rendered row in this expanded unclassified group was a duplicate (and there's no
          // "expand more" button or child workspace), hide the empty ghost group cleanly.
          const hasOverflow = Boolean(sessionsGroup.querySelector('[data-row-key^="overflow:"]'));
          const hasChildWorkspace = Boolean(section.querySelector("[data-sidebar-group]"));
          if (
            candidateTargets.length > 0 &&
            hiddenCount === candidateTargets.length &&
            !hasOverflow &&
            !hasChildWorkspace
          ) {
            safeMark(this.dom, section, "dup-empty-group");
            nextHiddenGroups.add(section);
          }
        }
      }
    }

    // Revert any previously marked elements that are no longer duplicates.
    for (const el of this.hiddenRows) {
      if (!nextHiddenRows.has(el)) {
        safeUnmark(this.dom, el, "dup-hidden");
      }
    }
    this.hiddenRows.clear();
    for (const el of nextHiddenRows) this.hiddenRows.add(el);

    for (const el of this.hiddenGroups) {
      if (!nextHiddenGroups.has(el)) {
        safeUnmark(this.dom, el, "dup-empty-group");
      }
    }
    this.hiddenGroups.clear();
    for (const el of nextHiddenGroups) this.hiddenGroups.add(el);
  }

  dispose(): void {
    for (const el of this.hiddenRows) {
      safeUnmark(this.dom, el, "dup-hidden");
    }
    this.hiddenRows.clear();
    for (const el of this.hiddenGroups) {
      safeUnmark(this.dom, el, "dup-empty-group");
    }
    this.hiddenGroups.clear();
  }
}
