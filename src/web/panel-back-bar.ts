/**
 * Universal "Back to Chat" top bar for ALL non-conversation main panels
 * (Host Extension pages such as Skill Duck / reMU Studio, plus native CodexHost panels
 * such as Roles, Plugins, Import, Automations, etc.).
 * Mounts non-destructively at the top of AppFrame's flex-column `centerCol` whenever
 * `[data-cx-region="conversation"]` is absent, never overlapping panel headers or
 * macOS traffic-light clearance.
 */
import { tr, type StudioLocale } from "../shared/i18n.js";
import { createUiIconSvg } from "../shared/ui-icons.js";
import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";

export interface BackBarTargetInfo {
  readonly sessionId?: string | null;
  readonly title?: string;
  readonly projectLabel?: string;
}

function findCenterColumn(doc: Document): HTMLElement | null {
  const app = doc.querySelector<HTMLElement>('[data-cx-region="app"]');
  if (!app) return null;
  const direct = app.querySelector<HTMLElement>(':scope > [class*="centerCol"]');
  if (direct) return direct;
  // Fallback if class hash ever changes: find the direct child column that is neither sidebar nor rightbar/overlay.
  for (const child of Array.from(app.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (
      child.querySelector('[data-cx-region="sidebar"]') ||
      child.hasAttribute("data-rightbar-col") ||
      child.hasAttribute("data-shell-bottom") ||
      child.hasAttribute("data-shell-overlay") ||
      child.hasAttribute("data-shell-leading") ||
      child.hasAttribute("data-side")
    ) {
      continue;
    }
    if (child.getBoundingClientRect().width > 120) return child;
  }
  return null;
}

export class PanelBackBarManager {
  private mount: { container: HTMLElement; dispose(): void } | null = null;
  private mountedHost: HTMLElement | null = null;
  private lastSig = "";

  constructor(
    private readonly dom: DomBridge,
    private readonly onReturnToChat: () => void,
  ) {}

  sync(doc: Document, locale: StudioLocale, target: BackBarTargetInfo): void {
    const centerCol = findCenterColumn(doc);
    if (!centerCol || !centerCol.isConnected) {
      this.teardown(doc);
      return;
    }

    const hasConversation = Boolean(
      centerCol.querySelector('[data-cx-region="conversation"], [data-split-workspace]'),
    );
    const hasForeignPanel = Array.from(centerCol.children).some(
      (child) => child instanceof HTMLElement && !child.classList.contains("remu-panel-back-bar"),
    );

    if (hasConversation || !hasForeignPanel) {
      this.teardown(doc);
      return;
    }

    safeMark(this.dom, doc.documentElement, "panel-back-bar");

    if (
      !this.mount ||
      !this.mount.container.isConnected ||
      this.mountedHost !== centerCol ||
      this.mount.container.parentElement !== centerCol
    ) {
      this.mount?.dispose();
      const created = this.dom.mount(centerCol, "prepend");
      if (!created) return;
      created.container.className = "remu-panel-back-bar";
      created.container.setAttribute("role", "navigation");
      this.mount = created;
      this.mountedHost = centerCol;
      this.lastSig = "";
    }

    // Keep bar pinned as the very first child of `centerCol` so it sits cleanly above every panel.
    if (centerCol.firstElementChild !== this.mount.container) {
      centerCol.prepend(this.mount.container);
    }

    const isWindowsTitlebar = doc.documentElement.hasAttribute("data-windows-titlebar");
    const sig = JSON.stringify({
      locale,
      title: target.title ?? "",
      proj: target.projectLabel ?? "",
      win: isWindowsTitlebar,
    });
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const bar = this.mount.container;
    bar.setAttribute("aria-label", tr(locale, "backToChat"));
    if (!isWindowsTitlebar) {
      bar.setAttribute("data-window-drag", "");
    } else {
      bar.removeAttribute("data-window-drag");
    }
    bar.replaceChildren();

    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "remu-panel-back-btn";
    btn.title = target.title
      ? tr(locale, "backToChatTarget", { title: target.title })
      : tr(locale, "backToChatTitle");
    btn.setAttribute("aria-label", tr(locale, "backToChat"));
    btn.append(createUiIconSvg("arrowLeft", 14));
    const btnLbl = doc.createElement("span");
    btnLbl.textContent = tr(locale, "backToChat");
    btn.append(btnLbl);
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.onReturnToChat();
    });
    bar.append(btn);

    if (target.projectLabel || target.title) {
      const ctx = doc.createElement("div");
      ctx.className = "remu-panel-back-ctx";

      const dot = doc.createElement("span");
      dot.className = "remu-panel-back-sep";
      dot.textContent = "·";
      ctx.append(dot);

      if (target.projectLabel) {
        const proj = doc.createElement("span");
        proj.className = "remu-panel-back-project";
        proj.textContent = target.projectLabel;
        ctx.append(proj);
      }

      if (target.title) {
        const title = doc.createElement("span");
        title.className = "remu-panel-back-title";
        title.textContent = target.title;
        title.title = target.title;
        ctx.append(title);
      }

      bar.append(ctx);
    }
  }

  private teardown(doc?: Document): void {
    this.mount?.dispose();
    this.mount = null;
    this.mountedHost = null;
    this.lastSig = "";
    if (doc?.documentElement) {
      safeUnmark(this.dom, doc.documentElement, "panel-back-bar");
    }
  }

  dispose(): void {
    this.teardown(typeof document !== "undefined" ? document : undefined);
  }
}
