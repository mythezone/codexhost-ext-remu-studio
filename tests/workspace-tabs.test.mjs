import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";

// This runs inside a new browser profile against the actual header and stylesheet, without a host service.
async function exerciseHeader(WorkspaceTabsController, normalizeSettings, TabActivity) {
  const find = (selector) => document.querySelector(selector);
  const root = '.remu-thread-tab[data-remu-thread-id="root"]';
  const other = '.remu-thread-tab[data-remu-thread-id="other"] .remu-thread-select';
  const dom = {
    mark(el, name) { el.setAttribute("data-cx-ext-remu-studio-" + name, ""); },
    unmark(el, name) { el.removeAttribute("data-cx-ext-remu-studio-" + name); },
    mount(el, position) {
      const container = document.createElement("div");
      el[position](container);
      return { container, dispose: () => container.remove() };
    },
  };
  const sessions = new Map(["root", "other", "first", "second"].map((id) =>
    [id, { id, title: id, status: "", projectKey: "project" }]
  ));
  const index = {
    projects: new Map([["project", { label: "Project", sessionIds: [...sessions.keys()] }]]),
    sessions,
    tree: { parents: { first: "root", second: "root" }, handoffs: {}, nodes: {} },
    isArchived: () => false,
    isPendingArchive: () => false,
  };
  const settings = normalizeSettings({
    iconPackStyle: "vector",
    threadDecorations: { root: { tabColorMode: "custom", tabAccentColor: "#663344", tabBackgroundColor: "default" } },
  });
  const tabActivity = new TabActivity();
  let current;
  const tabs = new WorkspaceTabsController(dom, {
    resolveProjectIcon: () => undefined,
    describeHarness: (id) => ({ name: id, icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>#" + id }),
    openNativeThread(id) { current = id; },
  });
  function sync(id = current) {
    current = id;
    tabs.sync({ tabActivity, doc: document, settings, index, locale: "en", isDark: false, activeSession: { id, workspaceId: "project" } });
  }
  sync("root");
  sync("other");
  sync("first");
  const initialTab = find(other);
  const initialX = initialTab.getBoundingClientRect().left;
  sessions.get("root").status = "running";
  sync();
  const shift = find(other).getBoundingClientRect().left - initialX;
  const inPlace = initialTab === find(other) && !!find(root + " .remu-thread-activity.is-running");
  const pressed = find(other);
  pressed.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 1 }));
  sessions.get("second").status = "waiting";
  sync();
  const keptPress = pressed.isConnected;
  pressed.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 1 }));
  pressed.click();
  find(root + " .remu-thread-select").click();
  const resumed = current;
  find(root + " .remu-thread-subcount").click();
  const firstChoice = find('[data-remu-menu-action="add-subthread-tab"]').dataset.remuMenuTargetId;
  const pending = find(root + " .remu-thread-subcount").title;
  find('[data-remu-menu-action="open-main-thread"]').click();
  find(other).click();
  find(root + " .remu-thread-select").click();
  const afterMain = current;
  sync("first");
  const standardMarker = !!find(".remu-proj-select .remu-tab-status.is-waiting");
  settings.compactTabs = true;
  settings.useTabLights = true;
  sync();
  const color = selector => getComputedStyle(find(selector)).backgroundColor;
  const alignedLight = selector => {
    const button = find(selector);
    const label = button.querySelector(".remu-tab-label").getBoundingClientRect();
    const el = button.querySelector(".remu-thread-activity");
    const dot = el.getBoundingClientRect();
    const deltaY = (dot.top + dot.bottom - label.top - label.bottom) / 2;
    return dot.width === 5 && dot.height === 5 && Math.abs(deltaY) <= 0.5 &&
      Math.abs(dot.left - label.right - 6) <= 0.5 && dot.right <= button.getBoundingClientRect().right &&
      getComputedStyle(el).boxShadow === "none" && getComputedStyle(el).transform === "none";
  };
  const thread = root + " .remu-thread-select";
  const child = '.remu-sub-tab[data-remu-thread-id="first"]';
  const project = ".remu-proj-select";
  const trigger = root + " .remu-thread-subcount";
  const compact = {
    project: !!find(".remu-proj-select .remu-thread-activity.is-waiting"),
    running: !!find(root + " .remu-thread-select .remu-thread-activity.is-running"),
    branch: !!find(root + " .remu-thread-subcount .remu-thread-activity.is-waiting"),
    statusText: find(root + " .remu-thread-subcount").getAttribute("aria-label"),
    height: find(".remu-thread-row").getBoundingClientRect().height,
    accent: getComputedStyle(find(root)).boxShadow,
    current: find(".remu-sub-tab.is-active").dataset.remuThreadId,
    positions: [alignedLight(project), alignedLight(thread)],
    radii: [".remu-proj-tab", root, root + " .remu-tab-close"].map(s => getComputedStyle(find(s)).borderTopLeftRadius),
    colors: [color(project + " .is-waiting"), color(thread + " .is-running"), color(trigger + " .is-waiting")],
  };
  const badge = find(trigger).getBoundingClientRect();
  const pendingLight = find(trigger + " .is-waiting").getBoundingClientRect();
  // Allow for the 3px of extra radius on each side of the strongest pulse.
  compact.pendingInside = pendingLight.top - 3 >= badge.top && pendingLight.right + 3 <= badge.right &&
    pendingLight.left - 3 >= find(trigger + " > span").getBoundingClientRect().right;
  find(trigger).click();
  const menuEntry = find('[data-remu-menu-target-id="second"]');
  compact.pendingAfterLabel = !!menuEntry.querySelector(".remu-ctx-item-label + .is-waiting");
  menuEntry.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  const previous = find(other);
  const left = previous.getBoundingClientRect().left;
  sessions.get("second").status = "";
  sync();
  compact.shift = find(other).getBoundingClientRect().left - left;
  compact.kept = previous === find(other);
  compact.cleared = !find(".remu-thread-subcount .is-waiting");
  sessions.get("root").status = "";
  sessions.get("other").status = "done";
  tabActivity.update({ epoch: "tabs", revision: 1, sessions: [{ threadId: "first", state: "running" }], completions: [] });
  sync();
  compact.positions.push(alignedLight(child), alignedLight(other));
  compact.finishedMotion = find(other + " .is-done").getAnimations({ subtree: true }).length;
  const childColors = () => [color(thread + " .is-awaiting-subs"), color(child + " .is-running"), color(other + " .is-done")];
  compact.childColors = childColors();
  document.body.setAttribute("data-ds-dark-theme", "");
  sessions.get("second").status = "waiting";
  sync();
  compact.darkColors = [color(project + " .is-waiting"), ...childColors()];
  tabActivity.update({
    epoch: "tabs", revision: 2, sessions: [{ threadId: "other", state: "running" }],
    completions: [{ threadId: "other", revision: 1, key: "earlier" }],
  });
  sync();
  compact.liveOnly = !!find(other + " .is-running") && !find(other + " .is-done");
  const measurePulse = (dot) => {
    const halo = getComputedStyle(dot, "::after");
    const [animation] = dot.getAnimations({ subtree: true });
    if (!animation) return halo.content === "none" ? null : "static halo";
    animation.pause();
    const duration = animation.effect.getTiming().duration;
    const widths = [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
      animation.currentTime = fraction * duration;
      const scale = new DOMMatrix(halo.transform).a;
      return Math.round(parseFloat(halo.width) * scale * 10) / 10;
    });
    return { duration, widths, core: dot.getBoundingClientRect().width, matches: halo.backgroundColor === getComputedStyle(dot).backgroundColor };
  };
  compact.motion = ["soft", "clear", "steady"].map(motion => {
    settings.tabLightMotion = motion;
    sync();
    return [measurePulse(find(other + " .is-running")), measurePulse(find(trigger + " .is-waiting"))];
  });
  compact.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  settings.pinnedThreads = ["root"];
  sync();
  const pinned = find(root);
  const bounds = pinned.parentElement.getBoundingClientRect();
  compact.fits = pinned.parentElement.classList.contains("remu-pinned-strip") &&
    pinned.getBoundingClientRect().top >= bounds.top && pinned.getBoundingClientRect().bottom <= bounds.bottom;

  // Restore tabs with no sidebar icons. The idle remote should repaint without navigation or a status change.
  const remote = "web-remote:idle";
  sessions.set(remote, { id: remote, title: "Remote", status: "", projectKey: "project", isRemote: true });
  const select = '.remu-thread-tab[data-remu-thread-id="' + remote + '"] .remu-thread-select';
  const agent = (sessionId, id) => ({ sessionId, running: false, projections: { values: { harnessIdentity: { id } } } });
  // In --dump-dom, virtual time can advance without painting a frame.
  window.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 16);
  window.cancelAnimationFrame = clearTimeout;
  window.fetch = async () => Response.json({ result: { ok: true, value: {
    items: [agent(remote, "antigravity"), agent("root", "codex")],
  } } });
  sync(remote);
  const icons = { initial: !!find(select + " > svg") };
  await new Promise((resolve) => setTimeout(resolve, 50));
  const image = (selector) => find(selector + " .remu-tab-harness-badge img")?.src.split("#").pop();
  icons.remote = image(select);
  icons.local = image(thread);
  icons.unknown = !!find(other + " > svg");
  settings.threadIcons[remote] = { preset: "feature", color: "ocean" };
  sync();
  icons.custom = !!find(select + " > .remu-icon-tile") && !find(select + " .remu-tab-harness-badge");
  delete settings.threadIcons[remote];
  sync();
  icons.restored = image(select);
  tabs.dispose();
  return { shift, inPlace, keptPress, resumed, firstChoice, pending, afterMain, standardMarker, compact, icons };
}

test("workspace tabs stay put through activity changes and resume the chosen branch", { timeout: 30000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "remu-header-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const finder = path.join(dir, "find-chrome.mjs");
  await build({
    stdin: { contents: 'export { findChromeExecutable } from "./src/backend/cdp-browser.ts"', resolveDir: process.cwd() },
    bundle: true, platform: "node", format: "esm", outfile: finder,
  });
  const { findChromeExecutable } = await import(pathToFileURL(finder).href);
  const chrome = findChromeExecutable();
  if (!chrome) return t.skip("No local Chrome/Edge/Brave binary installed");
  const { outputFiles } = await build({
    stdin: {
      contents: `
        import { WorkspaceTabsController } from "./src/web/workspace-tabs.ts";
        import { TabActivity } from "./src/web/tab-activity.ts";
        import { normalizeSettings } from "./src/shared/settings.ts";
        try {
          document.body.textContent = JSON.stringify(await (${exerciseHeader})(WorkspaceTabsController, normalizeSettings, TabActivity));
        } catch (error) { document.body.textContent = String(error.stack); }
      `,
      resolveDir: process.cwd(),
    },
    bundle: true, platform: "browser", format: "esm", write: false,
  });
  const page = path.join(dir, "test.html");
  const css = await readFile("src/web/style.css", "utf8");
  await writeFile(page, `<!doctype html><meta charset="utf-8"><style>${css}</style>
    <main><section data-cx-region="conversation"></section></main>
    <script type="module">${outputFiles[0].text}</script>`);
  const { stdout } = await promisify(execFile)(chrome, [
    "--headless", "--no-first-run", "--disable-background-networking", "--dump-dom", "--virtual-time-budget=1000",
    "--user-data-dir=" + path.join(dir, "profile"), pathToFileURL(page).href,
  ], { timeout: 20000, maxBuffer: 2 * 1024 * 1024 });
  const result = stdout.match(/<body[^>]*>([\s\S]*?)<\/body>/)?.[1]?.trim();
  assert.ok(result?.startsWith("{"), result?.slice(0, 500) || "Header fixture did not run");
  const actual = JSON.parse(result);
  assert.deepEqual(actual.icons, {
    initial: true, remote: "antigravity", local: "codex", unknown: true, custom: true, restored: "antigravity",
  });
  assert.equal(actual.shift, 0);
  assert.equal(actual.inPlace, true);
  assert.equal(actual.keptPress, true);
  assert.equal(actual.resumed, "first");
  assert.equal(actual.firstChoice, "second");
  assert.match(actual.pending, /1 waiting/);
  assert.equal(actual.afterMain, "root");
  assert.equal(actual.standardMarker, true);
  assert.equal(actual.compact.project, true);
  assert.equal(actual.compact.running, true);
  assert.equal(actual.compact.branch, true);
  assert.match(actual.compact.statusText, /1 waiting/);
  assert.equal(actual.compact.height, 30);
  assert.match(actual.compact.accent, /rgb\(102, 51, 68\).*0px 2px/);
  assert.equal(actual.compact.current, "first");
  const amber = "rgb(153, 108, 5)", blue = "rgb(37, 99, 235)", green = "rgb(22, 131, 75)";
  assert.deepEqual(actual.compact.positions, [true, true, true, true]);
  assert.deepEqual(actual.compact.radii, ["7px", "7px", "5px"]);
  assert.equal(actual.compact.pendingInside, true);
  assert.equal(actual.compact.finishedMotion, 0);
  const soft = actual.compact.reduced ? null : { duration: 2600, widths: [5, 7, 9, 7, 5], core: 5, matches: true };
  const clear = actual.compact.reduced ? null : { duration: 1800, widths: [5, 8, 11, 8, 5], core: 5, matches: true };
  assert.deepEqual(actual.compact.motion, [[soft, soft], [clear, clear], [null, null]]);
  assert.deepEqual(actual.compact.colors, [amber, blue, amber]);
  assert.equal(actual.compact.pendingAfterLabel, true);
  assert.deepEqual(actual.compact.childColors, [blue, blue, green]);
  assert.deepEqual(actual.compact.darkColors,
    ["rgb(231, 187, 85)", "rgb(96, 165, 250)", "rgb(96, 165, 250)", "rgb(74, 222, 128)"]);
  assert.equal(actual.compact.liveOnly, true);
  assert.equal(actual.compact.shift, 0);
  assert.equal(actual.compact.kept, true);
  assert.equal(actual.compact.cleared, true);
  assert.equal(actual.compact.fits, true);
});
