import { archivedRow, decodeRemoteWorkspaceKey, type IndexedProject } from "./sidebar-index.js";

interface Workspace {
  workspaceId: string;
  title: string;
  archived?: boolean;
  remote?: { hostId: string; displayName?: string; state?: string };
}

export type ProjectCatalog = ReadonlyMap<string, Workspace>;

// A filtered sidebar and the conversation list both omit valid projects, including
// empty folders. Use the same complete workspace baseline as CodexHost's sidebar.
function parseCatalog(items: unknown): ProjectCatalog {
  if (!Array.isArray(items) || !items.length) throw new Error("Missing workspace list");
  const catalog = new Map<string, Workspace>();
  for (const item of items) {
    const id = item?.workspaceId;
    if (typeof id !== "string" || !id || catalog.has(id) || typeof item.title !== "string" ||
        (id.startsWith("remote-workspace:") && (!item.remote?.hostId ||
          decodeRemoteWorkspaceKey(id)?.hostId !== item.remote.hostId))) {
      throw new Error("Invalid workspace list");
    }
    const { title, archived, remote } = item;
    catalog.set(id, { workspaceId: id, title, archived, remote });
  }
  return catalog;
}

/** Take one read-only snapshot, then unsubscribe even if the picker was closed mid-request. */
export async function readProjectCatalog(signal: AbortSignal, baseUrl = document.baseURI): Promise<ProjectCatalog> {
  signal.throwIfAborted();
  const url = new URL("./api/remote.mux", baseUrl);
  if (url.origin !== window.location.origin || !["http:", "https:"].includes(url.protocol)) {
    throw new Error("Invalid workspace origin");
  }
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const streamId = crypto.randomUUID?.() ?? "remu-picker-" + Date.now();
  const socket = new WebSocket(url);
  let timeout: number | undefined;
  let cancel: () => void;
  try {
    return await new Promise<ProjectCatalog>((resolve, reject) => {
      cancel = () => reject(signal.reason ?? new Error("Workspace list unavailable"));
      signal.addEventListener("abort", cancel, { once: true });
      timeout = window.setTimeout(cancel, 5000);
      socket.onerror = socket.onclose = cancel;
      socket.onopen = () => socket.send(JSON.stringify({
        type: "open", streamId, endpoint: "workspace/follow", payload: { args: { threadSectionsV1: true } },
      }));
      socket.onmessage = ({ data }) => {
        try {
          const frame = JSON.parse(data);
          if (frame.streamId !== streamId) return;
          if (frame.type === "item" && frame.value?.type === "baseline") {
            resolve(parseCatalog(frame.value.value?.items));
          } else if (frame.type === "error" || frame.type === "end") {
            cancel();
          }
        } catch (error) {
          reject(error);
        }
      };
    });
  } finally {
    window.clearTimeout(timeout);
    signal.removeEventListener("abort", cancel!);
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    socket.close();
  }
}

/** Never expose unverified cached names, even for a moment while the list loads. */
export function pickerProjects(projects: ReadonlyMap<string, IndexedProject>, catalog?: ProjectCatalog): IndexedProject[] {
  const visible: IndexedProject[] = [];
  for (const project of projects.values()) {
    const item = catalog?.get(project.key);
    if (archivedRow(project.rowEl) || item?.archived || (project.cacheOnly && !item)) continue;
    if (!item || !project.cacheOnly) {
      visible.push(project);
    } else {
      visible.push({
        ...project,
        label: project.isRemoteFallback ? project.label : item.title || project.label,
        hostName: item.remote?.displayName || project.hostName,
      });
    }
  }
  return visible;
}
