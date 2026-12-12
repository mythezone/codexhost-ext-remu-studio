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
function exerciseHeader(WorkspaceTabsController, normalizeSettings, TabActivity) {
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
  tabs.dispose();
  return { shift, inPlace, keptPress, resumed, firstChoice, pending, afterMain: current };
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
          document.body.textContent = JSON.stringify((${exerciseHeader})(WorkspaceTabsController, normalizeSettings, TabActivity));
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
});
