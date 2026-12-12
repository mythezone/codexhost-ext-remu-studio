import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";
import {
  UNGROUPED_PROJECT_KEY,
  extractSessionIdFromRowKey,
  isRemoteFallbackWorkspaceKey,
} from "./sidebar-index.js";

const SESSION_ROW = ':is([data-row-key^="session:"], [data-row-key^="recent:"], [data-row-key^="linked:"])';

export function isUnclassifiedSidebarGroup(section: HTMLElement): boolean {
  const key = section.getAttribute("data-sidebar-group");
  return key === "" || key === UNGROUPED_PROJECT_KEY || isRemoteFallbackWorkspaceKey(key);
}

function visible(row: HTMLElement): boolean {
  if (row.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  return typeof row.checkVisibility === "function"
    ? row.checkVisibility({ visibilityProperty: true })
    : row.getClientRects().length > 0 && getComputedStyle(row).visibility === "visible";
}

export class SidebarDedupManager {
  private hiddenRows = new Set<HTMLElement>();

  constructor(private readonly dom: DomBridge) {}

  sync(doc: Document): void {
    const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');
    const next = new Set<HTMLElement>();
    const copies = new Map<string, HTMLElement[]>();
    const candidates = new Map<HTMLElement, string>();
    for (const row of sidebar?.querySelectorAll<HTMLElement>(SESSION_ROW + ", [data-remu-pack-session-id]") ?? []) {
      const section = row.closest<HTMLElement>("[data-sidebar-group]");
      if (!section) continue;
      const key = section.getAttribute("data-sidebar-group") ?? "";
      const id = row.dataset.remuPackSessionId || extractSessionIdFromRowKey(row.getAttribute("data-row-key"), key);
      if (!id) continue;
      if (isUnclassifiedSidebarGroup(section)) {
        const branch = row.closest<HTMLElement>("[data-thread-branch]");
        // A branch can expose additional children or a next page even when neither is mounted.
        // Keep its parent control accessible and evaluate rendered child rows independently.
        if (branch && branch.querySelector('[role="group"], [data-thread-summary], [data-thread-icon-toggle], [data-thread-children-more]')) continue;
        if (!row.dataset.remuPackSessionId) candidates.set(branch ?? row, id);
      } else {
        const alternatives = copies.get(id) ?? [];
        alternatives.push(row);
        copies.set(id, alternatives);
      }
    }
    for (const [row, id] of candidates) {
      if (copies.get(id)?.some(visible)) next.add(row);
    }
    for (const row of this.hiddenRows) {
      if (!next.has(row)) safeUnmark(this.dom, row, "dup-hidden");
    }
    for (const row of next) safeMark(this.dom, row, "dup-hidden");
    this.hiddenRows = next;
  }

  dispose(): void {
    for (const row of this.hiddenRows) safeUnmark(this.dom, row, "dup-hidden");
    this.hiddenRows.clear();
  }
}
