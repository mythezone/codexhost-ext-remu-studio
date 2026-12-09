/**
 * Collapsible top-left Sidebar "New Session" & panel-navigation section:
 * Mounts a compact chevron fold toggle immediately after the CodexHost brand icon/wordmark
 * in `.logoRow`, allowing users to fold/unfold the `.newSessionRow` (and `.panelList`) to
 * reclaim vertical sidebar space for projects & conversations.
 * Automatically steps aside whenever the sidebar collapses into narrow rail mode.
 */
import { tr, type StudioLocale } from "../shared/i18n.js";
import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";

function isSidebarRailCollapsed(doc: Document, sidebar: HTMLElement): boolean {
  const app = doc.querySelector<HTMLElement>('[data-cx-region="app"]');
  if (app?.hasAttribute("data-sidebar-collapsed") && !app.hasAttribute("data-phone")) {
    return true;
  }
  return /(?:^|\s)[^\s]*collapsed[^\s]*(?:\s|$)/i.test(sidebar.className);
}

export class SidebarHeaderFoldManager {
  private mount: { container: HTMLElement; dispose(): void } | null = null;
  private mountedLogoRow: HTMLElement | null = null;
  private btnEl: HTMLButtonElement | null = null;
  private lastBtnSig = "";
  private readonly markedCollapsed = new Set<HTMLElement>();
  private readonly markedChrome = new Map<HTMLElement, string>();

  constructor(
    private readonly dom: DomBridge,
    private readonly onToggleCollapsed: (nextCollapsed: boolean) => void,
  ) {}

  sync(doc: Document, collapsed: boolean, locale: StudioLocale): void {
    const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');
    if (!sidebar || !sidebar.isConnected || isSidebarRailCollapsed(doc, sidebar)) {
      this.clearAll();
      return;
    }

    const logoRow = sidebar.querySelector<HTMLElement>(':scope > [class*="logoRow"]');
    const brand = logoRow?.querySelector<HTMLElement>(':scope > [class*="brand"]') ?? null;
    const newSessionRow = sidebar.querySelector<HTMLElement>(':scope > [class*="newSessionRow"]');
    const panelList = sidebar.querySelector<HTMLElement>(':scope > nav[class*="panelList"]');

    if (!logoRow || !brand || !newSessionRow) {
      this.clearAll();
      return;
    }

    // Keep `.brand` sized to its icon/wordmark so our fold toggle sits immediately after it,
    // while keeping any native right-side sidebar toggle button pinned to the far right.
    this.ensureChromeMark(logoRow, "logo-row-enhanced");
    this.ensureChromeMark(brand, "brand-compact");
    const nativeToggle = logoRow.querySelector<HTMLElement>(':scope > button[class*="toggle"]');
    if (nativeToggle) {
      this.ensureChromeMark(nativeToggle, "sidebar-toggle-end");
    }

    // Mount compact chevron toggle immediately after `.brand` inside `.logoRow`.
    if (
      !this.mount ||
      !this.mount.container.isConnected ||
      this.mountedLogoRow !== logoRow ||
      this.mount.container.parentElement !== logoRow
    ) {
      this.mount?.dispose();
      const created = this.dom.mount(logoRow, "append");
      if (!created) return;
      created.container.className = "remu-new-session-fold-slot";
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "remu-new-session-fold-btn";
      btn.innerHTML =
        '<svg class="remu-new-session-fold-chevron" width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">' +
        '<path d="M3.75 5.25L7 8.5L10.25 5.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
        "</svg>";
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const currentlyCollapsed = btn.dataset.collapsed === "true";
        this.onToggleCollapsed(!currentlyCollapsed);
      });
      created.container.append(btn);
      this.mount = created;
      this.mountedLogoRow = logoRow;
      this.btnEl = btn;
      this.lastBtnSig = "";
    }

    // Keep fold slot positioned immediately after `.brand` (CodexHost icon + wordmark).
    if (brand.nextSibling !== this.mount.container) {
      logoRow.insertBefore(this.mount.container, brand.nextSibling);
    }

    const sig = `${collapsed ? 1 : 0}|${locale}`;
    if (this.btnEl && sig !== this.lastBtnSig) {
      this.lastBtnSig = sig;
      const label = tr(locale, collapsed ? "expandNewSessionBtn" : "collapseNewSessionBtn");
      this.btnEl.dataset.collapsed = String(collapsed);
      this.btnEl.setAttribute("aria-expanded", String(!collapsed));
      this.btnEl.setAttribute("aria-label", label);
      this.btnEl.title = label;
    }

    // Apply or clear collapse marks on `.newSessionRow` and `.panelList`.
    const nextTargets = new Set<HTMLElement>();
    if (collapsed) {
      nextTargets.add(newSessionRow);
      if (panelList) nextTargets.add(panelList);
    }

    for (const el of nextTargets) {
      safeMark(this.dom, el, "new-session-collapsed");
      this.markedCollapsed.add(el);
    }
    for (const el of Array.from(this.markedCollapsed)) {
      if (!nextTargets.has(el) || !el.isConnected) {
        safeUnmark(this.dom, el, "new-session-collapsed");
        this.markedCollapsed.delete(el);
      }
    }
  }

  private ensureChromeMark(el: HTMLElement, markName: string): void {
    if (this.markedChrome.get(el) === markName) return;
    safeMark(this.dom, el, markName);
    this.markedChrome.set(el, markName);
  }

  private clearAll(): void {
    this.mount?.dispose();
    this.mount = null;
    this.mountedLogoRow = null;
    this.btnEl = null;
    this.lastBtnSig = "";
    for (const el of this.markedCollapsed) {
      safeUnmark(this.dom, el, "new-session-collapsed");
    }
    this.markedCollapsed.clear();
    for (const [el, markName] of this.markedChrome) {
      safeUnmark(this.dom, el, markName);
    }
    this.markedChrome.clear();
  }

  dispose(): void {
    this.clearAll();
  }
}
