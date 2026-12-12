/**
 * Pure segmented status sorting for both Row 1 (Project Tabs) and Row 2 (Conversation Tabs).
 *
 * Segment order when grouped sort is enabled:
 *   1. `pinned`  — Pinned tabs (ordered by user's pin sequence)
 *   2. `unread`  — Newest completed-unread tabs (`status === "done"`, newest first)
 *   3. `running` — Active / running / waiting tabs (`waiting` > `running` > `awaiting-subs`, newest first)
 *   4. `read`    — Completed & already-viewed idle tabs (newest / original order)
 *
 * Non-empty segments are separated by explicit divider markers (`pinned` divider or `segment` gap)
 * so groups visibly separate instead of packing tight left-to-right.
 */

import type { IndexedProject, IndexedSession } from "./sidebar-index.js";

export type TabStatusKind = "waiting" | "running" | "awaiting-subs" | "done" | "";
export type TabSegmentKind = "pinned" | "unread" | "running" | "read";

/** A project has a single status marker. A request for input must win even in a background chat. */
export function projectTabStatus(
  openIds: readonly string[],
  project: IndexedProject | undefined,
  sessions: ReadonlyMap<string, IndexedSession>,
  liveStatus?: (id: string) => TabStatusKind,
): TabStatusKind {
  let status: TabStatusKind = project?.hasUnread ? "done" : "";
  for (const ids of [openIds, project?.sessionIds ?? []]) {
    for (const id of ids) {
      const session = sessions.get(id);
      const current = liveStatus?.(id) ?? session?.status;
      if (current === "waiting") return "waiting";
      if (current === "running") status = "running";
      else if (session?.awaitingSubthreads && status !== "running") status = "awaiting-subs";
      else if ((current === "done" || session?.hasUnreadSubthreads) && !status) status = "done";
    }
  }
  return status;
}

export interface SortableTabItem<T> {
  readonly key: string;
  readonly isPinned: boolean;
  readonly pinIndex: number;
  readonly status: TabStatusKind;
  readonly activityAtMs: number;
  readonly originalIndex: number;
  readonly data: T;
}

export type SegmentedTabEntry<T> =
  | { readonly kind: "tab"; readonly segment: TabSegmentKind; readonly item: SortableTabItem<T> }
  | {
      readonly kind: "divider";
      readonly variant: "pinned" | "segment";
      readonly beforeSegment: TabSegmentKind;
    };

/** Follow the visible order, including pins and status sorting, skipping dividers. */
export function adjacentTab<T>(entries: readonly SegmentedTabEntry<T>[], key: string): SortableTabItem<T> | undefined {
  const tabs = entries.filter((entry) => entry.kind === "tab");
  const index = tabs.findIndex((tab) => tab.item.key === key);
  return index < 0 ? undefined : (tabs[index + 1] ?? tabs[index - 1])?.item;
}

export function classifyTabSegment(isPinned: boolean, status: TabStatusKind): TabSegmentKind {
  if (isPinned) return "pinned";
  if (status === "done") return "unread";
  if (status === "waiting" || status === "running" || status === "awaiting-subs") return "running";
  return "read";
}

function runningUrgencyRank(status: TabStatusKind): number {
  if (status === "waiting") return 0;
  if (status === "running") return 1;
  if (status === "awaiting-subs") return 2;
  return 3;
}

const SEGMENT_ORDER: readonly TabSegmentKind[] = ["pinned", "unread", "running", "read"];

// Keep only positions and divider locations between automatic sorts. Titles, badges
// and click handlers always use the current items, including in inactive projects.
export class TabOrderSnapshot {
  private readonly rows = new Map<string, {
    structure: string;
    layout: SegmentedTabEntry<number>[];
  }>();
  readonly childActivity = new Map<string, number>();

  order<T>(row: string, items: SortableTabItem<T>[], segmented: boolean): SegmentedTabEntry<T>[] {
    if (!segmented) {
      this.rows.delete(row);
      return buildOrderedTabEntries(items, false);
    }
    const structure = JSON.stringify(items.map((item) => [item.key, item.pinIndex]));
    let saved = this.rows.get(row);
    if (saved?.structure !== structure) {
      const layout = buildOrderedTabEntries(items.map((item, index) => ({ ...item, data: index })), true);
      saved = { structure, layout };
      this.rows.set(row, saved);
    }
    return saved.layout.map((entry) => entry.kind === "divider" ? entry : {
      ...entry, item: items[entry.item.data],
    });
  }
}

export function buildOrderedTabEntries<T>(
  items: readonly SortableTabItem<T>[],
  segmented: boolean,
): SegmentedTabEntry<T>[] {
  if (!segmented) {
    const pinned = items
      .filter((it) => it.isPinned)
      .sort((a, b) => a.pinIndex - b.pinIndex || a.originalIndex - b.originalIndex);
    const unpinned = items
      .filter((it) => !it.isPinned)
      .sort((a, b) => a.originalIndex - b.originalIndex);

    const out: SegmentedTabEntry<T>[] = pinned.map((item) => ({
      kind: "tab",
      segment: "pinned",
      item,
    }));
    if (pinned.length > 0 && unpinned.length > 0) {
      out.push({ kind: "divider", variant: "pinned", beforeSegment: "read" });
    }
    for (const item of unpinned) {
      out.push({
        kind: "tab",
        segment: classifyTabSegment(false, item.status),
        item,
      });
    }
    return out;
  }

  const buckets: Record<TabSegmentKind, SortableTabItem<T>[]> = {
    pinned: [],
    unread: [],
    running: [],
    read: [],
  };

  for (const item of items) {
    buckets[classifyTabSegment(item.isPinned, item.status)].push(item);
  }

  buckets.pinned.sort((a, b) => a.pinIndex - b.pinIndex || a.originalIndex - b.originalIndex);
  buckets.unread.sort(
    (a, b) => b.activityAtMs - a.activityAtMs || a.originalIndex - b.originalIndex,
  );
  buckets.running.sort(
    (a, b) =>
      runningUrgencyRank(a.status) - runningUrgencyRank(b.status) ||
      b.activityAtMs - a.activityAtMs ||
      a.originalIndex - b.originalIndex,
  );
  buckets.read.sort(
    (a, b) => b.activityAtMs - a.activityAtMs || a.originalIndex - b.originalIndex,
  );

  const out: SegmentedTabEntry<T>[] = [];
  let prevSegment: TabSegmentKind | null = null;

  for (const segment of SEGMENT_ORDER) {
    const list = buckets[segment];
    if (list.length === 0) continue;
    if (prevSegment !== null) {
      out.push({
        kind: "divider",
        variant: prevSegment === "pinned" ? "pinned" : "segment",
        beforeSegment: segment,
      });
    }
    for (const item of list) {
      out.push({ kind: "tab", segment, item });
    }
    prevSegment = segment;
  }

  return out;
}
