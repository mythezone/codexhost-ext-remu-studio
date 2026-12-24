import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const out = await build({
  entryPoints: ["src/web/remote-tab-activity.ts"], format: "esm", platform: "browser",
  target: "es2022", bundle: true, write: false,
});
const { RemoteTabActivity, isRemoteTab } = await import(
  "data:text/javascript;base64," + Buffer.from(out.outputFiles[0].contents).toString("base64")
);
const remote = (host, thread) => "web-remote:" + Buffer.from(JSON.stringify([host, thread])).toString("base64url");
const first = remote("host-a", "same-thread");
const second = remote("host-a", "other");
const third = remote("host-b", "same-thread");
const row = (sessionId, running, extra) => ({ sessionId, running, agentAvailable: true, ...extra });

function fixture(t, page) {
  const requests = [], sockets = [], timers = new Map();
  let tick = 0, changes = 0;
  const origin = "https://test.invalid";
  const globals = {
    document: { hidden: false, baseURI: origin + "/ch/" },
    window: {
      location: { origin },
      setTimeout(fn, ms) { timers.set(++tick, { fn, ms }); return tick; },
      clearTimeout(id) { timers.delete(id); },
    },
    fetch: async (url, opts) => {
      assert.equal(url.href, origin + "/ch/api/session/list");
      assert.equal(opts.mode, "same-origin");
      assert.equal(opts.credentials, "same-origin");
      const request = JSON.parse(opts.body).payload.args._request;
      requests.push({ request, signal: opts.signal });
      const data = await page(request);
      return Response.json({ result: { ok: true, value: data } });
    },
    WebSocket: class {
      constructor(url) {
        assert.equal(url.href, "wss://test.invalid/ch/api/remote.mux");
        sockets.push(this);
        queueMicrotask(() => this.onopen());
      }
      send(data) {
        const { type, streamId, endpoint } = JSON.parse(data);
        assert.equal(type, "open", "subscriptions are read-only");
        if (endpoint === "workspace/follow") {
          assert.equal(this.workspaceStream, undefined);
          assert.notEqual(streamId, this.streamId);
          this.workspaceStream = streamId;
          return;
        }
        assert.equal(this.streamId, undefined);
        assert.equal(endpoint, "$events");
        this.streamId = streamId;
        this.emit({ type: "ready" });
      }
      emit(value, streamId = this.streamId) { this.onmessage({ data: JSON.stringify({ type: "item", streamId, value }) }); }
      event(event, ...args) { this.emit({ type: "emit", event: "api-session/" + event, args }); }
      close() { this.closed = true; this.onclose(); }
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  }
  const memberships = [];
  const tracker = new RemoteTabActivity(() => changes++, (items, open, archived) => {
    memberships.push(items.flatMap(w => w.sessionIds.filter(id => open.has(id) && !archived.has(id))));
  });
  const sync = (ids, viewed = []) => tracker.sync(new Set(ids), new Set(viewed));
  const run = async (ms = 0) => {
    const found = [...timers].find(([, timer]) => timer.ms === ms);
    assert.ok(found, "expected timer of " + ms + "ms");
    timers.delete(found[0]);
    found[1].fn();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { requests, sockets, memberships, timers, tracker, sync, run, changes: () => changes };
}

test("remote tabs follow simultaneous work across pages and hosts, without a visible sidebar", async (t) => {
  assert.equal(isRemoteTab(first), true);
  assert.equal(isRemoteTab("remote-control:device:task"), true);
  assert.equal(isRemoteTab("same-thread"), false);
  const { tracker, sync, run, requests, sockets, memberships, changes } = fixture(t, ({ cursor }) => cursor
    ? { items: [row(second, true), row(third, false)], nextCursor: "unused" }
    : { items: [row(first, true), row("same-thread", true)], nextCursor: "next" });
  sync([first, second, third], [second]);
  await run();
  assert.deepEqual(requests.map((r) => r.request), [
    { includeArchived: false }, { includeArchived: false, cursor: "next" },
  ]);
  assert.equal(tracker.status(first), "running");
  assert.equal(tracker.status(second), "running");
  assert.equal(tracker.status(third), undefined);
  assert.equal(tracker.status("same-thread"), undefined);
  assert.equal(changes(), 1);
  const socket = sockets[0];
  const workspace = { remote: { hostId: "host-a" }, sessionIds: [first, second] };
  socket.emit({ type: "baseline", value: { items: [workspace], archivedSessionIds: [second] } }, socket.workspaceStream);
  socket.emit({ type: "upsert", workspace: { ...workspace, sessionIds: [first] } }, socket.workspaceStream);
  assert.deepEqual(memberships, [[first], [first]]);
  socket.event("status", third, true);
  socket.event("added", row(first, false));
  socket.event("status", second, false);
  assert.equal(tracker.status(first), "done");
  assert.equal(tracker.status(second), undefined, "a visible reply is read");
  assert.equal(tracker.status(third), "running");
  sync([second, first, third], [first]);
  assert.equal(tracker.status(first), undefined);
  socket.event("status", first, false);
  socket.event("status", "same-thread", true);
  socket.emit({ type: "waterfall", event: "unrelated" });
  assert.equal(changes(), 4);
  assert.equal(requests.length, 2);
  assert.equal(sockets.length, 1);
});

test("offline, missing, blank and archived remote sessions do not generate unread replies", async (t) => {
  let items = [row(first, true), row(second, true), row(third, true)];
  const { tracker, sync, run, sockets } = fixture(t, () => ({ items }));
  sync([first, second, third]);
  await run();
  sockets[0].event("added", row(first, false, { agentAvailable: false }));
  sockets[0].event("added", row(second, false, { projections: { values: { remoteHost: { state: "disconnected" } } } }));
  sockets[0].event("removed", third);
  for (const id of [first, second, third]) assert.equal(tracker.status(id), undefined);
  for (const id of [first, second, third]) sockets[0].event("status", id, true);
  items = [row(first, false, { blank: true }), row(second, true, { archived: true })];
  await run(60000);
  for (const id of [first, second, third]) assert.equal(tracker.status(id), undefined);
});

test("live events win against slow snapshots, and closing the last remote tab stops all work", async (t) => {
  let resolve;
  const gate = new Promise((done) => { resolve = done; });
  const { tracker, sync, run, requests, sockets, timers } = fixture(t, () => gate);
  sync([]);
  assert.equal(timers.size, 0);
  sync([first, second]);
  await run();
  sockets[0].event("status", first, true);
  sockets[0].event("removed", second);
  resolve({ items: [row(first, false), row(second, true)] });
  await new Promise((done) => setImmediate(done));
  assert.equal(tracker.status(first), "running");
  assert.equal(tracker.status(second), undefined);
  sync([]);
  assert.equal(sockets[0].closed, true);
  assert.equal(timers.size, 0);
  sockets[0].event("status", first, true);
  assert.equal(tracker.status(first), undefined);
  assert.equal(requests.length, 1);
});

test("hidden windows cancel in-flight requests and recover from unavailable events on resume", async (t) => {
  let slow = true;
  const { tracker, sync, run, requests, sockets, timers } = fixture(t, () =>
    slow ? new Promise(() => {}) : { items: [row(first, true)] });
  sync([first]);
  await run();
  document.hidden = true;
  sync([first]);
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(sockets[0].closed, true);
  document.hidden = false;
  globalThis.WebSocket = class { constructor() { throw new Error("unavailable"); } };
  slow = false;
  sync([first]);
  await run();
  assert.equal(tracker.status(first), "running");
  assert.ok([...timers.values()].some((timer) => timer.ms === 8000));
});

test("a dropped stream reconnects, and stale callbacks cannot overwrite the new connection", async (t) => {
  const { tracker, sync, run, sockets, timers } = fixture(t, () => ({ items: [row(first, true)] }));
  sync([first]);
  await run();
  sockets[0].close();
  await run(5000);
  assert.equal(sockets.length, 2);
  sockets[0].event("status", first, false);
  assert.equal(tracker.status(first), "running");
  sockets[1].event("status", first, false);
  assert.equal(tracker.status(first), "done");
  tracker.pause();
  assert.equal(timers.size, 0);
  assert.equal(sockets[1].closed, true);
});

test("a prolonged outage clears stale running lights without manufacturing a completion", async (t) => {
  let online = true;
  const { tracker, sync, run } = fixture(t, () => {
    if (!online) throw new Error("offline");
    return { items: [row(first, true)] };
  });
  globalThis.WebSocket = class { constructor() { throw new Error("unavailable"); } };
  sync([first]);
  await run();
  online = false;
  await run(8000);
  assert.equal(tracker.status(first), "running");
  await run(8000);
  assert.equal(tracker.status(first), undefined);
  online = true;
  await run(8000);
  assert.equal(tracker.status(first), "running");
});
