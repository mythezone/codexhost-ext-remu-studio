/** The logo-row chevron controls the native new session, navigation and settings rows.
 * CSS follows its aria-expanded state even when the host replaces those rows.
 */
import { tr, type StudioLocale } from "../shared/i18n.js";
import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";
import { mountVisual, REFRESH_GRACE_MS, visualCopy } from "./refresh-visual.js";

// Workspace refreshes withdraw section management until the stream is idle.
// Only retain a control that the host actually rendered in this row.
const REFRESH_SLOTS = [
  { parent: '[class*="sectionHeader"] > [class*="headerActions"]', child: 'button[class*="iconButton"][class*="wide"]', position: "prepend" },
  { parent: '[data-sidebar-custom-section] [data-row-key^="section:"]', child: 'span[class*="trailing"]', position: "append" },
  { parent: '[data-project-activity="ongoing"]', child: '[data-state="done"]', position: "append" },
] as const;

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
  private readonly markedHiddenPanelToggle = new Set<HTMLElement>();
  private readonly markedChrome = new Map<HTMLElement, string>();
  private autoExpandingNativePanels = false;
  private sidebar?: HTMLElement;
  private readonly held = new Map<HTMLElement, { release(): void; restored(): boolean }>();
  private readonly refreshObserver = new MutationObserver((records) => {
    for (const { target, removedNodes } of records) {
      if (!(target instanceof HTMLElement)) continue;
      const held = this.held.get(target);
      if (held?.restored()) held.release();
      if (!removedNodes.length || !target.isConnected || this.held.has(target)) continue;
      const slot = REFRESH_SLOTS.find(({ parent }) => target.matches(parent));
      if (!slot) continue;
      const removed = [...removedNodes].find((node): node is HTMLElement =>
        node instanceof HTMLElement && node.matches(slot.child),
      );
      if (!removed) continue;
      const restored = () => !target.matches(slot.parent) || !!target.querySelector(`:scope > ${slot.child}`);
      if (restored()) continue;
      const mount = mountVisual(this.dom, target, visualCopy(removed), slot.position, "sidebar");
      if (!mount) continue;
      const release = () => {
        window.clearTimeout(timer);
        mount.dispose();
        this.held.delete(target);
      };
      const timer = window.setTimeout(release, REFRESH_GRACE_MS);
      this.held.set(target, { release, restored });
    }
  });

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

    if (sidebar !== this.sidebar) {
      this.clearAll();
      this.sidebar = sidebar;
      this.refreshObserver.observe(sidebar, { subtree: true, childList: true, attributeFilter: ["data-project-activity"] });
    }

    const logoRow = sidebar.querySelector<HTMLElement>(':scope > [class*="logoRow"]');
    const brand = logoRow?.querySelector<HTMLElement>(':scope > [class*="brand"]') ?? null;
    const newSessionRow = sidebar.querySelector<HTMLElement>(':scope > [class*="newSessionRow"]');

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
            this.btnEl?.getAttribute("aria-expanded") === "true" &&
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
  }

  private ensureChromeMark(el: HTMLElement, markName: string): void {
    if (this.markedChrome.get(el) === markName) return;
    safeMark(this.dom, el, markName);
    this.markedChrome.set(el, markName);
  }

  private clearAll(): void {
    this.refreshObserver.disconnect();
    this.sidebar = undefined;
    for (const held of this.held.values()) held.release();
    this.mount?.dispose();
    this.mount = null;
    this.mountedLogoRow = null;
    this.btnEl = null;
    this.lastBtnSig = "";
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
