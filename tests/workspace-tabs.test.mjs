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
async function exerciseHeader(WorkspaceTabsController, normalizeSettings, TabActivity, ComposerRefreshGuard, SidebarHeaderFoldManager, PanelBackBarManager, ServerScrollEnhancer) {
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
  };
  const settings = normalizeSettings({ iconPackStyle: "vector" });
  const tabActivity = new TabActivity();
  let current;
  const tabs = new WorkspaceTabsController(dom, {
    resolveProjectIcon: () => undefined,
    openNativeThread(id) { current = id; },
    onNewChatInProject: async () => true,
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

  function doubleClick(selector) {
    // The first click can replace the tab row before the second click arrives.
    for (const detail of [1, 2]) find(selector).dispatchEvent(new MouseEvent("click", { detail, bubbles: true }));
  }
  function closeFromMenu(selector, action) {
    find(selector).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    find(`[data-remu-menu-action="${action}"]`)?.click();
    return !find(selector);
  }
  const draft = "[data-remu-draft]";
  const branch = '.remu-sub-tab[data-remu-thread-id="first"]';
  const newDraft = async () => {
    find(".remu-thread-row .remu-strip-add-btn").click();
    await Promise.resolve();
  };
  const compact = !find(".remu-tab-close, .remu-sub-close-btn");
  const branchClosed = closeFromMenu(branch, "close-subtab");
  doubleClick(other);
  const threadClosed = !find(other) && current === "root";
  await newDraft();
  const compactDraft = !find(draft + " .remu-tab-close");
  doubleClick(draft);
  const draftClosed = !find(draft);
  await newDraft();
  const draftMenu = closeFromMenu(draft, "close-tab");
  const projectClosed = closeFromMenu(".remu-proj-tab", "close-project-tab");
  tabs.dispose();

  const toolbar = document.createElement("div");
  toolbar.setAttribute("data-composer-toolbar", "");
  toolbar.innerHTML = `<div data-composer-tools><div class="_modes_a">
    <button aria-label="Access mode, current: Full access"><span class="_triggerLabel_a">Full access</span></button>
    </div></div><div style="display:flex;justify-content:end">
    <button id="mic">Mic</button><div class="_controls_b"><button title="Astra" aria-haspopup="menu">
    <span class="_triggerLabel_b">Astra</span></button></div></div>`;
  find('[data-cx-region="conversation"]').append(toolbar);
  const guard = new ComposerRefreshGuard(dom);
  guard.sync({ id: "root" });
  const mic = find("#mic");
  const x = mic.getBoundingClientRect().x;
  const model = find("button[title=Astra]");
  find("button[aria-label^='Access mode']").remove();
  model.firstElementChild.textContent = model.title = "Loading models…";
  await Promise.resolve();
  const micShift = mic.getBoundingClientRect().x - x;
  const held = [...toolbar.querySelectorAll("[inert]")].map(el => el.textContent.trim());
  guard.sync({ id: "other" });
  const switched = !toolbar.querySelector("[inert]") && model.getBoundingClientRect().width > 0;
  guard.dispose();

  const sidebar = document.createElement("aside");
  sidebar.setAttribute("data-cx-region", "sidebar");
  sidebar.innerHTML = `<div class="logoRow"><span class="brand"></span></div><div class="newSessionRow"></div>
    <div class="sectionHeader"><div class="headerActions"><button class="iconButton wide">+</button></div></div>
    <div data-sidebar-custom-section><div data-row-key="section:a"><span class="trailing"><button>New</button></span></div></div>
    <span data-project-activity="done"><span data-state="done"></span></span>`;
  document.body.append(sidebar);
  const header = new SidebarHeaderFoldManager(dom, () => {});
  header.sync(document, true, "en");
  const dot = find("[data-project-activity]");
  const add = find(".headerActions > button");
  const actions = find(".trailing");
  add.remove();
  actions.remove();
  dot.dataset.projectActivity = "ongoing";
  dot.innerHTML = '<svg data-state="ongoing"></svg>';
  await Promise.resolve();
  const stable = !!find(".headerActions [inert] button") && !!find("[data-sidebar-custom-section] [inert] button") &&
    !!find('[inert] [data-state="done"]') && !find('[data-state="ongoing"]').checkVisibility();
  find(".headerActions").prepend(add);
  find('[data-row-key="section:a"]').append(actions);
  dot.dataset.projectActivity = "warning";
  dot.innerHTML = '<span data-state="warning">!</span>';
  await Promise.resolve();
  const restored = !sidebar.querySelector("[inert]") && dot.textContent === "!";
  header.dispose();
  const hosts = new ServerScrollEnhancer(dom);
  const hostScroll = [];
  for (const sliding of [true, false]) {
    const track = `<div role="tablist" style="width:max-content">${["All", "Local", "Server"].map(label =>
      `<button role="tab" ${sliding ? "data-st-opt" : ""} style="min-width:98px">${label}</button>`).join("")}</div>`;
    sidebar.innerHTML = sliding ? `<div data-variant="ghost"><div>${track}</div></div>` : `<div>${track}</div>`;
    const list = sidebar.querySelector('[role="tablist"]');
    const viewport = sliding ? list.parentElement : list;
    viewport.style.cssText = "width:145px;overflow-x:auto";
    hosts.sync(document);
    const wheel = (deltaY, ctrlKey = false) => list.firstChild.dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY, ctrlKey }));
    wheel(50);
    const offset = viewport.scrollLeft;
    const zoom = wheel(50, true);
    wheel(-50);
    const arrows = () => sidebar.querySelectorAll(".remu-server-scroll-slot:not([hidden])").length;
    hostScroll.push([offset, zoom, viewport.scrollLeft, arrows(), !viewport.querySelector(".remu-server-scroll-btn")]);
    viewport.style.width = "500px";
    hosts.sync(document);
    hostScroll.push([wheel(50), arrows()]);
  }
  hosts.detach();
  const app = document.createElement("div");
  app.dataset.cxRegion = "app";
  app.innerHTML = `<div class="remu-single-chrome" data-cx-web-ext-mount="remu-studio"></div>
    <div data-phone-stage style="display:contents"><main data-layout-center-col><div data-slot="main"></div></main></div>`;
  document.body.append(app);
  const panel = app.querySelector("[data-slot=main]");
  let returned = "";
  const back = new PanelBackBarManager(dom, () => { returned = "fallback"; });
  const navigation = [];
  for (const content of ["<div data-split-workspace></div>", "<div data-plugins-section></div>",
    "<div data-roles-page></div>", "", "<div data-cx-region='conversation'></div>"]) {
    panel.innerHTML = content;
    back.sync(document, "en", "Current thread");
    const button = app.querySelector(".remu-panel-back-btn");
    navigation.push(button ? button.closest("[data-layout-center-col]")?.innerText.trim() ?? "misplaced" : null);
    if (panel.querySelector("[data-plugins-section]")) {
      const close = document.createElement("button");
      close.dataset.panelClose = "";
      close.onclick = () => { returned = "native"; };
      panel.firstChild.append(close);
      button?.click();
    }
  }
  back.dispose();
  return { hostScroll, navigation, returned, shift, inPlace, keptPress, resumed, firstChoice, pending, afterMain, micShift, held, switched, stable, restored,
    compact, branchClosed, threadClosed, compactDraft, draftClosed, draftMenu, projectClosed };
}

test("workspace tabs, composer and sidebar stay put during transient host updates", { timeout: 30000 }, async (t) => {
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
        import { ComposerRefreshGuard } from "./src/web/composer-refresh.ts";
        import { SidebarHeaderFoldManager } from "./src/web/sidebar-header-fold.ts";
        import { PanelBackBarManager } from "./src/web/panel-back-bar.ts";
        import { ServerScrollEnhancer } from "./src/web/server-scroll.ts";
        try {
          document.body.textContent = JSON.stringify(await (${exerciseHeader})(
            WorkspaceTabsController, normalizeSettings, TabActivity, ComposerRefreshGuard, SidebarHeaderFoldManager, PanelBackBarManager, ServerScrollEnhancer
          ));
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
    "--headless", "--no-first-run", "--disable-background-networking", "--dump-dom",
    "--user-data-dir=" + path.join(dir, "profile"), pathToFileURL(page).href,
  ], { timeout: 20000, maxBuffer: 2 * 1024 * 1024 });
  const result = stdout.match(/<body[^>]*>([\s\S]*?)<\/body>/)?.[1]?.trim();
  assert.ok(result?.startsWith("{"), result?.slice(0, 500) || "Header fixture did not run");
  const actual = JSON.parse(result);
  assert.equal(actual.shift, 0);
  assert.equal(actual.inPlace, true);
  assert.equal(actual.keptPress, true);
  assert.equal(actual.resumed, "first");
  assert.equal(actual.firstChoice, "second");
  assert.match(actual.pending, /1 waiting/);
  assert.equal(actual.afterMain, "root");
  assert.equal(actual.compact, true);
  assert.equal(actual.branchClosed, true);
  assert.equal(actual.threadClosed, true);
  assert.equal(actual.compactDraft, true);
  assert.equal(actual.draftClosed, true);
  assert.equal(actual.draftMenu, true);
  assert.equal(actual.projectClosed, true);
  assert.equal(actual.micShift, 0);
  assert.deepEqual(actual.held, ["Full access", "Astra"]);
  assert.equal(actual.switched, true);
  assert.equal(actual.stable, true);
  assert.equal(actual.restored, true);
  const scrollCases = [[50, true, 0, 2, true], [true, 0]];
  assert.deepEqual(actual.hostScroll, [...scrollCases, ...scrollCases]);
  assert.deepEqual(actual.navigation, [null, "Back to Chat", "Back to Chat", null, null]);
  assert.equal(actual.returned, "native");
});
