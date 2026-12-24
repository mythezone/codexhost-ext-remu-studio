import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

async function importModule(entry) {
  const { outputFiles } = await build({
    entryPoints: [entry], target: "es2022", format: "esm", bundle: true, write: false,
  });
  return import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
}

const { SidebarIndex } = await importModule("src/web/sidebar-index.ts");
const { readProjectHistory } = await importModule("src/web/project-history.ts");

test("an expanded project can temporarily lose all rows without archiving its conversations", () => {
  globalThis.window = { setTimeout: () => 1 };
  const row = {
    matches: () => false,
    querySelector: () => null, querySelectorAll: () => [], closest: () => null,
    getAttribute: (attr) => attr === "data-row-key" ? "session:older" : null,
    getBoundingClientRect: () => ({ width: 100 }),
  };
  let rows = [row];
  const section = { querySelector: () => ({
    querySelectorAll: (selector) => selector === "button" ? [] : rows,
  }) };
  const header = {
    querySelector: () => null, closest: () => section,
    getAttribute: (attr) => attr === "data-row-key" ? "workspace:p" : "true",
  };
  const sidebar = {
    querySelector: () => null,
    querySelectorAll: (s) => s.includes("workspace:") ? [header] : s.includes("session:") ? rows : [],
  };
  const doc = { querySelector: () => sidebar };
  const index = new SidebarIndex();
  index.scan(doc, null);
  assert.deepEqual(index.projects.get("p").sessionIds, ["older"]);
  rows = [];
  index.scan(doc, null);
  assert.equal(index.isArchived("older"), false);
  assert.deepEqual(index.projects.get("p").sessionIds, ["older"]);
  index.updateTree({ nodes: { older: { archived: true } } });
  index.scan(doc, null);
  assert.deepEqual(index.projects.get("p").sessionIds, []);
});

test("a remote workspace arriving after startup repairs hidden tabs only on its own host", () => {
  const key = (type, host, id) => type + ":" + Buffer.from(JSON.stringify([host, id])).toString("base64url");
  const a = key("web-remote", "a", "thread");
  const b = key("web-remote", "b", "thread");
  const other = key("web-remote", "a", "closed");
  const real = key("remote-workspace", "a", "project");
  const fallback = key("remote-workspace", "a", null);
  const cache = { sessions: { [a]: { title: "Earlier", projectKey: fallback, isRemote: true } } };
  globalThis.window = { localStorage: { getItem: () => JSON.stringify(cache) }, setTimeout: () => 1 };
  const index = new SidebarIndex();
  const doc = { querySelector: () => null };
  index.scan(doc, null);
  const project = { workspaceId: real, remote: { hostId: "a", displayName: "A" }, title: "Design",
    path: "/design", sessionIds: [a, b, other] };
  const open = new Set([a, b]);
  assert.equal(index.recoverRemoteProjects([project], open), true);
  index.scan(doc, { id: a, workspaceId: fallback, cwd: null, isRemote: true });
  assert.equal(index.getProjectForSession(a)?.label, "Design");
  assert.equal(index.getProjectForSession(a)?.key, real);
  assert.equal(index.sessions.has(b), false);
  assert.equal(index.sessions.has(other), false);
  assert.equal(index.recoverRemoteProjects([project], open), false);
  assert.equal(index.recoverRemoteProjects([{ ...project, workspaceId: fallback }], open), false);
});

test("only activity changes can skip a sidebar scan, even when a tree revision is reused", () => {
  const index = new SidebarIndex();
  const snapshot = { revision: 1, nodes: { a: { title: "A", updatedAtMs: 10 } } };
  assert.equal(index.updateTree(snapshot), "tree");
  assert.equal(index.updateTree(structuredClone(snapshot)), false);
  snapshot.nodes.a.updatedAtMs = 20;
  assert.equal(index.updateTree(snapshot), "activity");
  assert.equal(index.tree.nodes.a.updatedAtMs, 20);
  snapshot.nodes.a.archived = true;
  assert.equal(index.updateTree(snapshot), "tree");
  assert.equal(index.isArchived("a"), true);
});

test("history titles need confirmation in tab search until a live tree or sidebar row returns", () => {
  const index = new SidebarIndex();
  const doc = { querySelector: () => null };
  const item = { id: "older", projectKey: "p", title: "Earlier", isRemote: false, status: "" };
  index.rememberHistory("p", [item], new Set(["older"]), new Set());
  index.scan(doc, null);
  assert.equal(index.sessions.get("older").cacheOnly, true);

  const node = { title: "Earlier", archived: false, updatedAtMs: 1 };
  const tree = { nodes: { older: node } };
  assert.equal(index.updateTree(tree), "tree");
  index.scan(doc, null);
  assert.equal(index.sessions.get("older").cacheOnly, false);
  index.markArchived("older");
  node.updatedAtMs++;
  assert.equal(index.updateTree(tree), "activity");
  assert.equal(index.isPendingArchive("older"), true);

  node.archived = true;
  assert.equal(index.updateTree(tree), "tree");
  index.scan(doc, null);
  assert.equal(index.sessions.has("older"), false);
  node.archived = false;
  assert.equal(index.updateTree(tree), "tree");
  index.scan(doc, null);
  assert.equal(index.sessions.has("older"), true);
  assert.equal(index.isPendingArchive("older"), false);
});

test("workspace history continues past empty pages and excludes foreign, blank and archived rows", async () => {
  const workspaceId = "codex-project:p";
  globalThis.document = { baseURI: "https://example.test/ch/" };
  const requests = [];
  const pages = [
    { items: [{ sessionId: "a" }, { sessionId: "other" }], nextCursor: "1" },
    { items: [], nextCursor: "2" },
    {
      items: [{ sessionId: "a" }, { sessionId: "old" }, { sessionId: "deleted" },
        { sessionId: "archived" }, { sessionId: "blank", blank: true }],
      archivedSessionIds: ["deleted"], nextCursor: "3",
    },
    { items: [{ sessionId: "earlier" }] },
  ];
  globalThis.fetch = async (url, options) => {
    assert.equal(url.href, "https://example.test/ch/api/session/list");
    const message = JSON.parse(options.body);
    assert.equal(message.method, "session/list");
    requests.push(message.payload.args._request);
    return Response.json({ result: { ok: true, value: pages.shift() } });
  };
  let closed = false;
  globalThis.WebSocket = class {
    constructor(url) {
      assert.equal(url.href, "wss://example.test/ch/api/remote.mux");
      queueMicrotask(() => this.onopen());
    }
    send(message) {
      const { streamId, endpoint } = JSON.parse(message);
      assert.equal(endpoint, "workspace/follow");
      const snapshot = {
        items: [{ workspaceId, sessionIds: ["a", "old", "earlier", "deleted", "archived", "blank"] }],
        archivedSessionIds: ["archived"],
      };
      this.onmessage({ data: JSON.stringify({ type: "item", streamId, value: { type: "baseline", value: snapshot } }) });
    }
    close() { closed = true; }
  };
  const { signal } = new AbortController();
  const page = await readProjectHistory(workspaceId, undefined, signal);
  assert.deepEqual(page.sessions.map((item) => item.id), ["a", "old"]);
  assert.equal(closed, true);
  const next = await readProjectHistory(workspaceId, page.cursor, signal);
  assert.deepEqual(next.sessions.map((item) => item.id), ["earlier"]);
  assert.equal(next.cursor, undefined);
  assert.deepEqual(requests, [{}, ...["1", "2", "3"].map((cursor) => ({ cursor, workspaceId }))]);
});
