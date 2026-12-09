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
  private readonly markedHiddenPanelToggle = new Set<HTMLElement>();
  private readonly markedChrome = new Map<HTMLElement, string>();
  private autoExpandingNativePanels = false;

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

    // Hide the redundant native expand/collapse button next to "新会话" — the single right-aligned
    // fold button in `.logoRow` now owns folding/unfolding the entire top-left action block!
    const nativePanelToggle =
      newSessionRow.querySelector<HTMLButtonElement>('button[class*="panelToggleBtn"]') ??
      Array.from(newSessionRow.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")).find(
        (b) => !b.className.includes("newSession"),
      ) ??
      null;
    if (nativePanelToggle) {
      safeMark(this.dom, nativePanelToggle, "panel-toggle-hidden");
      this.markedHiddenPanelToggle.add(nativePanelToggle);
      // When our top-left block is expanded, ensure CodexHost's native `panelList` (角色/插件/技能鸭)
      // is also expanded so users don't lose access to it after hiding the redundant native button.
      if (
        !collapsed &&
        nativePanelToggle.getAttribute("aria-expanded") === "false" &&
        !this.autoExpandingNativePanels
      ) {
        this.autoExpandingNativePanels = true;
        requestAnimationFrame(() => {
          this.autoExpandingNativePanels = false;
          if (
            nativePanelToggle.isConnected &&
            nativePanelToggle.getAttribute("aria-expanded") === "false"
          ) {
            nativePanelToggle.click();
          }
        });
      }
    }
    for (const oldBtn of Array.from(this.markedHiddenPanelToggle)) {
      if (oldBtn !== nativePanelToggle || !oldBtn.isConnected) {
        safeUnmark(this.dom, oldBtn, "panel-toggle-hidden");
        this.markedHiddenPanelToggle.delete(oldBtn);
      }
    }

    // Right-align our fold button in `.logoRow` (flush right on macOS, or right before the native
    // right-edge sidebar toggle button on Windows/Web).
    this.ensureChromeMark(logoRow, "logo-row-enhanced");
    this.ensureChromeMark(brand, "brand-compact");
    const nativeToggle = logoRow.querySelector<HTMLElement>(':scope > button[class*="toggle"]');
    if (nativeToggle) {
      this.ensureChromeMark(nativeToggle, "sidebar-toggle-end");
    }

    // Mount compact chevron toggle right-aligned inside `.logoRow` (before native sidebar toggle if any).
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

    // Place right before the right-edge native toggle (or at the right end of `.logoRow` on macOS).
    if (nativeToggle && nativeToggle.parentElement === logoRow) {
      if (this.mount.container.nextSibling !== nativeToggle) {
        logoRow.insertBefore(this.mount.container, nativeToggle);
      }
    } else if (logoRow.lastElementChild !== this.mount.container) {
      logoRow.append(this.mount.container);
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
    for (const el of this.markedHiddenPanelToggle) {
      safeUnmark(this.dom, el, "panel-toggle-hidden");
    }
    this.markedHiddenPanelToggle.clear();
    for (const [el, markName] of this.markedChrome) {
      safeUnmark(this.dom, el, markName);
    }
    this.markedChrome.clear();
  }

  dispose(): void {
    this.clearAll();
  }
}
