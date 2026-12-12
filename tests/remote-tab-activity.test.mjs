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
const agent = (id) => ({ projections: { values: { harnessIdentity: { id } } } });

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
        assert.equal(this.streamId, undefined, "the subscription is read-only");
        const { streamId, endpoint } = JSON.parse(data);
        assert.equal(endpoint, "$events");
        this.streamId = streamId;
        this.emit({ type: "ready" });
      }
      emit(value) { this.onmessage({ data: JSON.stringify({ type: "item", streamId: this.streamId, value }) }); }
      event(event, ...args) { this.emit({ type: "emit", event: "api-session/" + event, args }); }
      close() { this.closed = true; this.onclose(); }
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  }
  const tracker = new RemoteTabActivity(() => changes++);
  const sync = (ids, viewed = []) => tracker.sync(new Set(ids), new Set(viewed));
  const run = async (ms = 0) => {
    const found = [...timers].find(([, timer]) => timer.ms === ms);
    assert.ok(found, "expected timer of " + ms + "ms");
    timers.delete(found[0]);
    found[1].fn();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { requests, sockets, timers, tracker, sync, run, changes: () => changes };
}

test("remote tabs follow simultaneous work across pages and hosts, without a visible sidebar", async (t) => {
  assert.equal(isRemoteTab(first), true);
  assert.equal(isRemoteTab("remote-control:device:task"), true);
  assert.equal(isRemoteTab("same-thread"), false);
  const { tracker, sync, run, requests, sockets, changes } = fixture(t, ({ cursor }) => cursor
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

test("open tabs recover their own agent even when idle or on another host", async (t) => {
  const { tracker, sync, run, changes, sockets, requests } = fixture(t, ({ cursor }) => cursor
    ? { items: [row(third, false, agent("antigravity"))] }
    : { items: [row(first, false, agent("codex")), row("same-thread", true, agent("other"))], nextCursor: "next" });
  sync([first, third]);
  await run();
  assert.equal(tracker.harnessId(first), "codex");
  assert.equal(tracker.harnessId(third), "antigravity");
  assert.equal(tracker.harnessId("same-thread"), undefined);
  assert.equal(tracker.status(first), undefined);
  assert.equal(changes(), 1, "an identity-only change should redraw the tabs");
  await run(60000);
  assert.equal(changes(), 1, "unchanged identities do not cause another render");
  assert.equal(requests.length, 4, "status and identity share a paginated request");
  sockets[0].event("status", first, true);
  sockets[0].event("status", first, false);
  assert.equal(tracker.harnessId(first), "codex");
  assert.equal(tracker.status(first), "done");
  sockets[0].event("added", row(first, false, agent("antigravity")));
  assert.equal(tracker.harnessId(first), "antigravity");
  sockets[0].event("removed", first);
  assert.equal(tracker.harnessId(first), undefined);
  sync([]);
  assert.equal(tracker.harnessId(third), undefined);
});

test("a live status does not suppress the agent in a slower snapshot or revive a removed tab", async (t) => {
  let release;
  const delayed = new Promise((resolve) => { release = resolve; });
  const { tracker, sync, run, sockets } = fixture(t, () => delayed);
  sync([first, second, third]);
  await run();
  sockets[0].event("status", first, true);
  sockets[0].event("removed", second);
  sockets[0].event("added", row(third, true, agent("antigravity")));
  release({ items: [first, second, third].map((id) => row(id, false, agent("codex"))) });
  await new Promise((done) => setImmediate(done));
  assert.equal(tracker.harnessId(first), "codex");
  assert.equal(tracker.status(first), "running");
  assert.equal(tracker.harnessId(second), undefined);
  assert.equal(tracker.harnessId(third), "antigravity");
  assert.equal(tracker.status(third), "running");
});

test("missing local icons use a single lookup without a stream, polling or synthetic activity", async (t) => {
  const { tracker, run, sockets, requests, timers, changes } = fixture(t, () => ({
    items: [row("local", true, agent("codex")), row("unknown", false, agent("  ")), row("bad", true, agent(42))],
  }));
  const lookup = () => tracker.sync(new Set(), new Set(), new Set(["local", "unknown", "bad"]));
  lookup();
  await run();
  assert.equal(tracker.harnessId("local"), "codex");
  assert.equal(tracker.harnessId("unknown"), undefined);
  assert.equal(tracker.harnessId("bad"), undefined);
  assert.equal(tracker.status("local"), undefined);
  lookup();
  assert.equal(changes(), 1);
  assert.equal(sockets.length, 0);
  assert.equal(requests.length, 1);
  assert.equal(timers.size, 0);
  tracker.sync(new Set(), new Set());
  assert.equal(tracker.harnessId("local"), undefined);
});

test("a local lookup shares remote pages but does not extend later polls for a missing local tab", async (t) => {
  const { tracker, run, sockets, requests, timers } = fixture(t, ({ cursor }) => cursor
    ? { items: [row("local", true, agent("codex"))] }
    : { items: [row(first, true, agent("antigravity"))], nextCursor: "next" });
  const sync = (ids) => tracker.sync(new Set(ids), new Set(), new Set(["local", "missing"]));
  sync([first]);
  await run();
  assert.equal(requests.length, 2);
  assert.equal(tracker.harnessId(first), "antigravity");
  assert.equal(tracker.harnessId("local"), "codex");
  assert.equal(tracker.status("local"), undefined);
  await run(60000);
  assert.equal(requests.length, 3);
  sync([]);
  assert.equal(tracker.harnessId(first), undefined);
  assert.equal(tracker.harnessId("local"), "codex");
  assert.equal(sockets[0].closed, true);
  assert.equal(timers.size, 0);
  tracker.sync(new Set(), new Set(), new Set(["local"]));
  sync([]);
  await run();
  assert.equal(requests.length, 5, "reopening the missing local tab should retry the lookup");
  assert.equal(timers.size, 0);
});

test("archived and blank rows discard fallback identities while an interrupted stream retains them", async (t) => {
  let page = { items: [first, second, third].map((id) => row(id, false, agent("codex"))) };
  const { tracker, run, sockets, sync } = fixture(t, () => page);
  sync([first, second, third]);
  await run();
  sockets[0].close();
  assert.equal(tracker.harnessId(first), "codex");
  page = { archivedSessionIds: [first], items: [
    row(first, true, agent("codex")), row(second, true, { blank: true, ...agent("codex") }), row(third, true, { archived: true }),
  ] };
  await run(5000);
  for (const id of [first, second, third]) assert.equal(tracker.harnessId(id), undefined);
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
