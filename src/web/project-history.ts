import { tr, type StudioLocale } from "../shared/i18n.js";
import type { IndexedSession, SidebarIndex } from "./sidebar-index.js";

interface SessionSummary {
  sessionId: string;
  blank?: boolean;
  running?: boolean;
  updatedAt?: number;
  projections?: { values?: { title?: string; harnessIdentity?: { id?: string } } };
}

interface SessionPage {
  items: SessionSummary[];
  archivedSessionIds?: string[];
  nextCursor?: string | null;
}

interface WorkspaceSnapshot {
  items: Array<{ workspaceId: string; sessionIds: string[] }>;
  archivedSessionIds?: string[];
}

// Use the same authenticated origin as the host. The initial page is global.
// A workspaceId is only valid together with a cursor issued by session/list.
async function readPage(workspaceId: string, cursor: string | undefined, signal: AbortSignal): Promise<SessionPage> {
  const method = "session/list";
  const request = cursor ? { cursor, workspaceId } : {};
  const response = await fetch(new URL("./api/session/list", document.baseURI), {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "client-request", rpcId: "remu-history", method, payload: { args: { _request: request } },
    }),
    signal,
  });
  if (!response.ok) throw new Error("Session list unavailable");
  const { result } = await response.json();
  if (!result?.ok || !Array.isArray(result.value?.items)) throw new Error("Invalid session list");
  return result.value;
}

// session/list can include ancestors in other workspaces. Read one authoritative
// membership snapshot after paging, then close the stream. No cwd heuristics.
function readMembership(signal: AbortSignal): Promise<WorkspaceSnapshot> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const url = new URL("./api/remote.mux", document.baseURI);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    const streamId = "remu-history";
    const finish = (snapshot?: WorkspaceSnapshot): void => {
      signal.removeEventListener("abort", cancel);
      socket.onclose = socket.onerror = socket.onmessage = socket.onopen = null;
      socket.close();
      if (snapshot) resolve(snapshot);
      else reject(new Error("Workspace snapshot unavailable"));
    };
    const cancel = (): void => finish();
    signal.addEventListener("abort", cancel, { once: true });
    socket.onclose = socket.onerror = cancel;
    socket.onopen = () => socket.send(JSON.stringify({
      type: "open", endpoint: "workspace/follow", streamId, payload: { args: {} },
    }));
    socket.onmessage = ({ data }) => {
      try {
        const event = JSON.parse(data);
        if (event.streamId !== streamId) return;
        const snapshot = event.type === "item" && event.value?.type === "baseline" && event.value.value;
        finish(Array.isArray(snapshot?.items) ? snapshot : undefined);
      } catch {
        cancel();
      }
    };
  });
}

export async function readProjectHistory(workspaceId: string, cursor: string | undefined, signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  const summaries = new Map<string, SessionSummary>();
  const archived = new Set<string>();
  const visited = new Set<string>();
  // Bound work per user action. An empty intermediate page can still have a continuation.
  for (let i = 0; i < 3; i++) {
    if (cursor) visited.add(cursor);
    const page = await readPage(workspaceId, cursor, deadline);
    for (const id of page.archivedSessionIds ?? []) archived.add(id);
    for (const item of page.items) {
      if (item.sessionId && !item.blank) summaries.set(item.sessionId, item);
    }
    cursor = page.nextCursor || undefined;
    if (!cursor) break;
    if (visited.has(cursor)) throw new Error("Session cursor did not advance");
  }
  const snapshot = await readMembership(deadline);
  const workspace = snapshot.items.find((item) => item.workspaceId === workspaceId);
  if (!workspace) throw new Error("Workspace no longer present");
  const members = new Set(workspace.sessionIds);
  for (const id of snapshot.archivedSessionIds ?? []) archived.add(id);
  const sessions: IndexedSession[] = [];
  for (const [id, item] of summaries) {
    if (!members.has(id) || archived.has(id)) continue;
    const values = item.projections?.values;
    sessions.push({
      id, projectKey: workspaceId, title: values?.title ?? "",
      harnessId: values?.harnessIdentity?.id, updatedAtMs: item.updatedAt,
      status: item.running ? "running" : "",
      isRemote: id.startsWith("web-remote:") || id.startsWith("remote-control:"),
    });
  }
  return { sessions, members, archived, cursor };
}

export function openProjectHistory(
  host: HTMLElement,
  index: SidebarIndex,
  projectKey: string,
  locale: StudioLocale,
  open: (id: string) => Promise<void>,
): () => void {
  const abort = new AbortController();
  const dialog = document.createElement("dialog");
  dialog.className = "remu-modal remu-project-history";
  const header = document.createElement("div");
  header.className = "remu-modal-header";
  const title = document.createElement("h3");
  title.textContent = tr(locale, "projectHistory") + " · " + (index.projects.get(projectKey)?.label || projectKey);
  dialog.setAttribute("aria-label", title.textContent);
  const dismiss = document.createElement("button");
  dismiss.className = "remu-modal-close";
  dismiss.textContent = "×";
  dismiss.setAttribute("aria-label", tr(locale, "cancel"));
  header.append(title, dismiss);
  const body = document.createElement("div");
  body.className = "remu-modal-body";
  const search = document.createElement("input");
  search.type = "search";
  search.className = "remu-text-input";
  search.placeholder = tr(locale, "historyFilter");
  search.setAttribute("aria-label", search.placeholder);
  const list = document.createElement("div");
  list.className = "remu-history-results";
  const more = document.createElement("button");
  more.className = "remu-popover-item remu-popover-item-accent";
  const status = document.createElement("div");
  status.className = "remu-popover-empty";
  status.setAttribute("role", "status");
  body.append(search, list, status, more);
  dialog.append(header, body);
  host.append(dialog);
  const close = (): void => {
    abort.abort();
    dialog.close();
    dialog.remove();
  };
  dismiss.onclick = close;
  dialog.oncancel = close;
  const results = new Map<string, IndexedSession>();
  let cursor: string | undefined;
  let loading = false;
  let failed = false;
  const render = (): void => {
    const query = search.value.trim().toLowerCase();
    const frag = document.createDocumentFragment();
    const sorted = [...results.values()].sort((a, b) => (b.updatedAtMs ?? 0) - (a.updatedAtMs ?? 0));
    for (const session of sorted) {
      const label = session.title || tr(locale, "untitledThread");
      if (index.isArchived(session.id) || !label.toLowerCase().includes(query)) continue;
      const button = document.createElement("button");
      button.className = "remu-popover-item";
      const text = document.createElement("span");
      text.className = "remu-popover-item-label";
      text.textContent = button.title = label;
      const meta = document.createElement("span");
      meta.className = "remu-popover-item-meta";
      meta.textContent = session.harnessId ?? "";
      button.append(text, meta);
      button.onclick = async () => {
        button.disabled = true;
        try {
          await open(session.id);
          close();
        } catch {
          button.disabled = false;
          status.hidden = false;
          status.textContent = tr(locale, "historyOpenFailed");
        }
      };
      frag.append(button);
    }
    list.replaceChildren(frag);
    status.hidden = !loading && !failed && list.childElementCount > 0;
    status.textContent = tr(locale, loading ? "historyLoading" : failed ? "historyFailed" : "noMatchingItems");
    more.hidden = loading || (!failed && !cursor);
    more.textContent = tr(locale, failed ? "historyRetry" : "historyMore");
  };
  const load = async (): Promise<void> => {
    if (loading) return;
    loading = true;
    failed = false;
    render();
    try {
      const page = await readProjectHistory(projectKey, cursor, abort.signal);
      if (abort.signal.aborted) return;
      for (const id of results.keys()) {
        if (!page.members.has(id) || page.archived.has(id)) results.delete(id);
      }
      for (const session of page.sessions) results.set(session.id, session);
      index.rememberHistory(projectKey, page.sessions, page.members, page.archived);
      cursor = page.cursor;
    } catch {
      failed = true;
    } finally {
      loading = false;
      if (!abort.signal.aborted) render();
    }
  };
  more.onclick = load;
  search.oninput = render;
  dialog.showModal();
  search.focus({ preventScroll: true });
  void load();
  return close;
}
