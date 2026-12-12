import { createUiIconSvg } from "../shared/ui-icons.js";
import { attachImeInputKeys } from "./ime-guard.js";
import { UNGROUPED_PROJECT_KEY, archivedRow, isUnclassifiedProjectKey, type IndexedSession, type SidebarIndex } from "./sidebar-index.js";

interface PickerLabel {
  label: string;
  meta?: string;
  alias?: string;
}

interface PickerItem extends PickerLabel {
  key: string;
  icon?: () => HTMLElement | undefined;
  status?: string;
  select: () => void;
}

export function pickerSessions(
  index: Pick<SidebarIndex, "projects" | "sessions" | "isArchived" | "isPendingArchive">,
  projectKey?: string,
): IndexedSession[] {
  const scoped = projectKey && projectKey !== UNGROUPED_PROJECT_KEY;
  const unclassified = projectKey && isUnclassifiedProjectKey(projectKey, index.projects);
  const candidates = scoped
    ? (index.projects.get(projectKey)?.sessionIds ?? []).map((id) => index.sessions.get(id))
    : [...index.sessions.values()];
  return candidates.filter((s): s is IndexedSession => Boolean(
    s && !s.isBlank && !index.isArchived(s.id) && !index.isPendingArchive(s.id) && !archivedRow(s.rowEl) &&
    (!unclassified || isUnclassifiedProjectKey(s.projectKey, index.projects)),
  ));
}

interface SessionPage {
  items: Array<{ sessionId: string; blank?: boolean; archived?: boolean }>;
  archivedSessionIds?: string[];
  nextCursor?: string | null;
}

async function* sessionPages(signal: AbortSignal, baseUrl: string): AsyncGenerator<SessionPage> {
  const seen = new Set<string>();
  let cursor: string | undefined;
  while (!signal.aborted) {
    const response = await fetch(new URL("./api/session/list", baseUrl), {
      method: "POST",
      mode: "same-origin",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "client-request",
        rpcId: crypto.randomUUID?.() ?? "remu-picker-" + Date.now(),
        method: "session/list",
        payload: { args: { _request: { includeArchived: false, cursor } } },
      }),
      signal,
    });
    if (!response.ok) throw new Error("Session list unavailable");
    const { result } = await response.json();
    const page = result?.value;
    if (!result?.ok || !Array.isArray(page?.items)) throw new Error("Invalid session list");
    yield page;
    cursor = page.nextCursor;
    if (!cursor) break;
    if (typeof cursor !== "string" || seen.has(cursor)) break;
    seen.add(cursor);
  }
}

/** Only confirm cached titles against the live, paginated local + remote list. */
export async function confirmCachedSessions(
  ids: readonly string[],
  signal: AbortSignal,
  baseUrl = document.baseURI,
): Promise<Set<string>> {
  const pending = new Set(ids);
  const confirmed = new Set<string>();
  if (!pending.size) return confirmed;
  for await (const page of sessionPages(signal, baseUrl)) {
    for (const { sessionId, blank, archived } of page.items) {
      if (!blank && !archived && pending.delete(sessionId)) confirmed.add(sessionId);
    }
    for (const id of page.archivedSessionIds ?? []) {
      pending.delete(id);
      confirmed.delete(id);
    }
    if (!pending.size) break;
  }
  return confirmed;
}

export function filterPickerItems<T extends PickerLabel>(items: T[], query: string, initialLimit?: number): T[] {
  const normalize = (text: string) => text.normalize("NFKC").toLowerCase();
  const q = normalize(query).trim();
  // The short default list should never limit which conversations can be found.
  if (!q) return initialLimit === undefined ? items : items.slice(0, initialLimit);
  const words = q.split(/\s+/u);
  return items.filter(({ label, meta, alias }) => {
    const text = normalize([label, meta, alias].join(" "));
    return words.every((word) => text.includes(word));
  });
}

export function createTabPicker(opts: {
  placeholder: string;
  empty: string;
  noMatches: string;
  items: () => PickerItem[];
  pendingMessage?: () => string | undefined;
  initialLimit?: number;
  close: () => void;
  anchor: HTMLElement;
}) {
  const pop = document.createElement("div");
  pop.className = "remu-popover remu-tab-picker";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", opts.placeholder);
  const field = document.createElement("div");
  field.className = "remu-tab-search";
  const search = document.createElement("input");
  search.type = "search";
  search.className = "remu-text-input";
  search.placeholder = opts.placeholder;
  search.autocomplete = "off";
  search.spellcheck = false;
  search.setAttribute("role", "combobox");
  search.setAttribute("aria-label", opts.placeholder);
  search.setAttribute("aria-autocomplete", "list");
  search.setAttribute("aria-expanded", "true");
  field.append(createUiIconSvg("search", 15), search);

  const list = document.createElement("div");
  list.className = "remu-popover-list";
  list.id = "remu-tab-picker-options";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", opts.placeholder);
  search.setAttribute("aria-controls", list.id);
  const empty = document.createElement("div");
  empty.className = "remu-popover-empty";
  empty.setAttribute("role", "status");
  pop.append(field, list, empty);

  let active = -1;
  const highlight = (index: number): void => {
    if (active === index) return;
    list.children[active]?.setAttribute("aria-selected", "false");
    active = index;
    const option = list.children[index];
    if (option) {
      option.setAttribute("aria-selected", "true");
      search.setAttribute("aria-activedescendant", option.id);
    } else {
      search.removeAttribute("aria-activedescendant");
    }
  };

  let shown: PickerItem[] = [];
  const render = (refresh = false): void => {
    const matches = filterPickerItems(opts.items(), search.value, opts.initialLimit);
    const message = matches.length ? "" : opts.pendingMessage?.() ?? (search.value.trim() ? opts.noMatches : opts.empty);
    if (refresh && message === empty.textContent && matches.length === shown.length &&
        matches.every((item, i) => item.key === shown[i].key && item.label === shown[i].label &&
          item.meta === shown[i].meta && item.status === shown[i].status)) return;
    const previousKey = refresh ? shown[active]?.key : undefined;
    const previousIndex = active;
    const previousScroll = refresh ? list.scrollTop : 0;
    shown = matches;
    highlight(-1);
    list.replaceChildren();
    empty.hidden = matches.length > 0;
    empty.textContent = message;
    matches.forEach((item, i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.className = "remu-popover-item";
      button.id = list.id + "-" + i;
      button.title = item.label;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", "false");
      const icon = item.icon?.();
      if (icon) button.append(icon);
      const label = document.createElement("span");
      label.className = "remu-popover-item-label";
      label.textContent = item.label;
      button.append(label);
      if (item.meta) {
        const meta = document.createElement("span");
        meta.className = "remu-popover-item-meta";
        meta.textContent = item.meta;
        button.append(meta);
      }
      if (item.status) {
        const dot = document.createElement("span");
        dot.className = "remu-status-dot is-" + item.status;
        button.append(dot);
      }
      button.addEventListener("pointermove", () => highlight(i));
      button.addEventListener("click", () => {
        // A sidebar update can arrive between the last render and pressing Enter.
        const current = opts.items().find((entry) => entry.key === item.key);
        if (!current) {
          render(true);
          return;
        }
        opts.close();
        current.select();
      });
      list.append(button);
    });
    if (matches.length) {
      const kept = matches.findIndex((item) => item.key === previousKey);
      const nearest = previousKey ? Math.min(previousIndex, matches.length - 1) : 0;
      highlight(kept >= 0 ? kept : nearest);
    }
    list.scrollTop = previousScroll;
  };

  search.addEventListener("input", () => render());
  attachImeInputKeys(search, {
    stopPropagation: true,
    onCommit: () => (list.children[active] as HTMLButtonElement | undefined)?.click(),
    onCancel: () => {
      opts.close();
      opts.anchor.focus({ preventScroll: true });
    },
    onStep: (step) => {
      const count = list.childElementCount;
      if (!count) return;
      highlight((active + step + count) % count);
      list.children[active].scrollIntoView({ block: "nearest" });
    },
  });
  pop.addEventListener("focusout", (event) => {
    if (event.relatedTarget instanceof Node && !pop.contains(event.relatedTarget)) opts.close();
  });
  render();
  return { pop, search, refresh: () => render(true) };
}
