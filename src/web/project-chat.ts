import { findProjectNewSessionButton } from "./task-packs.js";

const sidebar = '[data-cx-region="sidebar"]';
const inFlight = new WeakSet<Document>();
const expandSelector = 'button:is([aria-label="打开侧边栏"], [aria-label="Open sidebar" i])';

function hostTabs(doc: Document) {
  return [...doc.querySelectorAll<HTMLButtonElement>(sidebar + ' [role="tablist"] button[role="tab"]')];
}

function hostKey(tab: HTMLButtonElement): string {
  const label = tab.dataset.remuHostKey || tab.dataset.remuHostOrigName ||
    (tab.querySelector('[class*="tabLabel"]') ?? tab).textContent?.trim() || "";
  if (/^(本机|本地|local)$/i.test(label)) return "local";
  return /^(全部|all)$/i.test(label) ? "all" : label;
}

async function waitFor<T>(read: () => T | null | undefined, signal: AbortSignal) {
  const deadline = Date.now() + 1600;
  while (!signal.aborted) {
    const value = read();
    if (value) return value;
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return null;
}

// The host unmounts workspace actions in rail mode. Keep its collapsed grid
// and a non-interactive copy of the rail visible while the native actions load.
function holdCollapsedRail(doc: Document, expand: HTMLButtonElement) {
  const frame = expand.closest?.<HTMLElement>('[data-cx-region="app"]:not([data-phone])');
  const rail = expand.closest?.<HTMLElement>('[class*="sidebarCol"]');
  if (!frame || !rail || !doc.defaultView) return;
  const columns = frame.style.gridTemplateColumns || doc.defaultView.getComputedStyle(frame).gridTemplateColumns;
  if (!columns || columns === "none") return;
  const rect = rail.getBoundingClientRect();
  const copy = rail.cloneNode(true) as HTMLElement;
  copy.className = "remu-rail-copy";
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  // Keep the snapshot out of host and extension DOM lookups.
  for (const el of copy.querySelectorAll("[data-cx-region], [aria-label], [id], [data-slot]")) {
    for (const attr of ["data-cx-region", "aria-label", "id", "data-slot"]) el.removeAttribute(attr);
  }
  Object.assign(copy.style, {
    left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px",
  });
  doc.body.append(copy);
  frame.style.setProperty("--remu-rail-columns", columns);
  frame.classList.add("remu-hold-rail");
  return (done: () => void) => {
    // React restores the rail after the collapse click, sometimes several frames later.
    const release = () => {
      observer.disconnect();
      clearTimeout(timeout);
      frame.classList.remove("remu-hold-rail");
      frame.style.removeProperty("--remu-rail-columns");
      copy.remove();
      done();
    };
    const check = () => {
      if (!frame.isConnected || (frame.hasAttribute("data-sidebar-collapsed") &&
          !frame.hasAttribute("data-animating") && frame.querySelector(expandSelector))) release();
    };
    const observer = new MutationObserver(check);
    const timeout = setTimeout(release, 900);
    observer.observe(frame, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-sidebar-collapsed", "data-animating"] });
    check();
  };
}

// Host filters unmount entire workspace rows, even some local rows under "All".
// A host name only selects a filter. Only an exact workspace key can start a draft.
export async function startNativeProjectChat(
  doc: Document, projectKey: string, hostName: string | undefined, signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted || inFlight.has(doc)) return false;
  inFlight.add(doc);
  let opened = false;
  let restoreRail: ((done: () => void) => void) | undefined;
  let previous = "";
  let switched = "";
  const selected = () => hostTabs(doc).find((t) => t.ariaSelected === "true");
  const find = () => findProjectNewSessionButton(doc, projectKey);
  try {
    if (!doc.querySelector(sidebar + ' [data-row-key^="workspace:"]') && !selected()) {
      const expand = doc.querySelector<HTMLButtonElement>(expandSelector);
      if (!expand) return false;
      restoreRail = holdCollapsedRail(doc, expand);
      expand.click();
      opened = true;
      await waitFor(() => doc.querySelector(sidebar + ' [data-row-key^="workspace:"]') || selected(), signal);
    }
    let button = find();
    if (!button) {
      const current = selected();
      const target = projectKey.startsWith("remote-workspace:") ? hostName || "all" : "local";
      const tabs = hostTabs(doc);
      const filter = tabs.find((t) => hostKey(t) === target) ?? tabs.find((t) => hostKey(t) === "all");
      if (current && filter && current !== filter && !signal.aborted) {
        previous = hostKey(current);
        switched = hostKey(filter);
        filter.click();
      }
      button = await waitFor(find, signal);
    }
    if (!button || signal.aborted || button.matches(':disabled, [aria-disabled="true"]')) return false;
    button.click();
    return true;
  } finally {
    const current = selected();
    if (previous && current && hostKey(current) === switched) {
      hostTabs(doc).find((t) => hostKey(t) === previous)?.click();
    }
    if (opened) {
      doc.querySelector<HTMLButtonElement>('button:is([aria-label="收起侧边栏"], [aria-label="Collapse sidebar" i])')?.click();
    }
    if (restoreRail) restoreRail(() => inFlight.delete(doc));
    else inFlight.delete(doc);
  }
}
